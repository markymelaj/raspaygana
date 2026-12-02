'use strict';

const { neon } = require('@neondatabase/serverless');

function connect(connectionString, expectedRole) {
  if (!connectionString) throw Error('database unavailable');
  const url = new URL(connectionString);
  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') throw Error('invalid database protocol');
  if (!url.hostname.endsWith('.neon.tech') || url.pathname !== '/raspaygana' ||
      decodeURIComponent(url.username) !== expectedRole || !url.password ||
      url.searchParams.get('sslmode') !== 'require') {
    throw Error('dedicated Neon database and limited role required');
  }
  return neon(connectionString);
}

module.exports = { connect };
