import { randomUUID } from 'node:crypto';
export const CATEGORIES = ['Eletrônicos', 'Documentos', 'Chaves', 'Acessórios', 'Livros e materiais', 'Roupas', 'Outros'];
export const LOCATIONS = ['Biblioteca', 'Bloco de salas de aula', 'Laboratórios', 'Restaurante universitário', 'Centro de convivência', 'Auditório', 'Estacionamento', 'Outro local'];
export const TYPES = ['Discente', 'Docente', 'Técnico-administrativo'];
export const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Fortaleza' }).format(new Date());
export class AppError extends Error { constructor(status, message) { super(message); this.status = status; } }
export function text(value, label, min = 1, max = 100) {
  if (typeof value !== 'string' || value.trim().length < min || value.length > max) throw new AppError(400, `${label}: informe de ${min} a ${max} caracteres.`);
  return value.trim();
}
export function objectInput(data, userId) {
  const title = text(data.title, 'Nome do objeto', 3, 100);
  if (!['found', 'lost'].includes(data.type)) throw new AppError(400, 'Tipo de registro inválido.');
  if (!CATEGORIES.includes(data.category) || !LOCATIONS.includes(data.location)) throw new AppError(400, 'Categoria ou local inválido.');
  const date = text(data.date, 'Data', 10, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date || date > today()) throw new AppError(400, 'Informe uma data válida, até hoje.');
  const imageKey = data.imageKey || '';
  if (typeof imageKey !== 'string' || (imageKey && (!imageKey.startsWith(`objects/${userId}/`) || imageKey.includes('..') || !/^objects\/[\w-]+\/[\w.-]+$/.test(imageKey)))) throw new AppError(400, 'Imagem inválida para este usuário.');
  return { title, type: data.type, category: data.category, location: data.location, date, description: text(data.description, 'Descrição', 10, 2000), imageKey };
}
export const entity = (kind, data) => ({ ...data, pk: `${kind}#${data.id || randomUUID()}`, kind, createdAt: data.createdAt || new Date().toISOString(), version: data.version || 1 });
export const publicItem = (item) => { const { ownerId, pk, kind, version, ...rest } = item; return { ...rest, ownerId }; };
export function canEdit(user, item) { return user && (user.admin || user.id === item.ownerId); }
export function assertUser(user) { if (!user) throw new AppError(401, 'Entre na sua conta para continuar.'); }
export function assertAdmin(user) { assertUser(user); if (!user.admin) throw new AppError(403, 'Esta ação é exclusiva da administração.'); }
export function transitionRequest(request, item, action) {
  const next = { approve: ['pending', 'approved'], reject: ['pending', 'rejected'], complete: ['approved', 'completed'] }[action];
  if (!next || request.status !== next[0]) throw new AppError(409, 'Esta solicitação já mudou de situação. Atualize a página.');
  if (action === 'approve' && !['available', 'requested'].includes(item.status)) throw new AppError(409, 'O objeto não está disponível para devolução.');
  if (action === 'complete' && item.approvedRequestId !== request.id) throw new AppError(409, 'Esta não é a solicitação aprovada para o objeto.');
  return { requestStatus: next[1], itemStatus: action === 'approve' ? 'awaiting_return' : action === 'complete' ? 'returned' : item.status };
}
