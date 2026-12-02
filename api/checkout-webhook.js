'use strict';

const { loadCheckoutConfig, protect } = require('../lib/checkout-config');
const { confirmPayment, signedPaymentId } = require('../lib/mercadopago');

function createWebhookHandler(load = loadCheckoutConfig) {
  return async function webhook(req, res) {
    protect(res);
    if (req.method !== 'POST') return res.status(405).end();
    try {
      const config = load(req);
      if (!config) return res.status(404).end();
      const paymentId = signedPaymentId(req, config.webhookSecret);
      if (!paymentId) return res.status(401).end();
      if (!config.live && !(await config.store.gate())) return res.status(404).end();
      const payment = confirmPayment(await config.mp.getPayment(paymentId), paymentId, config.collector, config.live === true);
      if (payment) await config.store.settle(payment);
      return res.status(200).end();
    } catch (error) {
      if (error.providerStatus === 404 || error.code === '22023') return res.status(200).end();
      return res.status(503).end();
    }
  };
}

module.exports = createWebhookHandler();
module.exports.createWebhookHandler = createWebhookHandler;
