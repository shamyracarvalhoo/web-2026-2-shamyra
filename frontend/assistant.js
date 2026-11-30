let socket, timer, waiting, generation=0, messages=[], history=[];
export function teardownAssistant(){generation++;clearTimeout(timer);socket?.close();socket=undefined;waiting=undefined;}
export function setupAssistant({config,token,notify,login}){
  const current=++generation;
  const $=(id)=>document.getElementById(id);
  function add(role,text,save=true){$('chat-welcome')?.remove();const node=document.createElement('div');node.className=`chat-message ${role}`;node.textContent=text;$('chat-messages').append(node);$('chat-messages').scrollTop=$('chat-messages').scrollHeight;if(save)messages.push({role,text});return node;}
  for(const m of messages)add(m.role,m.text,false);
  $('chat-endpoint').textContent=config.websocketUrl||'WebSocket ainda não configurado. O assistente precisa da publicação na AWS e de login no Cognito. Não há respostas simuladas.';
  const status=(label,online=false)=>{if(generation!==current)return;$('chat-status').textContent=label;$('chat-status').classList.toggle('connected',online);$('chat-send').disabled=!online||Boolean(waiting);};
  const finish=()=>{clearTimeout(timer);waiting?.node.remove();waiting=undefined;if(generation===current)$('chat-send').disabled=socket?.readyState!==WebSocket.OPEN;};
  document.querySelectorAll('[data-chat-prompt]').forEach((button)=>button.addEventListener('click',()=>{$('chat-question').value=button.dataset.chatPrompt;$('chat-question').focus();}));
  if(!token||!config.websocketUrl){status('Login e AWS necessários');if(!config.demoMode&&!token){const button=document.createElement('button');button.className='button small';button.textContent='Entrar para conversar ↗';button.addEventListener('click',login);$('chat-messages').append(button);}}
  else{
    status('Conectando…');const url=new URL(config.websocketUrl);url.searchParams.set('access_token',token);socket=new WebSocket(url);
    socket.onopen=()=>status('Conectado · Gemini',true);
    socket.onerror=()=>{if(generation===current)notify('Não foi possível conectar ao WebSocket. Confira o domínio e a sessão.');};
    socket.onclose=()=>{if(generation!==current)return;if(waiting){finish();add('error','A conexão foi encerrada antes da resposta. Reabra o assistente e tente novamente.');}status('Desconectado');};
    socket.onmessage=({data})=>{if(generation!==current)return;let payload;try{payload=JSON.parse(data);}catch{return;}if(!waiting||payload.requestId!==waiting.id)return;const question=waiting.question;finish();if(payload.type==='answer'&&typeof payload.text==='string'){history.push({role:'user',text:question},{role:'model',text:payload.text});history=history.slice(-10);add('assistant',payload.text);}else add('error',payload.message||'A resposta não pôde ser gerada.');};
  }
  $('chat-form').addEventListener('submit',(event)=>{event.preventDefault();const question=$('chat-question').value.trim();if(!question||waiting)return;if(socket?.readyState!==WebSocket.OPEN){notify('Conecte sua conta Cognito para usar o assistente.');return;}const id=crypto.randomUUID();let payload={requestId:id,question,history};if(new TextEncoder().encode(JSON.stringify(payload)).length>28000){history=[];payload.history=[];}try{socket.send(JSON.stringify(payload));}catch{notify('Conexão interrompida. Reabra o assistente.');return;}add('user',question);$('chat-question').value='';waiting={id,question,node:add('pending','Preparando sua resposta…',false)};$('chat-send').disabled=true;timer=setTimeout(()=>{if(generation!==current)return;finish();add('error','A resposta demorou mais que o esperado. Tente novamente.');},35000);});
  $('chat-question').addEventListener('keydown',(event)=>{if(event.key==='Enter'&&!event.shiftKey&&!event.isComposing){event.preventDefault();$('chat-form').requestSubmit();}});
}
