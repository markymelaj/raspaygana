'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { authorized, makePasswordHash } = require('../lib/admin-auth');
const { createAdminHandler } = require('../api/admin');
const sandbox = require('../api/sandbox');

test('admin requires a fresh salted hash and accepts its matching password', () => {
  const password = randomBytes(24).toString('base64url');
  const hash = makePasswordHash(password);
  const header = (name, value) => 'Basic ' + Buffer.from(`${name}:${value}`).toString('base64');
  assert.notEqual(hash, makePasswordHash(password));
  assert.equal(authorized(header('admin', password), hash), true);
  assert.equal(authorized(header('admin', password + '!'), hash), false);
  assert.equal(authorized(header('buyer', password), hash), false);
  assert.equal(authorized(header('admin', password), hash.split('$').at(-1)), false);
});

test('sandbox cannot be enabled in production through its feature setting', async () => {
  const previous = { env: process.env.VERCEL_ENV, flag: process.env.RYG_SANDBOX_ENABLED };
  try {
    process.env.VERCEL_ENV = 'production';
    process.env.RYG_SANDBOX_ENABLED = '1';
    const res = {
      status(code) { this.code = code; return this; },
      setHeader() {},
      json(result) { return result; }
    };
    assert.deepEqual(await sandbox({ method: 'POST', query: { action: 'order' } }, res), { error: 'not_found' });
    assert.equal(res.code, 404);
  } finally {
    for (const [key, value] of [['VERCEL_ENV', previous.env], ['RYG_SANDBOX_ENABLED', previous.flag]]) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test('campaign panel rejects unauthenticated requests and returns HTTP 409 for a stale save', async () => {
  const password = randomBytes(24).toString('base64url');
  const env = { RYG_ADMIN_PASSWORD_HASH: makePasswordHash(password) };
  const config = {
    name: 'QA', status: 'draft', startsAt: '2026-12-05T10:00:00-03:00', endsAt: '2026-12-24T20:00:00-03:00',
    claimDays: 10, deliveryBusinessDays: 2, prizes: [{ amount: 50000, quantity: 1, releaseAt: '2026-12-05T11:00:00-03:00' }]
  };
  let revision = 0;
  const store = {
    get: async () => ({ revision, config }),
    save: async (input, from) => from === revision ? { revision: ++revision, config: input } : null
  };
  const handler = createAdminHandler({ loadStore: () => store, env });
  const request = async (method, headers, body) => {
    const res = {
      status(code) { this.code = code; return this; }, setHeader() {},
      json(result) { this.body = result; }, send(result) { this.body = result; }
    };
    await handler({ method, headers, body, query: { data: '1' } }, res);
    return res;
  };
  const authorization = 'Basic ' + Buffer.from('admin:' + password).toString('base64');
  assert.equal((await request('GET', {})).code, 401);
  assert.equal((await request('GET', { authorization })).body.connected, true);
  const headers = { authorization, host: 'raspaygana.example', origin: 'https://raspaygana.example', 'x-ryg-intent': 'save-draft' };
  assert.equal((await request('POST', { ...headers, origin: 'https://other.example' }, { config, revision: 0 })).code, 403);
  assert.equal((await request('POST', headers, { config, revision: 0 })).code, 200);
  assert.equal((await request('POST', headers, { config, revision: 0 })).code, 409);
  assert.equal((await request('GET', { authorization })).body.revision, 1);
});
