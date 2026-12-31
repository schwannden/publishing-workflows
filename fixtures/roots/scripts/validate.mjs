import assert from 'node:assert/strict';
import worker from '../shared/empty.mjs';

assert.equal(typeof worker.fetch, 'function', 'handler must export fetch');

for (const url of ['https://one.example.org/', 'https://two.example.org/missing']) {
  const response = await worker.fetch(new Request(url), { CF_VERSION_METADATA: { id: 'fixture' } });
  assert.equal(response.headers.get('x-worker-version'), 'fixture');
  assert.equal(response.status, 404, `${url} status`);
  assert.equal(response.body, null, `${url} body must be empty`);
  assert.equal(await response.text(), '', `${url} text must be empty`);
}

console.log('validated roots handler: empty 404');
