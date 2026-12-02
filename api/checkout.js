'use strict';

const { cleanCheckout, id, checkoutKey } = require('../lib/checkout-input');
const { loadCheckoutConfig, allowed, protect } = require('../lib/checkout-config');
const { confirmPayment, paymentId, checkoutUrl } = require('../lib/mercadopago');

const missing = res => res.status(404).json({ error: 'not_found' });
const invalid = res => res.status(400).json({ error: 'invalid_input' });

function readBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return null;
  const raw = typeof req.body === 'string' ? req.body : JSON.stringify(req.body);
  if (!raw || Buffer.byteLength(raw) > 4096) return null;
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
        if (!config || !allowed(req.headers['x-ryg-sandbox-key'], config.access)) return res.status(200).json({ available:false });
        if (config.live) {
          const offer = await config.store.offer();
          return res.status(200).json(offer ? { available:true, product:'single', terms:offer.terms, version:offer.terms_version } : { available:false });
        }
        const available = await config.store.gate();
        return res.status(200).json({ available });
      }
      if (!config || req.method !== 'POST' || req.headers.origin !== config.origin ||
          (!config.live && !(await config.store.gate()))) return missing(res);
      const body = readBody(req);
      if (!body) return invalid(res);
      if (action === 'create') {
        if (!allowed(req.headers['x-ryg-sandbox-key'], config.access)) return missing(res);
        const input = cleanCheckout(body);
        if (!input) return invalid(res);
        if (config.live && (body.accepted !== true || typeof body.termsVersion !== 'string' ||
            !/^[A-Za-z0-9._-]{1,80}$/.test(body.termsVersion))) return invalid(res);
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
        const preference = await config.mp.createPreference(claimed);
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
        return res.status(200).json({ state: order.state, total: order.total_clp, scratches: order.issued_scratches,
          ...(config.live && order.state === 'paid' ? { card:order.card, entry:order.entry } : {}) });
      }
      return missing(res);
    } catch (error) {
      if (action === 'config') return res.status(200).json({ available: false });
      if (error.code === '22023') return invalid(res);
      if (error.providerStatus === 404 && action === 'status') return res.status(409).json({ error: 'payment_not_available' });
      return res.status(503).json({ error: 'unavailable' });
    }
  };
}

module.exports = createCheckoutHandler();
module.exports.createCheckoutHandler = createCheckoutHandler;
