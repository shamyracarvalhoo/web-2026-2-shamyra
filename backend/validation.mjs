export class InputError extends Error {}
export function parseMessage(body) {
  if (typeof body !== 'string' || Buffer.byteLength(body) > 28000) throw new InputError('A mensagem excede o tamanho permitido.');
  let data;
  try { data = JSON.parse(body); } catch { throw new InputError('Envie uma mensagem JSON válida.'); }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new InputError('Mensagem inválida.');
  if (typeof data.requestId !== 'string' || !/^[\w-]{1,80}$/.test(data.requestId)) throw new InputError('Identificador de mensagem inválido.');
  if (typeof data.question !== 'string' || !data.question.trim() || data.question.length > 4000) throw new InputError('A pergunta deve ter entre 1 e 4000 caracteres.');
  const history = data.history ?? [];
  if (!Array.isArray(history) || history.length > 10 || history.length % 2 !== 0) throw new InputError('Histórico de conversa inválido.');
  const contents = history.map((item, i) => {
    if (!item || item.role !== (i % 2 ? 'model' : 'user') || typeof item.text !== 'string' || !item.text.trim() || item.text.length > 16000) throw new InputError('Histórico de conversa inválido.');
    return { role: item.role, parts: [{ text: item.text }] };
  });
  contents.push({ role: 'user', parts: [{ text: data.question.trim() }] });
  return { requestId: data.requestId, question: data.question.trim(), contents };
}
export function extractAnswer(data) {
  const text = data.candidates?.[0]?.content?.parts?.filter((part) => !part.thought).map((part) => part.text || '').join('').trim();
  if (!text) throw new Error('O Gemini não retornou texto. Reformule a pergunta.');
  return fitAnswer(text);
}

export function fitAnswer(text) {
  // UTF-8 output plus envelope remains below the 32 KB WebSocket frame limit.
  let result = text;
  while (Buffer.byteLength(result) > 24000) result = result.slice(0, Math.floor(result.length * 0.9));
  return result === text ? text : `${result}\n\n[Resposta abreviada. Peça para continuar.]`;
}
