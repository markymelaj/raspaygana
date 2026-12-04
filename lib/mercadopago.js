'use strict';

const { createHmac, timingSafeEqual } = require('node:crypto');
const { id } = require('./checkout-input');

const api = 'https://api.mercadopago.com';
const paymentId = value => /^(?:[1-9]\d{0,18})$/.test(String(value ?? ''));
const testHosts = new Set(['sandbox.mercadopago.cl', 'sandbox.mercadopago.com']);
const liveHosts = new Set(['www.mercadopago.cl', 'mercadopago.cl', 'www.mercadopago.com', 'mercadopago.com']);

function checkoutUrl(raw, live = false) {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      (live ? liveHosts : testHosts).has(url.hostname) && /^\/(?:ml[ac]\/)?checkout\//i.test(url.pathname) ? url.href : null;
  } catch { return null; }
}

function createMercadoPago({ token, origin, collectorId, live = false, fetchImpl = fetch }) {
  async function request(path, body) {
    const response = await fetchImpl(api + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(8500)
    });
    if (!response.ok) throw Object.assign(Error('Mercado Pago request failed'), { providerStatus: response.status });
    return response.json();
  }
  return {
    async verifyCollector() {
      const user = await request('/users/me');
      return String(user.id) === collectorId && user.site_id === 'MLC';
    },
    async createPreference(order) {
      const returnUrl = `${origin}/confirmacion.html${order.receiptPublic && id(order.id) ? `?pedido=${order.id}` : ''}`;
      const preference = await request('/checkout/preferences', {
        items: [{ id: order.product_code, title: order.title, quantity: 1, unit_price: order.total_clp, currency_id: 'CLP' }],
        ...(order.email ? { payer: { email: order.email } } : {}),
        external_reference: `${live ? 'ryg-live-' : 'ryg-test-'}${order.id}`,
        back_urls: { success: returnUrl, failure: returnUrl, pending: returnUrl },
        ...(live ? { auto_return: 'approved' } : {}),
        notification_url: `${origin}/api/checkout-webhook?source_news=webhooks`,
        expires: true,
        expiration_date_from: new Date(Date.now()-60000).toISOString(),
        expiration_date_to: new Date(order.expires_at).toISOString()
      });
      const url = checkoutUrl(live ? preference.init_point : preference.sandbox_init_point, live);
      if (!url || String(preference.collector_id) !== collectorId || typeof preference.id !== 'string' ||
          !/^[a-zA-Z0-9-]{6,140}$/.test(preference.id)) {
        throw Error(live ? 'Missing production preference' : 'Missing sandbox preference');
      }
      return { id: preference.id, url };
    },
    async getPayment(value) {
      if (!paymentId(value)) throw Error('Invalid payment ID');
      return request(`/v1/payments/${value}`);
    }
  };
}

function signedPaymentId({ query, headers }, secret, now = Date.now()) {
  const value = query?.['data.id'];
  const requestId = headers?.['x-request-id'];
  const signature = headers?.['x-signature'];
  if (query?.type !== 'payment' || typeof value !== 'string' || !paymentId(value) ||
      typeof requestId !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(requestId) ||
      typeof signature !== 'string' || signature.length > 200 || !secret) return null;
  const fields = {};
  for (const piece of signature.split(',')) {
    const part = /^\s*(ts|v1)=([a-f0-9]+)\s*$/.exec(piece);
    if (!part || Object.hasOwn(fields, part[1])) return null;
    fields[part[1]] = part[2];
  }
  if (!/^(?:\d{10}|\d{13})$/.test(fields.ts || '') || !/^[a-f0-9]{64}$/.test(fields.v1 || '')) return null;
  const milliseconds = Number(fields.ts) * (fields.ts.length === 10 ? 1000 : 1);
  if (milliseconds > now + 5 * 60000 || milliseconds < now - 24 * 3600000) return null;
  const manifest = `id:${value};request-id:${requestId};ts:${fields.ts};`;
  const expected = createHmac('sha256', secret).update(manifest).digest();
  return timingSafeEqual(expected, Buffer.from(fields.v1, 'hex')) ? value : null;
}

function confirmPayment(payment, requestedId, collectorId, live = false) {
  const reference = typeof payment?.external_reference === 'string' ? payment.external_reference : '';
  const prefix = live ? 'ryg-live-' : 'ryg-test-';
  const orderId = reference.startsWith(prefix) ? reference.slice(prefix.length) : null;
  const statuses = new Set(['approved','pending','authorized','in_process','rejected','cancelled','refunded','charged_back','in_mediation']);
  if (!id(orderId) || !paymentId(requestedId) || String(payment.id) !== String(requestedId) ||
      String(payment.collector_id) !== collectorId || payment.live_mode !== live || payment.currency_id !== 'CLP' ||
      !Number.isSafeInteger(payment.transaction_amount) || payment.transaction_amount <= 0 ||
      !statuses.has(payment.status) || !Number.isFinite(Date.parse(payment.date_last_updated))) return null;
  const refunded = Number(payment.transaction_amount_refunded ?? 0);
  if (!Number.isSafeInteger(refunded) || refunded < 0 || refunded > payment.transaction_amount) return null;
  const approved = payment.date_approved ? Date.parse(payment.date_approved) : NaN;
  if (live && payment.status === 'approved' && !Number.isFinite(approved)) return null;
  const net = payment.transaction_details?.net_received_amount;
  return { orderId, id: String(requestedId), amount: payment.transaction_amount, status: payment.status,
    ...(Number.isFinite(net) && net >= 0 && net <= payment.transaction_amount ? { netReceived:Math.floor(net) } : {}),
    refunded, updatedAt: new Date(payment.date_last_updated).toISOString(),
    ...(live ? { approvedAt:Number.isFinite(approved) ? new Date(approved).toISOString() : null } : {}) };
}

module.exports = { createMercadoPago, signedPaymentId, confirmPayment, paymentId, checkoutUrl };
