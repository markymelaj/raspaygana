'use strict';

let remoteKeys;

async function verifiedIdentity(header, env = process.env) {
  if (!env.NEON_AUTH_BASE_URL || !env.RYG_AUTH_AUDIENCE) throw Error('authentication unavailable');
  const issuer = new URL(env.NEON_AUTH_BASE_URL.replace(/\/$/, ''));
  if (issuer.protocol !== 'https:' || !issuer.hostname.endsWith('.neon.tech') || issuer.search || issuer.hash) {
    throw Error('invalid issuer');
  }
  const token = /^Bearer ([A-Za-z0-9_.-]{20,6000})$/.exec(header || '')?.[1];
  if (!token) return null;
  const { createRemoteJWKSet, jwtVerify } = await import('jose');
  const keyUrl = `${issuer.href}/.well-known/jwks.json`;
  if (remoteKeys?.url !== keyUrl) remoteKeys = { url: keyUrl, keys: createRemoteJWKSet(new URL(keyUrl)) };
  let claims;
  try {
    ({ payload: claims } = await jwtVerify(token, remoteKeys.keys, {
      issuer: issuer.href,
      audience: env.RYG_AUTH_AUDIENCE,
      algorithms: ['EdDSA'],
      requiredClaims: ['sub', 'exp', 'iat'],
      maxTokenAge: '15 minutes',
      clockTolerance: 5
    }));
  } catch {
    return null;
  }
  if (claims.emailVerified !== true || typeof claims.email !== 'string' ||
      claims.email.length > 254 || !/^[^\s@]+@[^\s@]+$/.test(claims.email) ||
      typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255) return null;
  return { subject: claims.sub, email: claims.email.toLowerCase() };
}

module.exports = { verifiedIdentity };
