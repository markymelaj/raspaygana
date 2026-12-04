'use strict';

const { createHmac } = require('node:crypto');
const { cleanCheckout, cleanContact, id, checkoutKey } = require('../lib/checkout-input');
const { loadCheckoutConfig, allowed, protect } = require('../lib/checkout-config');
const { confirmPayment, paymentId, checkoutUrl } = require('../lib/mercadopago');
const { queueNotifications } = require('../lib/notifications');

const missing = res => res.status(404).json({ error: 'not_found' });
const invalid = res => res.status(400).json({ error: 'invalid_input' });
const activityProducts = new Set(['single','duo','premium','triple','saco']);
const referralCode = /^[a-z0-9][a-z0-9-]{0,35}-[0-9a-f]{12}$/;

function readBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return null;
  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
  if (!raw || Buffer.byteLength(raw) > 8192) return null;
  try {
    const body = JSON.parse(raw);
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch { return null; }
}

function createCheckoutHandler(load = loadCheckoutConfig) {
  return async function checkout(req, res) {
    protect(res);
    const action = req.query?.action;
    try {
      const config = load(req);
      if (action === 'config' && req.method === 'GET') {
        if (!config || (!config.public && !allowed(req.headers['x-ryg-sandbox-key'], config.access))) return res.status(200).json({ available:false });
        if (config.live) {
          const offer = await config.store.offer();
          return res.status(200).json(offer ? { available:true, terms:offer.terms, version:offer.terms_version,
            ...(config.public ? { products:offer.products, instant:offer.instant } : { product:'single' }) } : { available:false });
        }
        const available = await config.store.gate();
        return res.status(200).json({ available });
      }
      if (!config || req.method !== 'POST' || req.headers.origin !== config.origin ||
          (!config.live && !(await config.store.gate()))) return missing(res);
      const body = readBody(req);
      if (!body) return invalid(res);
      if (action === 'activity') {
        if (!config.public) return missing(res);
        const { session,event,product } = body;
        if (!id(session) || !((event === 'visit' && product === '') ||
            (event === 'selection' && activityProducts.has(product)))) return invalid(res);
        await config.store.recordActivity(session,event,product);
        return res.status(204).end();
      }
      if (action === 'create') {
        if (!config.public && !allowed(req.headers['x-ryg-sandbox-key'], config.access)) return missing(res);
        const input = cleanCheckout(body);
        if (!input || (config.public && !input.email)) return invalid(res);
        if (config.public && typeof body.referral === 'string' && referralCode.test(body.referral)) input.referral = body.referral;
        if (config.live && (body.accepted !== true || typeof body.termsVersion !== 'string' ||
            !/^[A-Za-z0-9._-]{1,80}$/.test(body.termsVersion))) return invalid(res);
        if (input.product === 'triple') {
          if (!config.public) return missing(res);
          const previous = await config.store.get(body.source.order,body.source.key);
          if (!previous?.receipt_public || previous.state !== 'paid' || previous.product_code === 'triple') return missing(res);
          const expected = createHmac('sha256',Buffer.from(body.source.key,'hex')).update('raspaygana:triple:checkout').digest('hex');
          if (input.key !== expected) return invalid(res);
          input.card.promoSource = body.source.order.toLowerCase();
        }
        const order = await config.store.create(input, body.termsVersion);
        if (!order) return res.status(409).json({ error: 'unmatched_checkout' });
        if (order.state !== 'created' || Date.parse(order.expires_at) <= Date.now()) return res.status(409).json({ error: 'closed_checkout' });
        if (order.preference_url) {
          const url = checkoutUrl(order.preference_url, config.live === true);
          if (!url) return res.status(503).json({ error: 'unavailable' });
          return res.status(200).json({ order: order.id, url });
        }
        const claimed = await config.store.claimPreference(order.id);
        if (!claimed) return res.status(409).json({ error: 'preparing_payment' });
        const preference = await config.mp.createPreference({ ...claimed, receiptPublic:config.public === true });
        await config.store.savePreference(order.id, preference);
        return res.status(200).json({ order: order.id, url: preference.url });
      }
      if (action === 'status') {
        if (!id(body.order) || !checkoutKey(body.key)) return invalid(res);
        let order = await config.store.get(body.order, body.key);
        if (!order) return missing(res);
        if (body.payment != null) {
          if (typeof body.payment !== 'string' || !paymentId(body.payment)) return invalid(res);
          const payment = confirmPayment(await config.mp.getPayment(body.payment), body.payment, config.collector, config.live === true);
          if (!payment || payment.orderId !== order.id || payment.amount !== order.total_clp) return invalid(res);
          await config.store.settle(payment);
          order = await config.store.get(body.order, body.key);
        }
        if (config.public && order.state === 'paid') queueNotifications({ order:order.id,kind:'receipt' });
        return res.status(200).json({ state:order.state, total:order.total_clp, scratches:order.issued_scratches,
          ...(config.live && order.state === 'paid' ? { card:order.card, entry:order.entry,
            ...(order.receipt_public ? { public:true, product:order.product_code,
              cards:await config.store.cards(body.order,body.key) } : {}) } : {}) });
      }
      if (config.public && ['share','scratch'].includes(action)) {
        if (!id(body.order) || !checkoutKey(body.key)) return invalid(res);
        const slot = body.slot ?? 1;
        if (!Number.isInteger(slot) || slot < 1 || slot > 3) return invalid(res);
        const result = await config.store[action](body.order,body.key,slot);
        if (action === 'scratch' && result?.amount > 0) queueNotifications({ kind:'award' });
        return result ? res.status(200).json(action === 'share' ? { token:result } : result) : missing(res);
      }
      if (config.public && ['gift','scratch-gift'].includes(action)) {
        if (!checkoutKey(body.token)) return invalid(res);
        const contact = action === 'scratch-gift' ? cleanContact(body) : null;
        if (action === 'scratch-gift' && !contact) return invalid(res);
        const result = contact ? await config.store.scratchGift(body.token,contact) : await config.store.gift(body.token);
        if (contact && result?.amount > 0) queueNotifications({ kind:'award' });
        return result ? res.status(200).json(result) : missing(res);
      }
      return missing(res);
    } catch (error) {
      if (action === 'config') return res.status(200).json({ available: false });
      if (error.code === '22023') return invalid(res);
      if (action === 'create' && error.code === '23505' && error.constraint === 'triple_offer_once_per_source') {
        return res.status(409).json({ error:'offer_used' });
      }
      if (error.providerStatus === 404 && action === 'status') return res.status(409).json({ error: 'payment_not_available' });
      return res.status(503).json({ error: 'unavailable' });
    }
  };
}

module.exports = createCheckoutHandler();
module.exports.createCheckoutHandler = createCheckoutHandler;
