import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMessage, extractAnswer, InputError } from '../backend/validation.mjs';
const valid = { requestId: 'test-123', question: ' O que é Lambda? ', history: [] };
test('builds Gemini contents with a trimmed question and ordered history', () => {
  const result = parseMessage(JSON.stringify({ ...valid, history: [{ role: 'user', text: 'Olá' }, { role: 'model', text: 'Oi' }] }));
  assert.equal(result.requestId, valid.requestId);
  assert.deepEqual(result.contents.map((c) => c.role), ['user', 'model', 'user']);
  assert.equal(result.contents[2].parts[0].text, 'O que é Lambda?');
});
test('rejects malformed input, excessive size and injected roles', () => {
  for (const body of ['{', 'null', '[]', JSON.stringify({ ...valid, question: ' ' }), JSON.stringify({ ...valid, question: 'a'.repeat(4001) }), JSON.stringify({ ...valid, requestId: '../x' }), JSON.stringify({ ...valid, history: [{ role: 'system', text: 'x' }, { role: 'model', text: 'y' }] }), JSON.stringify({ ...valid, history: [{ role: 'user', text: 'x' }] }), JSON.stringify({ ...valid, extra: 'x'.repeat(28000) })]) {
    assert.throws(() => parseMessage(body), InputError);
  }
});
test('does not expose thought parts and rejects blocked/empty answers', () => {
  assert.equal(extractAnswer({ candidates: [{ content: { parts: [{ thought: true, text: 'internal' }, { text: 'Olá ' }, { text: 'mundo' }] } }] }), 'Olá mundo');
  assert.throws(() => extractAnswer({ promptFeedback: { blockReason: 'SAFETY' } }));
});
test('bounds Unicode output below the WebSocket frame limit', () => {
  const text = extractAnswer({ candidates: [{ content: { parts: [{ text: '💡'.repeat(20000) }] } }] });
  assert.ok(Buffer.byteLength(JSON.stringify({ type: 'answer', requestId: 'a'.repeat(80), text })) < 32000);
  assert.ok(text.endsWith('[Resposta abreviada. Peça para continuar.]'));
});
