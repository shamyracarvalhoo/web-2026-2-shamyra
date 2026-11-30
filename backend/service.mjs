import { randomUUID } from 'node:crypto';
import { AppError, objectInput, text, TYPES, assertUser, assertAdmin, canEdit, publicItem, transitionRequest } from './domain.mjs';
const next = (row, changes) => ({ ...row, ...changes, version: row.version + 1, updatedAt: new Date().toISOString() });
const change = (old, value) => ({ value, expected: old?.version ?? null });
export function createService(store, photos) {
  async function get(kind, id) { const value = await store.get(`${kind}#${id}`); if (!value) throw new AppError(404, 'Registro não encontrado.'); return value; }
  return async function route({ method, pathname, data = {}, user }) {
    if (user) {
      const profile = await store.get(`user#${user.id}`);
      if (profile?.status === 'blocked') throw new AppError(403, 'Sua conta está bloqueada. Procure a administração.');
      user.name = profile?.name || user.name;
    }
    if (method === 'GET' && pathname === '/api/health') return { ok: true };
    if (pathname === '/api/me') {
      assertUser(user);
      const old = await store.get(`user#${user.id}`);
      if (method === 'GET') {
        if (!old) await store.commit([change(null, { pk: `user#${user.id}`, kind: 'user', id: user.id, name: user.name, email: user.email || '', type: 'Discente', registration: '', status: 'active', createdAt: new Date().toISOString(), version: 1 })]);
        return { user: { id: user.id, name: user.name, email: user.email, admin: user.admin, type: old?.type || 'Discente', registration: old?.registration || '', status: old?.status || 'active' } };
      }
      if (method === 'PUT') {
        if (!TYPES.includes(data.type)) throw new AppError(400, 'Perfil acadêmico inválido.');
        const profile = { pk: `user#${user.id}`, kind: 'user', id: user.id, name: text(data.name, 'Nome', 3, 100), email: user.email, type: data.type, registration: text(data.registration || '', 'Matrícula', 0, 30), status: old?.status || 'active', createdAt: old?.createdAt || new Date().toISOString(), version: (old?.version || 0) + 1 };
        await store.commit([change(old, profile)]);
        return { ok: true };
      }
    }
    if (pathname === '/api/items' && method === 'GET') {
      const items = (await store.list('item')).filter((item) => item.status !== 'removed');
      return { items: await Promise.all(items.map(async (item) => ({ ...publicItem(item), imageUrl: item.imageKey ? await photos.read(item.imageKey) : '' }))) };
    }
    if (pathname === '/api/items' && method === 'POST') {
      assertUser(user);
      const input = objectInput(data, user.id);
      if (input.imageKey) await photos.verify(input.imageKey);
      const id = randomUUID();
      const item = { ...input, id, pk: `item#${id}`, kind: 'item', ownerId: user.id, ownerName: user.name, status: input.type === 'found' ? 'available' : 'searching', createdAt: new Date().toISOString(), version: 1 };
      await store.commit([change(null, item)]);
      return { item: publicItem(item) };
    }
    const itemMatch = pathname.match(/^\/api\/items\/([\w-]+)$/);
    if (itemMatch && ['PUT', 'DELETE'].includes(method)) {
      assertUser(user);
      const item = await get('item', itemMatch[1]);
      if (!canEdit(user, item)) throw new AppError(403, 'Você só pode alterar seus próprios registros.');
      if (['requested', 'awaiting_return'].includes(item.status)) throw new AppError(409, 'Conclua ou recuse a solicitação em andamento antes de alterar este objeto.');
      if (method === 'DELETE') { await store.commit([change(item, next(item, { status: 'removed' }))]); return { ok: true }; }
      if (data.action === 'close') {
        if (['returned', 'closed', 'removed'].includes(item.status)) throw new AppError(409, 'Este registro já foi finalizado.');
        await store.commit([change(item, next(item, { status: 'closed' }))]);
        return { ok: true };
      }
      if (!['available', 'searching'].includes(item.status)) throw new AppError(409, 'Este registro não pode mais ser editado.');
      const input = objectInput({ ...data, type: item.type }, item.ownerId);
      if (input.imageKey) await photos.verify(input.imageKey);
      await store.commit([change(item, next(item, input))]);
      return { ok: true };
    }
    if (pathname === '/api/requests' && method === 'GET') {
      assertUser(user);
      const requests = (await store.list('request')).filter((r) => user.admin || r.userId === user.id);
      return { requests: requests.map(({ pk, kind, version, ...rest }) => rest) };
    }
    if (pathname === '/api/requests' && method === 'POST') {
      assertUser(user);
      const item = await get('item', text(data.itemId, 'Objeto', 1, 80));
      if (item.type !== 'found' || item.status !== 'available') throw new AppError(409, 'Este objeto não está disponível para uma nova solicitação.');
      if (item.ownerId === user.id) throw new AppError(400, 'Você não pode solicitar a devolução de um objeto que você cadastrou.');
      const id = randomUUID();
      const request = { pk: `request#${id}`, kind: 'request', id, itemId: item.id, itemTitle: item.title, userId: user.id, userName: user.name, description: text(data.description, 'Informações de identificação', 15, 2000), status: 'pending', createdAt: new Date().toISOString(), version: 1 };
      await store.commit([change(item, next(item, { status: 'requested', activeRequestId: id })), change(null, request)]);
      return { ok: true };
    }
    const requestMatch = pathname.match(/^\/api\/requests\/([\w-]+)$/);
    if (requestMatch && method === 'PATCH') {
      assertUser(user);
      const request = await get('request', requestMatch[1]);
      const item = await get('item', request.itemId);
      if (data.action === 'cancel') {
        if (request.userId !== user.id || request.status !== 'pending') throw new AppError(403, 'Você só pode cancelar suas solicitações pendentes.');
        await store.commit([change(request, next(request, { status: 'cancelled' })), change(item, next(item, { status: 'available', activeRequestId: '' }))]);
      } else {
        assertAdmin(user);
        const transition = transitionRequest(request, item, data.action);
        const updates = { status: transition.itemStatus };
        if (data.action === 'approve') updates.approvedRequestId = request.id;
        if (data.action === 'reject') { updates.status = 'available'; updates.activeRequestId = ''; }
        await store.commit([change(request, next(request, { status: transition.requestStatus, reviewedBy: user.id })), change(item, next(item, updates))]);
      }
      return { ok: true };
    }
    if (pathname === '/api/users' && method === 'GET') { assertAdmin(user); return { users: (await store.list('user')).map(({ pk, kind, version, ...rest }) => rest) }; }
    const userMatch = pathname.match(/^\/api\/users\/([\w-]+)$/);
    if (userMatch && method === 'PATCH') {
      assertAdmin(user);
      if (userMatch[1] === user.id) throw new AppError(400, 'Você não pode bloquear a própria conta.');
      if (!['active', 'blocked'].includes(data.status)) throw new AppError(400, 'Situação inválida.');
      const profile = await get('user', userMatch[1]);
      await store.commit([change(profile, next(profile, { status: data.status }))]);
      return { ok: true };
    }
    if (pathname === '/api/uploads' && method === 'POST') {
      assertUser(user);
      if (data.contentType !== 'image/jpeg' || !Number.isInteger(data.size) || data.size < 1 || data.size > 2 * 1024 * 1024) throw new AppError(400, 'Envie uma fotografia JPEG de até 2 MB.');
      return photos.upload(user.id, data.size);
    }
    throw new AppError(404, 'Caminho não encontrado.');
  };
}
