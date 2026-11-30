import { login, logout, callback, getToken } from './auth.js';
import { setupAssistant, teardownAssistant } from './assistant.js';
const config = window.APP_CONFIG;
const $ = (id) => document.getElementById(id);
const esc = (v = '') => String(v).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon = (name) => `<svg aria-hidden="true"><use href="/assets/icons.svg#${name}"/></svg>`;
const labels = { available:'Disponível', searching:'Em busca', requested:'Em análise', awaiting_return:'Aguardando entrega', returned:'Devolvido', closed:'Encerrado', pending:'Pendente', approved:'Aprovada', rejected:'Recusada', completed:'Concluída', cancelled:'Cancelada', active:'Ativa', blocked:'Bloqueada', removed:'Removido' };
const status = (value) => `<span class="status ${esc(value)}">${esc(labels[value] || value)}</span>`;
const categories = ['Eletrônicos','Documentos','Chaves','Acessórios','Livros e materiais','Roupas','Outros'];
const places = ['Biblioteca','Bloco de salas de aula','Laboratórios','Restaurante universitário','Centro de convivência','Auditório','Estacionamento','Outro local'];
const fmtDate = (date) => new Date(date.length>10?date:`${date}T12:00:00-03:00`).toLocaleDateString('pt-BR',{timeZone:'America/Fortaleza'});
const today = () => new Intl.DateTimeFormat('en-CA',{timeZone:'America/Fortaleza'}).format(new Date());
let items = [], requests = [], users = [], user, view = 'home', tab = 'found', adminTab = 'requests', toastTimer, photoPreview, epoch = 0;
let filters = { search:'', category:'', location:'', status:'' };
const isDemoAdmin = () => localStorage.getItem('reencontra.demoRole') === 'admin';
const options = (list, selected = '') => list.map((v) => `<option value="${esc(v)}" ${v === selected ? 'selected' : ''}>${esc(v)}</option>`).join('');
function notify(message) { $('toast').textContent = message; $('toast').hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => $('toast').hidden = true, 6500); }
async function request(path, method = 'GET', data) {
  const headers = { 'Content-Type':'application/json' };
  if (config.demoMode) headers['x-demo-user'] = isDemoAdmin() ? 'demo-admin' : 'demo-student';
  else if (getToken()) headers.Authorization = `Bearer ${getToken()}`;
  const response = await fetch(`${config.apiBase || '/api'}${path}`, { method, headers, body:data === undefined ? undefined : JSON.stringify(data) });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || 'Não foi possível acessar o servidor.');
  return payload;
}
async function load() {
  items = (await request('/items')).items;
  if (config.demoMode || getToken()) {
    user = (await request('/me')).user;
    requests = (await request('/requests')).requests;
    if (user.admin) users = (await request('/users')).users;
  } else { user = undefined; requests = []; users = []; }
  $('found-count').textContent = items.filter((i) => i.type === 'found' && ['available','requested','awaiting_return'].includes(i.status)).length;
  const pending = requests.filter((r) => r.status === 'pending').length;
  $('request-count').textContent = pending; $('request-count').hidden = !pending;
  $('admin-link').hidden = !user?.admin;
  $('user-name').textContent = user?.name || 'Comunidade UFERSA';
  $('user-role').textContent = user?.admin ? 'Administração' : user?.type || 'Seu espaço no campus';
  document.querySelector('.user-card .avatar').textContent = user?.name?.slice(0,1) || 'U';
  $('login-button').textContent = config.demoMode ? 'Meu perfil ↗' : user ? 'Sair da conta ↗' : 'Entrar na conta ↗';
  $('demo-switch').textContent = user?.admin ? 'Voltar ao perfil de estudante ↗' : 'Experimentar administração ↗';
}
const requireLogin = () => { if (user) return true; notify('Entre com sua conta UFERSA para continuar.'); login().catch((e) => notify(e.message)); return false; };
function intro(title, subtitle, action = true) { return `<div class="page-intro"><div><h1>${title}</h1><p>${subtitle}</p></div>${action ? `<button class="button" data-action="new-item">${icon('plus')} Cadastrar objeto</button>` : ''}</div>`; }
function empty(title, subtitle, button = '') { return `<div class="empty">${icon('box')}<h3>${title}</h3><p>${subtitle}</p>${button}</div>`; }
function art(item, extra = '') {
  const name = item.illustration || 'generic';
  return `<div class="item-art art-${esc(name)} ${extra}">${item.imageUrl ? `<img src="${esc(item.imageUrl)}" alt="${esc(item.title)}" loading="lazy">` : `<svg aria-hidden="true"><use href="/assets/objects.svg#${esc(name)}"/></svg>`}<span class="type-badge ${item.type === 'lost' ? 'lost' : ''}">${icon(item.type === 'found' ? 'check' : 'search')}${item.type === 'found' ? 'Encontrado' : 'Perdido'}</span>${item.example ? '<span class="example-label">EXEMPLO</span>' : ''}</div>`;
}
function card(item) { return `<button class="item-card" data-action="detail" data-id="${esc(item.id)}" aria-label="Ver detalhes: ${esc(item.title)}">${art(item)}<div class="item-body"><span class="category-label">${esc(item.category)}</span><h3>${esc(item.title)}</h3><div class="item-meta">${icon('pin')}${esc(item.location)}</div><div class="item-meta">${icon('calendar')}${fmtDate(item.date)}</div><div class="item-bottom">${status(item.status)}<span>Ver detalhes ↗</span></div></div></button>`; }
function filteredItems() {
  let rows = items;
  if (view === 'mine') rows = rows.filter((i) => i.ownerId === user?.id);
  else rows = rows.filter((i) => i.type === (view === 'lost' ? 'lost' : view === 'found' ? 'found' : tab));
  const query = filters.search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  return rows.filter((i) => (!filters.category || i.category === filters.category) && (!filters.location || i.location === filters.location) && (!filters.status || i.status === filters.status) && (!query || `${i.title} ${i.description} ${i.category} ${i.location}`.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(query)));
}
function catalogue() {
  return `<section class="catalogue-panel"><div class="catalogue-top"><div class="tabs" role="group" aria-label="Tipo de objeto">${view === 'home' ? ['found','lost'].map((t) => `<button data-action="tab" data-tab="${t}" class="${tab === t ? 'active' : ''}" aria-pressed="${tab === t}">${t === 'found' ? 'Encontrados' : 'Perdidos'} <span>${items.filter((i) => i.type === t).length}</span></button>`).join('') : `<button class="active" disabled>${view === 'mine' ? 'Seus registros' : view === 'lost' ? 'Objetos perdidos' : 'Objetos encontrados'}</button>`}</div><span class="catalogue-hint">Cada objeto tem uma história. Vamos reconectá-la.</span></div><div class="filterbar"><label class="search-field">${icon('search')}<span class="sr-only">Buscar objetos</span><input id="search" type="search" value="${esc(filters.search)}" placeholder="Buscar por objeto, descrição ou local..."></label><label><span class="sr-only">Categoria</span><select id="filter-category"><option value="">Todas as categorias</option>${options(categories,filters.category)}</select></label><label><span class="sr-only">Local</span><select id="filter-location"><option value="">Todos os locais</option>${options(places,filters.location)}</select></label><label><span class="sr-only">Situação</span><select id="filter-status"><option value="">Todas as situações</option>${['available','searching','requested','awaiting_return','returned','closed'].map((s) => `<option value="${s}" ${s === filters.status ? 'selected' : ''}>${labels[s]}</option>`).join('')}</select></label></div><div class="result-line"><span id="result-count"></span><button class="clear-filters" data-action="clear-filters">Limpar filtros</button></div><div class="item-grid" id="item-grid"></div></section>`;
}
function updateGrid() {
  if (!$('item-grid')) return;
  const rows = filteredItems();
  $('item-grid').innerHTML = rows.length ? rows.map(card).join('') : empty('Nenhum objeto por aqui', 'Tente outros termos de busca ou cadastre um novo objeto.');
  $('result-count').textContent = `${rows.length} ${rows.length === 1 ? 'registro encontrado' : 'registros encontrados'}${config.demoMode ? ' · inclui exemplos' : ''}`;
}
function requestCards() {
  if (!requests.length) return empty('Nenhuma solicitação por enquanto', user?.admin ? 'As solicitações da comunidade aparecerão aqui para análise.' : 'Encontrou um objeto que pode ser seu? Abra os detalhes e solicite a devolução.');
  return `<div class="request-list">${requests.map((r) => `<article class="request-card"><span class="request-icon">${icon('arrows')}</span><div class="request-info"><h3>${esc(r.itemTitle)}</h3><div class="request-meta">${user.admin ? `${esc(r.userName)} · ` : ''}Solicitada em ${fmtDate(r.createdAt)}</div><p>${esc(r.description)}</p>${status(r.status)}<div class="request-actions"><button class="button small secondary" data-action="detail" data-id="${esc(r.itemId)}">Ver objeto ↗</button>${user.admin && r.status === 'pending' ? `<button class="button small" data-action="request-approve" data-id="${r.id}">Aprovar devolução</button><button class="button small danger" data-action="request-reject" data-id="${r.id}">Recusar</button>` : ''}${user.admin && r.status === 'approved' ? `<button class="button small" data-action="request-complete" data-id="${r.id}">Confirmar entrega</button>` : ''}${r.userId === user.id && r.status === 'pending' ? `<button class="button small text" data-action="request-cancel" data-id="${r.id}">Cancelar solicitação</button>` : ''}</div></div></article>`).join('')}</div>`;
}
function usersTable() {
  return users.length ? `<div class="table-wrap"><table><thead><tr><th>Usuário</th><th>Perfil</th><th>Situação</th><th>Ação</th></tr></thead><tbody>${users.map((u) => `<tr><td><strong class="table-title">${esc(u.name)}</strong>${esc(u.email || u.registration || 'Sem identificação adicional')}</td><td>${esc(u.type)}</td><td>${status(u.status)}</td><td>${u.id !== user.id ? `<button class="button small ${u.status === 'active' ? 'danger' : 'secondary'}" data-action="user-status" data-id="${u.id}" data-status="${u.status === 'active' ? 'blocked' : 'active'}">${u.status === 'active' ? 'Bloquear' : 'Reativar'}</button>` : 'Sua conta'}</td></tr>`).join('')}</tbody></table></div>` : empty('Nenhum perfil cadastrado', 'Os perfis aparecerão aqui depois que os usuários completarem seus dados.');
}
function profile() { return `<section class="profile-panel"><div class="profile-heading"><span class="avatar">${esc(user.name.slice(0,1))}</span><div><h2>Seu espaço na comunidade</h2><p>${user.admin ? 'Administrador' : 'Usuário UFERSA'}${config.demoMode ? ' · ambiente local' : ' · autenticação Amazon Cognito'}</p></div></div><form id="profile-form"><div class="form-grid"><label class="field full">Nome completo<input name="name" value="${esc(user.name)}" required minlength="3" maxlength="100" autocomplete="name"></label><label class="field">Vínculo com a UFERSA<select name="type">${options(['Discente','Docente','Técnico-administrativo'],user.type)}</select></label><label class="field">Matrícula / identificação<input name="registration" value="${esc(user.registration)}" maxlength="30" autocomplete="off"></label></div><p class="detail-note">Seu perfil acadêmico não altera as permissões administrativas. Na AWS, apenas membros do grupo Administradores no Cognito podem administrar o sistema.</p><div class="form-actions"><button class="button" type="submit">Salvar perfil ${icon('check')}</button></div><div class="form-error" id="profile-error" hidden></div></form></section>`; }
function render() {
  teardownAssistant();
  const name = {home:'Visão geral',found:'Objetos encontrados',lost:'Objetos perdidos',mine:'Meus registros',requests:'Solicitações',assistant:'Assistente virtual',admin:'Administração',profile:'Meu perfil'}[view] || 'Visão geral';
  $('breadcrumb-current').textContent = name;
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active',a.dataset.view === view));
  $('navigation').closest('.sidebar').classList.remove('open'); $('menu-button').setAttribute('aria-expanded','false');
  const content = $('content');
  if (['mine','requests','profile','admin'].includes(view) && !user) { content.innerHTML = intro(name,'Entre para acessar seu espaço.',false) + empty('Sua comunidade está aqui', 'Faça login para acompanhar registros, solicitar devoluções e ajudar no próximo reencontro.', '<button class="button" data-action="login">Entrar com Cognito ↗</button>'); return; }
  if (view === 'admin' && !user.admin) { content.innerHTML = empty('Acesso restrito', 'Somente administradores podem acessar esta área.'); return; }
  if (view === 'home') {
    const found = items.filter((i) => i.type === 'found' && ['available','requested','awaiting_return'].includes(i.status)).length;
    const lost = items.filter((i) => i.type === 'lost' && i.status === 'searching').length;
    const returned = items.filter((i) => i.status === 'returned').length;
    content.innerHTML = intro('Um bom lugar para reencontrar.', 'Objetos se perdem. A gente ajuda a encontrar.') + `<section class="hero"><div class="hero-copy"><div class="eyebrow"><span></span> CONECTANDO PESSOAS, DEVOLVENDO HISTÓRIAS</div><h2>O que é seu encontra<br><em>o caminho de volta.</em></h2><p>Perdeu algo no campus ou encontrou um objeto?<br>Um pequeno gesto pode fazer toda a diferença.</p><div class="hero-actions"><button class="button" data-action="new-item" data-type="found">${icon('plus')} Encontrei um objeto</button><button class="button secondary" data-action="new-item" data-type="lost">${icon('search')} Perdi um objeto</button></div></div><img src="/assets/hero.svg" alt="Ilustração de caderno, garrafa e chaves que podem ser reencontrados no campus"></section><section class="stats" aria-label="Resumo dos registros"><div class="stat"><span class="stat-icon">${icon('box')}</span><div><strong>${found}</strong><small>Objetos encontrados</small></div><span>Esperando um reencontro</span></div><div class="stat"><span class="stat-icon">${icon('search')}</span><div><strong>${lost}</strong><small>Objetos em busca</small></div><span>Vamos encontrar juntos</span></div><div class="stat"><span class="stat-icon">${icon('heart')}</span><div><strong>${returned}</strong><small>Reencontros realizados</small></div><span>Histórias com final feliz</span></div></section><div class="section-heading"><div><h2>Olha o que passou por aqui</h2><p>Talvez o que você procura esteja a poucos cliques.</p></div><a href="#found">Explorar objetos ${icon('arrow')}</a></div>${catalogue()}<div class="bottom-callout">${icon('shield')}<div><strong>Cuidar do que é do outro também é fazer parte.</strong><p>Descreva os objetos com carinho e confirme a identidade de quem os procura.</p></div><a href="#assistant">Precisa de ajuda? ↗</a></div>`;
  } else if (['found','lost','mine'].includes(view)) content.innerHTML = intro(name,view === 'mine' ? 'Acompanhe os objetos que você compartilhou com a comunidade.' : view === 'found' ? 'Alguém pode estar procurando por um desses objetos.' : 'Vamos ajudar esses objetos a encontrar o caminho de volta.') + catalogue();
  else if (view === 'requests') content.innerHTML = intro(name, user.admin ? 'Analise os pedidos e acompanhe cada devolução.' : 'Acompanhe o próximo passo para recuperar seu objeto.',false) + requestCards();
  else if (view === 'profile') content.innerHTML = intro('Meu perfil','Uma comunidade começa com pessoas.',false) + profile();
  else if (view === 'admin') {
    content.innerHTML = intro('Cuidando da comunidade','Modere os registros, analise solicitações e gerencie os usuários.',false) + `<div class="admin-tabs">${[['requests','Solicitações'],['items','Objetos'],['users','Usuários']].map(([key,label]) => `<button class="${key===adminTab ? 'active' : ''}" data-action="admin-tab" data-tab="${key}">${label}</button>`).join('')}</div>` + (adminTab === 'requests' ? requestCards() : adminTab === 'users' ? usersTable() : `<div class="item-grid">${items.map(card).join('') || empty('Nenhum registro','Os novos registros aparecerão aqui.')}</div>`);
  } else if (view === 'assistant') {
    content.innerHTML = intro('Uma ajuda no próximo passo.','Tire dúvidas sobre achados e perdidos e continue uma conversa com o assistente.',false) + `<section class="assistant-panel"><div class="assistant-top"><strong>✳ Assistente Reencontra</strong><span id="chat-status" class="assistant-status">Desconectado</span></div><div class="chat-messages" id="chat-messages" role="log" aria-label="Mensagens do assistente" aria-live="polite"><div class="chat-welcome" id="chat-welcome">${icon('spark')}<h2>Vamos encontrar uma resposta?</h2><p>Posso ajudar você a usar a plataforma, preparar uma boa descrição de um objeto ou entender os serviços de nuvem do projeto. Não tenho acesso aos registros privados.</p><div class="chat-examples"><button data-chat-prompt="Como descrever um objeto encontrado sem expor dados pessoais?">Como fazer uma boa descrição de um objeto? ↗</button><button data-chat-prompt="Que cuidados devo tomar antes de devolver um objeto a alguém?">Quais cuidados tomar ao devolver um objeto? ↗</button></div></div></div><form class="chat-composer" id="chat-form"><label for="chat-question" class="sr-only">Pergunta ao assistente</label><textarea id="chat-question" rows="1" maxlength="4000" placeholder="Como posso ajudar você hoje?" required></textarea><button class="button small" id="chat-send" type="submit" disabled aria-label="Enviar pergunta">${icon('arrow')}</button></form><details class="chat-details"><summary>Detalhes da conexão</summary><div id="chat-endpoint"></div>Cognito → API Gateway WebSocket → rota $default → Lambda → agente de IA → resposta pelo WebSocket.<br>O assistente gera texto e não consulta nem altera os registros do sistema.</details></section>`;
    setupAssistant({ config, token:getToken(), notify, login:() => login().catch((e) => notify(e.message)) });
  }
  updateGrid();
}
function openModal(title, description, body) { $('modal-content').innerHTML = `<div class="modal-header"><div><h2>${title}</h2><p>${description}</p></div><button class="icon-button" data-action="close" aria-label="Fechar">${icon('x')}</button></div><div class="modal-body">${body}</div>`; if (!$('modal').open) $('modal').showModal(); }
function closeModal() { $('modal').close(); if(photoPreview) { URL.revokeObjectURL(photoPreview); photoPreview=undefined; } }
function itemForm(type = 'found', item) {
  if (!requireLogin()) return;
  const current = item || { type, title:'',category:'',location:'',description:'',date:today(),imageKey:'' };
  openModal(item ? 'Editar registro' : current.type === 'found' ? 'Um objeto, um possível reencontro.' : 'Vamos ajudar a encontrar.', item ? 'Mantenha as informações do seu objeto atualizadas.' : 'Conte o que aconteceu. Sua informação faz a diferença.', `<form id="item-form" data-id="${esc(item?.id || '')}"><div class="form-grid"><label class="field full">Tipo de registro<select name="type" ${item ? 'disabled' : ''}>${[['found','Encontrei um objeto'],['lost','Perdi um objeto']].map(([v,l])=>`<option value="${v}" ${v===current.type?'selected':''}>${l}</option>`).join('')}</select></label><label class="field full">Nome do objeto<input name="title" placeholder="Ex.: garrafa térmica lilás" value="${esc(current.title)}" required minlength="3" maxlength="100"></label><label class="field">Categoria<select name="category" required><option value="">Selecione</option>${options(categories,current.category)}</select></label><label class="field">Local no campus<select name="location" required><option value="">Selecione</option>${options(places,current.location)}</select></label><label class="field full">Quando aconteceu?<input name="date" type="date" value="${esc(current.date)}" max="${today()}" required></label><label class="field full">Descrição<textarea name="description" minlength="10" maxlength="2000" required placeholder="Cor, material, características e onde foi visto...">${esc(current.description)}</textarea><small>Não publique números de documentos, senhas, telefones ou dados pessoais de terceiros.</small></label><div class="field full"><span>Fotografia (opcional)</span><label class="upload-box">${icon('upload')}<span id="photo-label">Escolha uma imagem do objeto</span><input name="photo" id="photo-input" type="file" accept="image/jpeg,image/png,image/webp"><small>JPEG, PNG ou WebP · até 10 MB antes da otimização</small></label></div></div><div class="form-error" id="form-error" hidden></div><div class="form-actions"><button class="button secondary" type="button" data-action="close">Cancelar</button><button class="button" type="submit">${item ? 'Salvar alterações' : 'Publicar registro'} ${icon('arrow')}</button></div></form>`);
}
function detail(id) {
  const item = items.find((i) => i.id===id); if (!item) { notify('Este registro não está mais disponível.'); return; }
  const own = user && (user.admin || item.ownerId===user.id);
  openModal(esc(item.title), `${esc(item.category)} · ${item.type==='found'?'Objeto encontrado':'Objeto perdido'}`, `${art(item,'detail-art')}<div class="detail-facts"><div><small>Local no campus</small><strong>${esc(item.location)}</strong></div><div><small>Data aproximada</small><strong>${fmtDate(item.date)}</strong></div><div><small>Situação</small>${status(item.status)}</div><div><small>Publicado por</small><strong>${esc(item.ownerName)}</strong></div></div><p class="detail-description">${esc(item.description)}</p><p class="detail-note">${item.type === 'found' ? 'Acha que este objeto é seu? Na solicitação, conte detalhes que ajudem a confirmar a propriedade. Combine a entrega apenas após a análise.' : 'Reconheceu este objeto? Cadastre um registro como encontrado, com as informações que possam ajudar o proprietário a identificá-lo.'}</p><div class="form-actions">${own ? `${['available','searching'].includes(item.status)?`<button class="button secondary" data-action="edit-item" data-id="${item.id}">Editar</button><button class="button secondary" data-action="close-item" data-id="${item.id}">Encerrar</button>`:''}${!['requested','awaiting_return'].includes(item.status)?`<button class="button danger" data-action="delete-item" data-id="${item.id}">Remover</button>`:''}` : item.type === 'found' && item.status === 'available' ? `<button class="button" data-action="claim" data-id="${item.id}">Este objeto pode ser meu ${icon('arrow')}</button>` : item.type==='lost' && item.status==='searching' ? '<button class="button" data-action="new-item" data-type="found">Encontrei um objeto parecido ↗</button>' : '<button class="button secondary" data-action="close">Fechar detalhes</button>'}</div>`);
}
function claim(id) {
  if (!requireLogin()) return;
  const item = items.find((i) => i.id === id);
  openModal('Mais perto de um reencontro.', `Solicitação de devolução · ${esc(item.title)}`, `<form id="claim-form" data-id="${id}"><label class="field">Como podemos confirmar que este objeto é seu?<textarea name="description" required minlength="15" maxlength="2000" placeholder="Descreva marcas, detalhes ou características que só o proprietário saberia..."></textarea><small>Estas informações ficam visíveis somente para você e para a administração. Não envie senhas ou documentos completos.</small></label><div class="form-error" id="form-error" hidden></div><div class="form-actions"><button type="button" class="button secondary" data-action="close">Cancelar</button><button type="submit" class="button">Enviar solicitação ${icon('arrow')}</button></div></form>`);
}
function confirmAction(title, text, action, id) { openModal(title,text,`<div class="form-actions"><button class="button secondary" data-action="close">Voltar</button><button class="button" data-action="${action}" data-id="${esc(id)}">Confirmar</button></div>`); }
async function refresh(message) { await load(); render(); closeModal(); if(message)notify(message); }
async function compress(file) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 10*1024*1024) throw new Error('Escolha uma imagem JPEG, PNG ou WebP de até 10 MB.');
  const image = await createImageBitmap(file); const ratio=Math.min(1,1400/Math.max(image.width,image.height));
  const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.width*ratio));canvas.height=Math.max(1,Math.round(image.height*ratio));
  const ctx=canvas.getContext('2d');ctx.fillStyle='#fff';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);image.close();
  const blob=await new Promise((resolve)=>canvas.toBlob(resolve,'image/jpeg',.82)); if(!blob||blob.size>2097152)throw new Error('A imagem ainda é grande demais. Escolha uma foto menor.');return blob;
}
async function submit(form) {
  const button=form.querySelector('[type=submit]');button.disabled=true;
  const error=form.querySelector('.form-error');if(error)error.hidden=true;
  try {
    const data=Object.fromEntries(new FormData(form));
    if(form.id==='item-form'){
      const previous=items.find((i)=>i.id===form.dataset.id);data.imageKey=previous?.imageKey||'';data.type=previous?.type||data.type;
      const file=form.elements.photo.files[0];delete data.photo;
      if(file){const blob=await compress(file);const upload=await request('/uploads','POST',{contentType:'image/jpeg',size:blob.size});const response=await fetch(upload.uploadUrl,{method:'PUT',headers:{'Content-Type':'image/jpeg'},body:blob});if(!response.ok)throw new Error('Não foi possível enviar a fotografia.');data.imageKey=upload.imageKey;}
      await request(previous?`/items/${previous.id}`:'/items',previous?'PUT':'POST',data);await refresh(previous?'Registro atualizado.':'Objeto publicado. Obrigada por ajudar a comunidade!');
    }else if(form.id==='claim-form'){await request('/requests','POST',{itemId:form.dataset.id,description:data.description});await refresh('Solicitação enviada para análise. Acompanhe em Solicitações.');location.hash='requests';}
    else if(form.id==='profile-form'){await request('/me','PUT',data);await refresh('Perfil atualizado.');}
  }catch(e){if(error){error.textContent=e.message;error.hidden=false;}else notify(e.message);}
  finally{button.disabled=false;}
}
document.addEventListener('submit',(event)=>{if(['item-form','claim-form','profile-form'].includes(event.target.id)){event.preventDefault();submit(event.target);}});
document.addEventListener('input',(event)=>{if(event.target.id==='search'){filters.search=event.target.value;updateGrid();}});
document.addEventListener('change',(event)=>{
  const key={'filter-category':'category','filter-location':'location','filter-status':'status'}[event.target.id];if(key){filters[key]=event.target.value;updateGrid();}
  if(event.target.id==='photo-input'){const file=event.target.files[0];$('photo-label').textContent=file?.name||'Escolha uma imagem do objeto';}
});
document.addEventListener('click',async(event)=>{
  const button=event.target.closest('[data-action]');if(!button)return;const {action,id}=button.dataset;
  try{
    if(action==='retry'){boot();return;}
    if(action==='new-item'){itemForm(button.dataset.type||'found');return;}
    if(action==='close'){closeModal();return;}
    if(action==='detail'){detail(id);return;}
    if(action==='edit-item'){itemForm(undefined,items.find((i)=>i.id===id));return;}
    if(action==='claim'){claim(id);return;}
    if(action==='login'){await login();return;}
    if(action==='tab'){tab=button.dataset.tab;render();return;}
    if(action==='admin-tab'){adminTab=button.dataset.tab;render();return;}
    if(action==='clear-filters'){filters={search:'',category:'',location:'',status:''};render();return;}
    if(action==='delete-item'){confirmAction('Remover este registro?','Ele deixará de aparecer para a comunidade.','delete-confirmed',id);return;}
    if(action==='close-item'){confirmAction('Encerrar este registro?','Use esta opção quando a busca ou o registro não precisar mais continuar.','close-confirmed',id);return;}
    if(action.startsWith('request-')){const verb=action.slice(8);if(!action.endsWith('-confirmed')){confirmAction('Confirmar alteração da solicitação?',verb==='complete'?'Confirme somente depois da entrega do objeto ao proprietário.':'A situação do objeto e da solicitação será atualizada.',`request-${verb}-confirmed`,id);return;}}
    button.disabled=true;
    if(action==='delete-confirmed')await request(`/items/${id}`,'DELETE');
    else if(action==='close-confirmed')await request(`/items/${id}`,'PUT',{action:'close'});
    else if(action.startsWith('request-')&&action.endsWith('-confirmed'))await request(`/requests/${id}`,'PATCH',{action:action.slice(8,-10)});
    else if(action==='user-status')await request(`/users/${id}`,'PATCH',{status:button.dataset.status});
    await refresh('Alteração salva.');
  }catch(e){notify(e.message);button.disabled=false;}
});
$('menu-button').addEventListener('click',()=>{const open=document.querySelector('.sidebar').classList.toggle('open');$('menu-button').setAttribute('aria-expanded',String(open));});
$('notifications-button').addEventListener('click',()=>location.hash='requests');
$('login-button').addEventListener('click',()=>{if(config.demoMode){location.hash='profile';return;}if(getToken())logout();else login().catch((e)=>notify(e.message));});
$('demo-switch').addEventListener('click',async()=>{localStorage.setItem('reencontra.demoRole',isDemoAdmin()?'student':'admin');try{await load();location.hash=user.admin?'admin':'home';render();}catch(e){notify(e.message);}});
$('modal').addEventListener('click',(event)=>{if(event.target===$('modal')){const box=$('modal').getBoundingClientRect();if(event.clientX<box.left||event.clientX>box.right||event.clientY<box.top||event.clientY>box.bottom)closeModal();}});
window.addEventListener('hashchange',()=>{view=location.hash.slice(1)||'home';if(!['home','found','lost','mine','requests','profile','admin','assistant'].includes(view))view='home';filters={search:'',category:'',location:'',status:''};render();});
window.addEventListener('session-expired',()=>{user=undefined;requests=[];teardownAssistant();render();notify('Sua sessão expirou. Entre novamente para continuar.');});
async function boot(){const current=++epoch;$('content').innerHTML='<div class="loading">Preparando seu espaço na comunidade...</div>';$('demo-banner').hidden=!config.demoMode;try{await callback();await load();if(current!==epoch)return;view=location.hash.slice(1)||'home';if(!['home','found','lost','mine','requests','profile','admin','assistant'].includes(view))view='home';render();}catch(e){$('content').innerHTML=intro('Vamos reconectar?', 'Não foi possível carregar o sistema.',false)+empty('Algo precisa de atenção',esc(e.message),'<button class="button" data-action="retry">Tentar novamente</button>');notify(e.message);}}
boot();
