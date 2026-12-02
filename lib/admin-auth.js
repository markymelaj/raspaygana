'use strict';

const { randomBytes, scryptSync, timingSafeEqual } = require('node:crypto');

function makePasswordHash(password) {
  if (typeof password !== 'string' || password.length < 20 || Buffer.byteLength(password) > 256) {
    throw Error('Use a unique password between 20 and 256 bytes');
  }
  const salt = randomBytes(16);
  return ['scrypt', salt.toString('hex'), scryptSync(password, salt, 32).toString('hex')].join('$');
}

function authorized(header, configuredHash) {
  if (typeof header !== 'string' || header.length > 512) return false;
  const encoded = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(header)?.[1];
  const stored = /^scrypt\$([0-9a-f]{32})\$([0-9a-f]{64})$/.exec(configuredHash || '');
  if (!encoded || !stored) return false;
  const credentials = Buffer.from(encoded, 'base64').toString('utf8');
  if (!credentials.startsWith('admin:')) return false;
  const password = credentials.slice(6);
  if (password.length < 20 || Buffer.byteLength(password) > 256) return false;
  const actual = scryptSync(password, Buffer.from(stored[1], 'hex'), 32);
  return timingSafeEqual(actual, Buffer.from(stored[2], 'hex'));
}

module.exports = { authorized, makePasswordHash };
