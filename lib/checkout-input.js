'use strict';

const { createHash } = require('node:crypto');

const codes = new Set(['single', 'duo', 'premium']);
const designs = new Set(['navidad', 'nuevo', 'secreto']);
const id = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const checkoutKey = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const hash = value => createHash('sha256').update(value).digest('hex');

function cleanContact(body) {
  if (typeof body?.email !== 'string' || typeof body.phone !== 'string') return null;
  const email = body.email.trim().toLowerCase();
  let phone = body.phone.trim().replace(/[ ()-]/g, '');
  if (phone && /^[2-9]\d{8}$/.test(phone)) phone = '+56' + phone;
  if ((!email && !phone) || email.length > 254 ||
      (email && !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email)) ||
      (phone && !/^\+56[2-9]\d{8}$/.test(phone))) return null;
  return { email:email || null, phone:phone || null };
}

function cleanCheckout(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      !codes.has(body.product) || !checkoutKey(body.key) || !designs.has(body.design)) return null;
  const contact = cleanContact(body);
  if (!contact) return null;
  const card = { design: body.design };
  for (const [field, max] of [['recipient', 50], ['sender', 50], ['message', 300]]) {
    const value = body[field];
    if (typeof value !== 'string' || Array.from(value).length > max || value.includes('\0')) return null;
    card[field] = value.trim();
  }
  return { product:body.product, key:body.key, ...contact, card };
}

module.exports = { id, checkoutKey, hash, cleanContact, cleanCheckout };
