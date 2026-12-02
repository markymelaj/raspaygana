'use strict';

const { hash } = require('./checkout-input');

function makeCheckoutStore(sql, live = false) {
  return {
    async gate() {
      if (live) return !!(await this.offer());
      const [row] = await sql`SELECT sandbox_enabled AND NOT payments_enabled AND NOT awards_enabled AS enabled
        FROM ryg.launch_gates WHERE id=1`;
      return row?.enabled === true;
    },
    async offer() {
      if (!live) return null;
      const [row] = await sql`SELECT terms,terms_version FROM ryg.first_purchase_offer()`;
      return row || null;
    },
    async create(input, termsVersion) {
      const key = hash(input.key);
      const intent = hash(JSON.stringify([input.product,input.email,input.phone,input.card]));
      if (live) {
        if (input.product !== 'single' || !input.email || !termsVersion) return null;
        const [row] = await sql`SELECT * FROM ryg.create_first_purchase(${key},${intent},${input.email},
          ${JSON.stringify(input.card)}::jsonb,${termsVersion})`;
        return row ?? null;
      }
      const [row] = await sql`INSERT INTO ryg.checkout_sessions(key_hash,intent_hash,product_code,total_clp,email,phone,card)
        SELECT ${key},${intent},code,price_clp,${input.email},${input.phone},${JSON.stringify(input.card)}::jsonb
        FROM ryg.products WHERE code=${input.product}
        ON CONFLICT (key_hash) DO UPDATE SET key_hash=EXCLUDED.key_hash
        WHERE ryg.checkout_sessions.intent_hash=EXCLUDED.intent_hash
        RETURNING id,product_code,total_clp,email,phone,state,preference_url,expires_at`;
      return row ?? null;
    },
    async claimPreference(orderId) {
      if (live) {
        const [row] = await sql`SELECT * FROM ryg.claim_first_purchase_preference(${orderId})`;
        return row ?? null;
      }
      const [row] = await sql`UPDATE ryg.checkout_sessions s SET preference_started_at=now() FROM ryg.products p
        WHERE s.id=${orderId} AND s.product_code=p.code AND s.state='created' AND s.preference_started_at IS NULL AND s.expires_at>now()
        RETURNING s.id,s.product_code,s.total_clp,s.email,s.phone,s.expires_at,p.title`;
      return row ?? null;
    },
    async savePreference(orderId, preference) {
      const [row] = await sql`UPDATE ryg.checkout_sessions SET preference_id=${preference.id},preference_url=${preference.url}
        WHERE id=${orderId} AND preference_id IS NULL RETURNING id`;
      if (!row) throw Error('Preference could not be stored');
    },
    async get(orderId, key) {
      if (live) {
        const [row] = await sql`SELECT * FROM ryg.get_first_purchase(${orderId},${hash(key)})`;
        return row ?? null;
      }
      const [row] = await sql`SELECT id,state,product_code,total_clp,issued_scratches FROM ryg.checkout_sessions
        WHERE id=${orderId} AND key_hash=${hash(key)}`;
      return row ?? null;
    },
    async settle(payment) {
      if (live) {
        const [row] = await sql`SELECT ryg.settle_first_purchase(${payment.orderId},${payment.id},${payment.amount},
          ${payment.status},${payment.refunded},${payment.updatedAt},${payment.approvedAt}) AS state`;
        return row.state;
      }
      const [row] = await sql`SELECT ryg.settle_sandbox_checkout(${payment.orderId},${payment.id},${payment.amount},
        ${payment.status},${payment.refunded},${payment.updatedAt}) AS state`;
      return row.state;
    }
  };
}

module.exports = { makeCheckoutStore };
