'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { authorized, makePasswordHash } = require('../lib/admin-auth');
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
