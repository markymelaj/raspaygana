'use strict';

const { authorized } = require('./admin-auth');
const { connect } = require('./neon-db');

async function authorizeOperator(header,env = process.env) {
  if (typeof header !== 'string' || header.length > 512 || !/^Basic [A-Za-z0-9+/=]+$/i.test(header)) return false;
  if (env.VERCEL_ENV !== 'production' || !env.RYG_CHECKOUT_DATABASE_URL) {
    return authorized(header,env.RYG_ADMIN_PASSWORD_HASH);
  }
  try {
    const sql = connect(env.RYG_CHECKOUT_DATABASE_URL,'ryg_checkout_runtime');
    const [row] = await sql`SELECT ryg.operator_password_hash() AS configured`;
    return authorized(header,row.configured || env.RYG_ADMIN_PASSWORD_HASH);
  } catch { return false; }
}

module.exports = { authorizeOperator };
