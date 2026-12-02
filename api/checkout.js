'use strict';

const { cleanCheckout, id, checkoutKey } = require('../lib/checkout-input');
const { sandboxConfig, allowed, protect } = require('../lib/checkout-config');
const { confirmPayment, paymentId, sandboxCheckoutUrl } = require('../lib/mercadopago');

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

function createCheckoutHandler(load = sandboxConfig) {
  return async function checkout(req, res) {
    protect(res);
    const action = req.query?.action;
    try {
      const config = load();
      if (action === 'config' && req.method === 'GET') {
        const available = !!(config && allowed(req.headers['x-ryg-sandbox-key'], config.access) && await config.store.gate());
        return res.status(200).json({ available });
      }
      if (!config || req.method !== 'POST' || req.headers.origin !== config.origin || !(await config.store.gate())) return missing(res);
      const body = readBody(req);
      if (!body) return invalid(res);
      if (action === 'create') {
        if (!allowed(req.headers['x-ryg-sandbox-key'], config.access)) return missing(res);
        const input = cleanCheckout(body);
        if (!input) return invalid(res);
        const order = await config.store.create(input);
        if (!order) return res.status(409).json({ error: 'unmatched_checkout' });
        if (order.state !== 'created' || Date.parse(order.expires_at) <= Date.now()) return res.status(409).json({ error: 'closed_checkout' });
        if (order.preference_url) {
          const url = sandboxCheckoutUrl(order.preference_url);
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
          const payment = confirmPayment(await config.mp.getPayment(body.payment), body.payment, config.collector);
          if (!payment || payment.orderId !== order.id || payment.amount !== order.total_clp) return invalid(res);
          await config.store.settle(payment);
          order = await config.store.get(body.order, body.key);
        }
        return res.status(200).json({ state: order.state, total: order.total_clp, scratches: order.issued_scratches });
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
