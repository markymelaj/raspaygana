'use strict';

const { timingSafeEqual } = require('node:crypto');
const { flushNotifications } = require('../lib/notifications');

module.exports = async function notifications(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  if (req.method !== 'GET') return res.status(405).end();
  const secret = process.env.CRON_SECRET;
  const header = req.headers.authorization;
  if (!secret || secret.length < 32 || typeof header !== 'string') return res.status(401).end();
  const expected = Buffer.from('Bearer ' + secret);
  const actual = Buffer.from(header);
  if (expected.length !== actual.length || !timingSafeEqual(expected,actual)) return res.status(401).end();
  const result = await flushNotifications({ limit:10 });
  return res.status(result.retry ? 503 : 200).json(result);
};
