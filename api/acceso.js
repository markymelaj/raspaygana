'use strict';

const { connect } = require('../lib/neon-db');
const { hash,checkoutKey } = require('../lib/checkout-input');
const { makePasswordHash } = require('../lib/admin-auth');
const { protect } = require('../lib/checkout-config');

const origin = 'https://raspayganachile.vercel.app';
const html = `<!doctype html><html lang="es-CL"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Activar acceso · Raspa y Gana</title><link rel="stylesheet" href="/coleccion.css?v=828"><script src="/acceso.js?v=1" defer></script>
<style>form{display:grid;gap:.65rem;max-width:24rem}form[hidden]{display:none}label{display:grid;gap:.2rem;font-weight:700}input{padding:.55rem;border:1px solid #ab8794;border-radius:.5rem;background:#fffaf4;color:inherit}.button{justify-content:center}#setupStatus{margin-top:.8rem}</style>
</head><body><main class="shell invitation campaign-page"><h1>Activa tu acceso al panel</h1>
<p>Tu usuario es <strong>admin</strong>. Elige una contraseña nueva de al menos 20 caracteres.</p>
<form id="setupForm" hidden>
<input type="text" name="username" value="admin" autocomplete="username" hidden>
<label>Contraseña nueva<input id="setupPassword" name="password" type="password" minlength="20" maxlength="128" autocomplete="new-password" required></label>
<label>Repite la contraseña<input id="setupRepeat" type="password" maxlength="128" autocomplete="new-password" required></label>
<button class="button button-dark" type="submit">Activar mi acceso</button>
</form><p id="setupStatus" role="status"></p><a href="/api/operacion" id="setupPanel" hidden>Abrir el panel</a></main></body></html>`;

module.exports = async function setup(req,res) {
  protect(res);
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
  if (req.method === 'GET') {
    res.setHeader('Content-Type','text/html; charset=utf-8');
    return res.status(200).send(html);
  }
  if (req.method !== 'POST') return res.status(405).end();
  if (process.env.VERCEL_ENV !== 'production' || req.headers.host !== new URL(origin).host ||
      req.headers.origin !== origin || req.headers['content-type']?.split(';')[0] !== 'application/json') {
    return res.status(403).end();
  }
  try {
    const body = typeof req.body === 'string' && req.body.length < 600 ? JSON.parse(req.body) : req.body;
    if (!checkoutKey(body?.token) || typeof body.password !== 'string' || body.password.length < 20 ||
        body.password.length > 128 || Buffer.byteLength(body.password) > 256) return res.status(400).end();
    const proof = hash(body.token);
    const sql = connect(process.env.RYG_CHECKOUT_DATABASE_URL,'ryg_checkout_runtime');
    const [row] = await sql`SELECT ryg.operator_setup_pending(${proof}) AS pending`;
    if (!row.pending) return res.status(410).end();
    const [result] = await sql`SELECT ryg.finish_operator_setup(${proof},${makePasswordHash(body.password)}) AS saved`;
    return res.status(result.saved ? 204 : 410).end();
  } catch { return res.status(503).end(); }
};
