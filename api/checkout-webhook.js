'use strict';

const { loadCheckoutConfig, loadProductionProvider, protect } = require('../lib/checkout-config');
const { confirmPayment, signedPaymentId } = require('../lib/mercadopago');
const { queueNotifications } = require('../lib/notifications');

function createWebhookHandler(load = loadCheckoutConfig, loadInactive = loadProductionProvider) {
  return async function webhook(req, res) {
    protect(res);
    if (req.method !== 'POST') return res.status(405).end();
    try {
      const checkout = load(req);
      const config = checkout || loadInactive(req);
      if (!config) return res.status(404).end();
      const paymentId = signedPaymentId(req, config.webhookSecret);
      if (!paymentId) return res.status(401).end();
      if (!checkout) {
        const verified = await config.mp.verifyCollector();
        if (verified) console.info('mercadopago_signature_and_collector_verified_checkout_closed');
        // Do not acknowledge a payment we cannot settle. Mercado Pago can retry it.
        return res.status(503).json({ error: verified ? 'verified_checkout_closed' : 'unavailable' });
      }
      if (!config.live && !(await config.store.gate())) return res.status(404).end();
      const payment = confirmPayment(await config.mp.getPayment(paymentId), paymentId, config.collector, config.live === true);
      if (payment) {
        const state = await config.store.settle(payment);
        if (config.public && state === 'paid') queueNotifications({ order:payment.orderId,kind:'receipt' });
      }
      return res.status(200).end();
    } catch (error) {
      if (error.providerStatus === 404 || error.code === '22023') return res.status(200).end();
      return res.status(503).end();
    }
  };
}

module.exports = createWebhookHandler();
module.exports.createWebhookHandler = createWebhookHandler;
