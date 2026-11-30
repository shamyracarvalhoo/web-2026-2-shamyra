import {ApiGatewayManagementApiClient,PostToConnectionCommand} from '@aws-sdk/client-apigatewaymanagementapi';
export async function handler(event){
  const {routeKey,connectionId,requestId}=event.requestContext;
  if(routeKey==='$connect'||routeKey==='$disconnect')return {statusCode:200};
  const client=new ApiGatewayManagementApiClient({endpoint:process.env.MANAGEMENT_ENDPOINT});
  let id;
  async function send(payload){try{await client.send(new PostToConnectionCommand({ConnectionId:connectionId,Data:Buffer.from(JSON.stringify(payload))}));}catch(e){if(e.$metadata?.httpStatusCode!==410)throw e;}}
  try{
    if(Buffer.byteLength(event.body||'')>28000)throw new Error('Mensagem muito grande.');
    const data=JSON.parse(event.body||'{}');id=data.requestId;
    if(typeof data.question!=='string'||!data.question.trim()||data.question.length>4000)throw new Error('Informe uma pergunta de até 4000 caracteres.');
    console.log(JSON.stringify({event:'message_received',route:routeKey,requestId:id,gatewayRequestId:requestId}));
    const response=await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(process.env.GEMINI_MODEL)}:generateContent`,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':process.env.GEMINI_API_KEY},body:JSON.stringify({contents:[{role:'user',parts:[{text:data.question}]}],generationConfig:{maxOutputTokens:1200}}),signal:AbortSignal.timeout(20000)});
    if(!response.ok)throw new Error(`O Gemini retornou o código ${response.status}. Verifique a chave, o modelo e a cota.`);
    const result=await response.json();let answer=result.candidates?.[0]?.content?.parts?.filter(p=>!p.thought).map(p=>p.text||'').join('').trim();
    if(!answer)throw new Error('O Gemini não retornou texto. Reformule a pergunta.');
    while(Buffer.byteLength(answer)>23000)answer=answer.slice(0,Math.floor(answer.length*.9));
    await send({type:'answer',requestId:id,text:answer});
    console.log(JSON.stringify({event:'answer_sent',requestId:id,gatewayRequestId:requestId}));
  }catch(error){console.warn(JSON.stringify({event:'chat_failed',requestId:id,name:error.name}));await send({type:'error',requestId:id,message:error.name==='TimeoutError'?'O Gemini demorou a responder. Tente novamente.':error.message});}
  return {statusCode:200};
}
