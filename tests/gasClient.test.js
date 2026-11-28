'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'gasClient.js'), 'utf8');

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => typeof body === 'string' ? body : JSON.stringify(body)
  };
}

function createClient(fetchImpl) {
  let id = 0;
  const window = {
    GASLY_CONFIG: {
      EXEC_URL: 'https://script.google.com/macros/s/test-deployment/exec',
      REQUEST_TIMEOUT_MS: 200,
      ALLOW_SESSION_STORAGE: false
    },
    crypto: {
      randomUUID: () => 'test-id-' + (++id)
    }
  };
  const context = {
    window,
    fetch: fetchImpl,
    AbortController,
    setTimeout,
    clearTimeout,
    Promise,
    JSON,
    Object,
    String,
    Number,
    Math,
    Date,
    Uint8Array
  };
  vm.runInNewContext(source, context, { filename: 'src/gasClient.js' });
  return window.GaslyClient;
}

test('write timeout does not auto-retry and repeats the same logical write with the same idempotency key', async () => {
  const bodies = [];
  const client = createClient(async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    throw new Error('simulated network loss');
  });

  const payload = { title: 'Kopi', amount: 25000, type: 'OUT', walletId: 'WALLET-CASH' };
  const first = await client.request('transactions.create', payload);
  assert.equal(first.status, 'error');
  assert.equal(first.code, 'NETWORK_ERROR');
  assert.equal(bodies.length, 1, 'write requests must not be retried automatically');

  const second = await client.request('transactions.create', payload);
  assert.equal(second.status, 'error');
  assert.equal(bodies.length, 2);
  assert.ok(bodies[0].idem);
  assert.equal(bodies[0].idem, bodies[1].idem, 'an uncertain retry must reuse the original key');
});

test('different write payloads receive different idempotency keys', async () => {
  const bodies = [];
  const client = createClient(async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    return response({ status: 'success', code: 'OK', data: {} });
  });

  await client.request('transactions.create', { title: 'A', amount: 100 });
  await client.request('transactions.create', { title: 'B', amount: 100 });
  assert.notEqual(bodies[0].idem, bodies[1].idem);
});

test('file upload idempotency identity does not depend on the base64 body', async () => {
  const bodies = [];
  const client = createClient(async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    throw new Error('simulated network loss');
  });

  const common = { entity: 'TRANSACTIONS', entityId: 'TRX-1', uploadNonce: 'NONCE-1', fileName: 'receipt.webp', mimeType: 'image/webp' };
  await client.request('file.upload', { ...common, base64: 'AAAA' });
  await client.request('file.upload', { ...common, base64: 'BBBB' });
  assert.equal(bodies[0].idem, bodies[1].idem);
});

test('explicit idempotency key allows a bounded LOCK_TIMEOUT retry', async () => {
  const bodies = [];
  let calls = 0;
  const client = createClient(async (_url, options) => {
    bodies.push(JSON.parse(options.body));
    calls += 1;
    if (calls === 1) return response({ status: 'error', code: 'LOCK_TIMEOUT', message: 'busy' });
    return response({ status: 'success', code: 'OK', data: { transaction: { id: 'TRX-1' } } });
  });

  const result = await client.request('transactions.create', { title: 'A', amount: 100 }, {
    idemKey: 'stable-operation-key',
    maxRetries: 1
  });
  assert.equal(result.status, 'success');
  assert.equal(calls, 2);
  assert.equal(bodies[0].idem, 'stable-operation-key');
  assert.equal(bodies[1].idem, 'stable-operation-key');
});

test('read requests are deduplicated while an identical read is in flight', async () => {
  let calls = 0;
  let resolveFetch;
  const client = createClient(() => {
    calls += 1;
    return new Promise(resolve => {
      resolveFetch = () => resolve(response({ status: 'success', code: 'OK', data: { transactions: [] } }));
    });
  });

  const first = client.request('transactions.list', {});
  const second = client.request('transactions.list', {});
  assert.equal(first, second);
  assert.equal(calls, 1);
  resolveFetch();
  const result = await first;
  assert.equal(result.status, 'success');
});

test('HTML login responses are surfaced as actionable invalid-response errors', async () => {
  const client = createClient(async () => response('<html><title>ServiceLogin</title></html>'));
  const result = await client.request('transactions.list', {});
  assert.equal(result.status, 'error');
  assert.equal(result.code, 'INVALID_RESPONSE');
  assert.match(result.message, /autentikasi|JSON/i);
});
