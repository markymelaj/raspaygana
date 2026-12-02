'use strict';

const { timingSafeEqual } = require('node:crypto');
const { checkoutKey } = require('./checkout-input');
const { connect } = require('./neon-db');
const { makeCheckoutStore } = require('./checkout-store');
const { makePublicCheckoutStore } = require('./public-checkout-store');
const { createMercadoPago } = require('./mercadopago');

const productionHosts = new Set([
  'raspaygana.cl',
  'raspayganachile.vercel.app',
  'raspaygana-demo.vercel.app',
  'raspaygana-demo-sistemas-1879s-projects.vercel.app'
]);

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

function productionProvider(env, host) {
  if (env.VERCEL_ENV !== 'production' || !productionHosts.has(host) || !env.MP_ACCESS_TOKEN || !env.MP_WEBHOOK_SECRET ||
      !/^[1-9]\d{0,18}$/.test(env.MP_COLLECTOR_ID || '')) return null;
  const origin = `https://${host}`;
  return {
    origin, collector: env.MP_COLLECTOR_ID, live: true,
    webhookSecret: env.MP_WEBHOOK_SECRET,
    mp: createMercadoPago({ token: env.MP_ACCESS_TOKEN, origin, collectorId: env.MP_COLLECTOR_ID, live:true })
  };
}

function checkoutConfig(env, host) {
  if (env.VERCEL_ENV !== 'production') return sandboxConfig(env);
  const provider = productionProvider(env, host);
  if (!provider || !env.RYG_CHECKOUT_DATABASE_URL) return null;
  const sql = connect(env.RYG_CHECKOUT_DATABASE_URL,'ryg_checkout_runtime');
  if (env.RYG_MP_FIRST_PURCHASE === '1' && checkoutKey(env.RYG_MP_FIRST_ACCESS)) {
    return { ...provider, access:env.RYG_MP_FIRST_ACCESS, store:makeCheckoutStore(sql,true) };
  }
  return { ...provider, public:true, store:makePublicCheckoutStore(sql) };
}

function loadCheckoutConfig(req) {
  return checkoutConfig(process.env, req.headers?.host);
}

function loadProductionProvider(req) {
  return productionProvider(process.env, req.headers?.host);
}

function allowed(value, expected) {
  return checkoutKey(value) && checkoutKey(expected) && timingSafeEqual(Buffer.from(value, 'hex'), Buffer.from(expected, 'hex'));
}

function protect(res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

module.exports = { sandboxConfig, checkoutConfig, loadCheckoutConfig, loadProductionProvider, allowed, protect };
