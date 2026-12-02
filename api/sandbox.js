'use strict';

const { createHash, randomBytes } = require('node:crypto');
const { connect } = require('../lib/neon-db');
const { verifiedIdentity } = require('../lib/sandbox-auth');

const validToken = value => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
const validId = value => typeof value === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const hash = token => createHash('sha256').update(token).digest('hex');
const invalid = res => res.status(400).json({ error: 'invalid_request' });
const missing = res => res.status(404).json({ error: 'not_found' });

module.exports = async function sandbox(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  const env = process.env;
  if (env.VERCEL_ENV !== 'preview' || env.RYG_SANDBOX_ENABLED !== '1') return missing(res);
  if (!['GET', 'POST'].includes(req.method)) {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  const action = req.query?.action;
  const isPublic = action === 'gift' || action === 'scratch-shared';

  try {
    const sql = connect(env.RYG_SANDBOX_DATABASE_URL, 'ryg_sandbox_runtime');
    const [gate] = await sql`SELECT sandbox_enabled FROM ryg.launch_gates WHERE id=1 AND NOT payments_enabled AND NOT awards_enabled`;
    if (!gate?.sandbox_enabled) return missing(res);
    let body = {};
    if (req.method === 'POST') {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return invalid(res);
      try { body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body; } catch { return invalid(res); }
      if (!body || typeof body !== 'object' || Array.isArray(body) || JSON.stringify(body).length > 3000) return invalid(res);
    }

    if (isPublic) {
      const token = body.token;
      if (!validToken(token)) return missing(res);
      const digest = hash(token);
      if (action === 'gift' && req.method === 'POST') {
        const [card] = await sql`SELECT c.design_code, c.recipient, c.message,
          CASE WHEN c.secret_sender THEN NULL ELSE c.sender END AS sender,
          r.id IS NOT NULL AND r.state='locked' AS scratch_available
          FROM ryg.cards c JOIN ryg.orders o ON o.id=c.order_id
          LEFT JOIN ryg.reveals r ON r.order_id=o.id AND r.beneficiary='recipient'
          WHERE c.share_token_hash=${digest} AND c.share_expires_at>now() AND c.disposition='shared'
          AND o.sandbox AND o.state='test_paid'`;
        return card ? res.status(200).json(card) : missing(res);
      }
      if (action === 'scratch-shared' && req.method === 'POST') {
        const rows = await sql`UPDATE ryg.reveals r SET state='previewed' FROM ryg.cards c, ryg.orders o
          WHERE r.order_id=o.id AND c.order_id=o.id AND c.share_token_hash=${digest}
          AND c.share_expires_at>now() AND c.disposition='shared' AND o.sandbox AND o.state='test_paid'
          AND r.beneficiary='recipient' AND r.state='locked' RETURNING r.id`;
        return rows.length ? res.status(200).json({ state: 'previewed' }) : missing(res);
      }
      return missing(res);
    }

    const identity = await verifiedIdentity(req.headers.authorization, env);
    if (!identity) return res.status(401).json({ error: 'verified_account_required' });
    if (action === 'account' && req.method === 'POST') {
      const [account] = await sql`INSERT INTO ryg.accounts(auth_subject,email,email_verified_at)
        VALUES(${identity.subject},${identity.email},now())
        ON CONFLICT(auth_subject) DO UPDATE SET email=EXCLUDED.email,email_verified_at=COALESCE(ryg.accounts.email_verified_at,now())
        WHERE ryg.accounts.role='buyer' RETURNING id,role`;
      return account ? res.status(200).json(account) : res.status(403).json({ error: 'not_allowed' });
    }
    const [account] = await sql`SELECT id,role FROM ryg.accounts WHERE auth_subject=${identity.subject}
      AND lower(email)=${identity.email} AND email_verified_at IS NOT NULL`;
    if (!account) return res.status(403).json({ error: 'account_required' });

    if (action === 'merchant' && req.method === 'GET' && account.role === 'merchant') {
      const merchants = await sql`SELECT m.code,m.display_name,COALESCE(sum(l.amount_clp),0)::text AS test_net_clp
        FROM ryg.merchants m LEFT JOIN ryg.merchant_ledger l ON l.merchant_id=m.id
        LEFT JOIN ryg.orders o ON o.id=l.order_id WHERE m.owner_id=${account.id} AND (o.sandbox OR l.id IS NULL)
        GROUP BY m.id ORDER BY m.code`;
      return res.status(200).json({ merchants });
    }
    if (account.role !== 'buyer') return res.status(403).json({ error: 'not_allowed' });

    if (action === 'order' && req.method === 'POST') {
      if (!['single','duo','premium'].includes(body.product) || typeof body.key !== 'string' ||
          (body.merchant != null && (typeof body.merchant !== 'string' || !/^[a-z0-9-]{1,40}$/.test(body.merchant)))) return invalid(res);
      const [order] = await sql`SELECT * FROM ryg.place_sandbox_order(${account.id},${body.product},${body.key},${body.merchant ?? null})`;
      return res.status(200).json({ order, sandbox: true });
    }
    if (action === 'orders' && req.method === 'GET') {
      const orders = await sql`SELECT o.id,o.product_code,o.total_clp,o.state,c.id AS card_id,c.design_code,c.disposition,
        r.state AS scratch_state FROM ryg.orders o LEFT JOIN ryg.cards c ON c.order_id=o.id AND o.state='test_paid'
        LEFT JOIN ryg.reveals r ON r.order_id=o.id AND r.beneficiary='buyer'
        WHERE o.buyer_id=${account.id} AND o.sandbox ORDER BY o.created_at DESC,o.id DESC LIMIT 50`;
      return res.status(200).json({ orders });
    }
    if (action === 'card' && req.method === 'POST') {
      if (!validId(body.id) || !['navidad','nuevo','secreto'].includes(body.design) ||
          !['saved','shared','self'].includes(body.disposition) || typeof body.secretSender !== 'boolean') return invalid(res);
      for (const [key, max] of [['sender',50],['recipient',50],['message',300]]) {
        if (typeof body[key] !== 'string' || Array.from(body[key]).length>max) return invalid(res);
      }
      const token = body.disposition === 'shared' ? randomBytes(32).toString('base64url') : null;
      const expires = token ? new Date(Date.now()+7*86400000).toISOString() : null;
      const [card] = await sql`UPDATE ryg.cards c SET design_code=${body.design},sender=${body.sender},recipient=${body.recipient},
        message=${body.message},secret_sender=${body.secretSender},disposition=${body.disposition},
        share_token_hash=${token ? hash(token) : null},share_expires_at=${expires}
        FROM ryg.orders o WHERE c.id=${body.id} AND o.id=c.order_id AND o.buyer_id=${account.id}
        AND o.sandbox AND o.state='test_paid' RETURNING c.id,c.disposition,c.share_expires_at`;
      return card ? res.status(200).json({ card, token }) : missing(res);
    }
    if (action === 'scratch' && req.method === 'POST') {
      if (!validId(body.order)) return invalid(res);
      const rows = await sql`UPDATE ryg.reveals r SET state='previewed' FROM ryg.orders o
        WHERE o.id=${body.order} AND r.order_id=o.id AND o.buyer_id=${account.id} AND o.sandbox AND o.state='test_paid'
        AND r.beneficiary='buyer' AND r.state='locked' RETURNING r.id`;
      return rows.length ? res.status(200).json({ state: 'previewed' }) : missing(res);
    }
    if (action === 'invite' && req.method === 'POST') {
      const token = randomBytes(32).toString('base64url');
      const [invite] = await sql`SELECT ryg.create_sandbox_invite(${account.id},${hash(token)}) AS expires_at`;
      return invite.expires_at ? res.status(200).json({ token, expires_at: invite.expires_at }) : res.status(429).json({ error: 'invite_limit' });
    }
    if (action === 'referral' && req.method === 'POST') {
      if (!validToken(body.token)) return missing(res);
      const [result] = await sql`SELECT ryg.redeem_digital_invite(${account.id},${hash(body.token)}) AS verified`;
      return result.verified ? res.status(200).json({ benefit: 'digital' }) : missing(res);
    }
    return missing(res);
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'conflict' });
    if (error.code === '22023') return invalid(res);
    if (error.code === '42501') return res.status(403).json({ error: 'not_allowed' });
    if (error.code === '55000') return missing(res);
    return res.status(503).json({ error: 'temporarily_unavailable' });
  }
};
