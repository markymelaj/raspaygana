'use strict';

const { connect } = require('../lib/neon-db');
const { queueNotifications } = require('../lib/notifications');

module.exports = async function drawResults(req,res) {
  res.setHeader('Cache-Control','no-store');
  if (req.method !== 'GET') return res.status(405).end();
  if (process.env.VERCEL_ENV !== 'production' || !process.env.RYG_CHECKOUT_DATABASE_URL) {
    return res.status(200).json({ state:'unavailable' });
  }
  try {
    // The database seals the cutoff, participant pool and one-time draw. The route accepts no input.
    const sql = connect(process.env.RYG_CHECKOUT_DATABASE_URL,'ryg_checkout_runtime');
    const [row] = await sql`SELECT ryg.public_draw_results() AS results`;
    if (row.results?.state === 'published') {
      // A publication may assign every remaining gift card at once.
      queueNotifications({ kind:'award',limit:15 });
    }
    return res.status(200).json(row.results);
  } catch {
    return res.status(503).json({ state:'unavailable' });
  }
};
