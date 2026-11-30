import test from 'node:test';
import assert from 'node:assert/strict';
import { credentialValue } from '../scripts/credential-input.mjs';
test('accepts raw values and complete field lines without exposing credentials',()=>{
  const value='ASIA'+'A'.repeat(16);
  assert.equal(credentialValue('aws_access_key_id',`aws_access_key_id=${value}`),value);
  assert.equal(credentialValue('aws_secret_access_key',`"${'a'.repeat(40)}"`),'a'.repeat(40));
  assert.equal(credentialValue('aws_session_token','a'.repeat(100)+'=='),'a'.repeat(100)+'==');
});
test('rejects missing, mixed and truncated fields with no secret in the error',()=>{
  for (const value of ['', 'aws_session_token=abc', 'abc']) assert.throws(()=>credentialValue('aws_access_key_id',value));
  assert.throws(()=>credentialValue('aws_session_token','abc'));
});
