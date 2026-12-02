'use strict';

const { timingSafeEqual } = require('node:crypto');
const { checkoutKey } = require('./checkout-input');
const { connect } = require('./neon-db');
const { makeCheckoutStore } = require('./checkout-store');
const { createMercadoPago } = require('./mercadopago');

function sandboxConfig(env = process.env) {
  const hostname = env.VERCEL_URL;
  if (env.VERCEL_ENV !== 'preview' || env.RYG_MP_SANDBOX !== '1' ||
      !/^raspaygana-demo-[a-z0-9-]+-sistemas-1879s-projects\.vercel\.app$/.test(hostname || '') ||
      !env.RYG_CHECKOUT_DATABASE_URL || !env.MP_ACCESS_TOKEN || !env.MP_WEBHOOK_SECRET ||
      !/^[1-9]\d{0,18}$/.test(env.MP_COLLECTOR_ID || '') || !checkoutKey(env.RYG_MP_SANDBOX_ACCESS)) return null;
  const origin = `https://${hostname}`;
  return {
    origin, collector: env.MP_COLLECTOR_ID, access: env.RYG_MP_SANDBOX_ACCESS,
    webhookSecret: env.MP_WEBHOOK_SECRET,
    store: makeCheckoutStore(connect(env.RYG_CHECKOUT_DATABASE_URL, 'ryg_checkout_runtime')),
    mp: createMercadoPago({ token: env.MP_ACCESS_TOKEN, origin, collectorId: env.MP_COLLECTOR_ID })
  };
}

function allowed(value, expected) {
  return checkoutKey(value) && checkoutKey(expected) && timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(expected, 'hex'));
}

function protect(res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

module.exports = { sandboxConfig, allowed, protect };
