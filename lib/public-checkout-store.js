'use strict';

const { createHmac } = require('node:crypto');
const { hash } = require('./checkout-input');
const { makeCheckoutStore } = require('./checkout-store');

function makePublicCheckoutStore(sql) {
  const previous = makeCheckoutStore(sql, true);
  return {
    async recordActivity(session,event,product) {
      await sql`SELECT ryg.record_store_event(${session},${event},${product})`;
    },
    async offer() {
      const [row] = await sql`SELECT terms,terms_version,products,ryg.public_instant_status() AS instant FROM ryg.public_offer()`;
      return row ?? null;
    },
    async create(input, termsVersion) {
      const fields = [input.product,input.email,input.phone,input.card,termsVersion];
      if (input.referral) fields.push(input.referral);
      const intent = hash(JSON.stringify(fields));
      const [order] = await sql`SELECT * FROM ryg.create_referred_checkout(${hash(input.key)},${intent},${input.product},
        ${input.email},${input.phone},${JSON.stringify(input.card)}::jsonb,${termsVersion},${input.referral || null})`;
      return order ?? null;
    },
    async claimPreference(id) {
      const [order] = await sql`SELECT * FROM ryg.claim_public_checkout(${id})`;
      return order ?? null;
    },
    savePreference: previous.savePreference,
    async get(id,key) {
      const [row] = await sql`SELECT * FROM ryg.get_public_checkout(${id},ryg.checkout_auth_hash(${id},${hash(key)}))`;
      return row ?? previous.get(id,key);
    },
    async settle(payment) {
      const [row] = await sql`SELECT ryg.settle_net_public_checkout(${payment.orderId},${payment.id},${payment.amount},
        ${payment.status},${payment.refunded},${payment.updatedAt},${payment.approvedAt},${payment.netReceived ?? null}) AS state`;
      return row.state === 'unknown' ? previous.settle(payment) : row.state;
    },
    async cards(order,key) {
      const [row] = await sql`SELECT ryg.get_public_cards(${order},ryg.checkout_auth_hash(${order},${hash(key)})) AS cards`;
      return row.cards;
    },
    async share(order,key,slot=1) {
      const scope = slot === 1 ? order : `${order}:${slot}`;
      const token = createHmac('sha256',Buffer.from(key,'hex')).update(`raspaygana:gift:${scope}`).digest('hex');
      const [row] = await sql`SELECT ryg.publish_authenticated_card(${order},${hash(key)},${hash(token)},${slot}::smallint) AS shared`;
      return row.shared ? token : null;
    },
    async gift(token) {
      const [row] = await sql`SELECT ryg.get_public_gift(ryg.resolve_public_gift_hash(${hash(token)})) AS gift`;
      return row.gift;
    },
    async scratch(order,key,slot=1) {
      const [row] = await sql`SELECT ryg.reveal_slotted_scratch(${order},ryg.checkout_auth_hash(${order},${hash(key)}),NULL,NULL,NULL,${slot}::smallint) AS result`;
      return row.result;
    },
    async scratchGift(token,contact) {
      const [row] = await sql`SELECT ryg.reveal_public_scratch(NULL,NULL,ryg.resolve_public_gift_hash(${hash(token)}),${contact.email},${contact.phone}) AS result`;
      return row.result;
    }
  };
}

module.exports = { makePublicCheckoutStore };
