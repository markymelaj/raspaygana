'use strict';

const { authorized } = require('../lib/admin-auth');
const { connect } = require('../lib/neon-db');
const { protect } = require('../lib/checkout-config');
const { mailSettings,flushNotifications } = require('../lib/notifications');

const html = `<!doctype html>
<html lang="es-CL"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ventas y premios · Raspa y Gana</title><link rel="stylesheet" href="/coleccion.css?v=828"><script src="/operacion.js?v=1" defer></script>
</head><body><main class="shell invitation campaign-page">
<a href="/api/admin">Planificación</a>
<h1>Ventas y premios</h1>
<p id="operations-status" role="status">Consultando la actividad de la campaña…</p>
<p id="mail-status"></p>
<button class="button button-dark" id="retry-notifications" type="button" hidden>Procesar envíos pendientes</button>
<h2>Ganadores y contacto</h2>
<p>Comprueba la vigencia de la participación antes de entregar un premio.</p>
<div class="campaign-table"><table>
<thead><tr><th>Premio</th><th>Código</th><th>Adjudicación</th><th>Contacto</th><th>Estado del aviso</th></tr></thead>
<tbody id="awards"></tbody></table></div>
</main></body></html>`;

function createOperationsHandler({ env=process.env,authorize=authorized,open=connect,flush=flushNotifications }={}) {
  return async function operations(req,res) {
    protect(res);
    res.setHeader('X-Frame-Options','DENY');
    if (!authorize(req.headers.authorization,env.RYG_ADMIN_PASSWORD_HASH)) {
      res.setHeader('WWW-Authenticate','Basic realm="Raspa y Gana Admin", charset="UTF-8"');
      return res.status(401).send('Acceso administrativo requerido.');
    }
    if (req.method === 'POST' && req.query?.data === '1') {
      if (req.headers['x-ryg-intent'] !== 'retry-mail' || req.headers.origin !== 'https://' + req.headers.host) {
        return res.status(403).end();
      }
      const outcome = await flush({ limit:5,env });
      return res.status(outcome.retry ? 503 : 200).json(outcome);
    }
    if (req.method !== 'GET') return res.status(405).end();
    if (req.query?.data !== '1') {
      res.setHeader('Content-Type','text/html; charset=utf-8');
      return res.status(200).send(html);
    }
    try {
      const sql = open(env.RYG_CHECKOUT_DATABASE_URL,'ryg_checkout_runtime');
      const [row] = await sql`SELECT ryg.notification_operations() AS result`;
      return res.status(200).json({ ...row.result,configured:Boolean(mailSettings(env)) });
    } catch { return res.status(503).json({ error:'unavailable' }); }
  };
}

module.exports = createOperationsHandler();
module.exports.createOperationsHandler = createOperationsHandler;
