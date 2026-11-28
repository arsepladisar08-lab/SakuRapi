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

function createClient(fetchImpl, execUrl) {
  let id = 0;
  const window = {
    GASLY_CONFIG: {
      EXEC_URL: execUrl === undefined ? 'https://script.google.com/macros/s/test-deployment/exec' : execUrl,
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

test('a malformed configured GAS URL must not silently activate preview mode', async () => {
  let calls = 0;
  const client = createClient(async () => {
    calls += 1;
    return response({ status: 'success', code: 'OK', data: {} });
  }, 'https://example.com/not-a-gas-endpoint');

  assert.equal(client.isSimulationMode(), false);
  const result = await client.request('transactions.list', {});
  assert.equal(result.status, 'error');
  assert.equal(result.code, 'CONFIG_ERROR');
  assert.equal(calls, 0, 'invalid URL must be rejected before fetch');
});

test('an empty GAS URL is the only configuration that enables preview mode', async () => {
  const client = createClient(async () => {
    throw new Error('network must not be used in preview mode');
  }, '');

  assert.equal(client.isSimulationMode(), true);
  const result = await client.request('transactions.list', {});
  assert.equal(result.status, 'success');
  assert.ok(Array.isArray(result.data.transactions));
});

test('read deduplication keeps different payloads separate', async () => {
  const resolvers = [];
  const client = createClient(() => new Promise(resolve => resolvers.push(resolve)));

  const first = client.request('transactions.list', { month: '2026-11' });
  const second = client.request('transactions.list', { month: '2026-10' });
  assert.notEqual(first, second);
  assert.equal(resolvers.length, 2);
  resolvers[0](response({ status: 'success', code: 'OK', data: { transactions: [] } }));
  resolvers[1](response({ status: 'success', code: 'OK', data: { transactions: [] } }));
  await Promise.all([first, second]);
});

test('inline JavaScript in index.html parses without syntax errors', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const scripts = [];
  let cursor = 0;
  while ((cursor = html.indexOf('<script', cursor)) !== -1) {
    const openEnd = html.indexOf('>', cursor);
    if (openEnd === -1) break;
    const close = html.indexOf('</script>', openEnd + 1);
    if (close === -1) break;
    const script = html.slice(openEnd + 1, close);
    if (script.trim()) scripts.push(script);
    cursor = close + '</script>'.length;
  }
  assert.ok(scripts.length > 0, 'the app should contain its main inline script');
  scripts.forEach((script, index) => {
    new vm.Script(script, { filename: 'index-inline-' + index + '.js' });
  });
});

test('image uploader module parses without syntax errors', () => {
  const uploader = fs.readFileSync(path.join(__dirname, '..', 'src', 'imageUploader.js'), 'utf8');
  new vm.Script(uploader, { filename: 'src/imageUploader.js' });
});
