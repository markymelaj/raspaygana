'use strict';

const { authorizeOperator } = require('../lib/operator-access');
const { connect } = require('../lib/neon-db');
const { protect } = require('../lib/checkout-config');

const html = `<!doctype html><html lang="es-CL"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Referidos y comisiones · Raspa y Gana</title>
<link rel="stylesheet" href="/coleccion.css?v=828"><script src="/referidos.js?v=1" defer></script>
<style>
main.campaign-page{max-width:68rem;padding:clamp(1.1rem,4vw,3.2rem) 0}
.ref-form{display:flex;align-items:end;gap:.55rem;flex-wrap:wrap;margin:.8rem 0}
.ref-form label,.new-link{display:grid;gap:.25rem;font-weight:700}.ref-form label{width:min(100%,25rem)}
.ref-form input,.new-link input{padding:.55rem;border:1px solid #ac8993;border-radius:.5rem;background:#fffaf4;color:inherit;min-width:0}
.new-link{padding:.8rem;border:1px solid #dfcec0;border-radius:.7rem}.new-link[hidden]{display:none}
.ref-table{min-width:46rem;white-space:nowrap}caption{text-align:start}
</style></head><body><main class="shell invitation campaign-page">
<a href="/api/operacion">Volver a ventas y actividad</a>
<h1>Referidos y comisiones</h1>
<p>Cada enlace registra una comisión del <strong>50% del monto pagado</strong>, antes de las comisiones del medio de pago. Los pedidos reembolsados o en revisión quedan fuera del cálculo.</p>
<form class="ref-form" id="refForm">
<label>Nombre de la persona<input id="refName" minlength="2" maxlength="60" placeholder="Ej. María Pérez" required></label>
<button class="button button-dark" type="submit">Crear enlace</button>
</form>
<div class="new-link" id="newLink" hidden>
<label>Enlace para compartir<input id="newUrl" readonly></label>
<div><button class="button button-outline" type="button" id="copyNew">Copiar enlace</button></div>
</div>
<p id="refStatus" role="status">Cargando referidos…</p>
<h2>Resumen por persona</h2>
<div class="campaign-table"><table class="ref-table">
<thead><tr><th>Nombre</th><th>Pedidos</th><th>Compras pagadas</th><th>Monto pagado</th><th>Comisión</th><th>Reembolsos o revisión</th><th>Enlace</th></tr></thead>
<tbody id="refRows"></tbody></table></div>
<h2>Últimos pedidos asociados</h2>
<div class="campaign-table"><table class="ref-table">
<thead><tr><th>Fecha</th><th>Persona</th><th>Pedido</th><th>Estado</th><th>Monto</th><th>Comisión</th></tr></thead>
<tbody id="refOrders"></tbody></table></div>
</main></body></html>`;

function referralName(body) {
  const name = typeof body?.name === 'string' ? body.name.trim().replace(/ +/g,' ') : '';
  if (name.length < 2 || name.length > 60 || /[\x00-\x1f\x7f]/.test(name)) return null;
  const slug = name.toLowerCase().normalize('NFD').replace(/\p{M}/gu,'')
    .replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,36).replace(/-+$/g,'') || 'referido';
  return { name,slug };
}

function createReferralHandler({ env=process.env,authorize=authorizeOperator,open=connect }={}) {
  return async function referrals(req,res) {
    protect(res);
    res.setHeader('X-Frame-Options','DENY');
    if (!await authorize(req.headers.authorization,env)) {
      res.setHeader('WWW-Authenticate','Basic realm="Raspa y Gana Admin", charset="UTF-8"');
      return res.status(401).send('Acceso administrativo requerido.');
    }
    if (req.method === 'GET' && req.query?.data !== '1') {
      res.setHeader('Content-Type','text/html; charset=utf-8');
      return res.status(200).send(html);
    }
    if (req.query?.data !== '1' || !['GET','POST'].includes(req.method)) return res.status(405).end();
    try {
      const sql = open(env.RYG_CHECKOUT_DATABASE_URL,'ryg_checkout_runtime');
      if (req.method === 'GET') {
        const [row] = await sql`SELECT ryg.referrals_overview() AS summary`;
        return res.status(200).json(row.summary);
      }
      if (req.headers['x-ryg-intent'] !== 'create-referrer' || req.headers.origin !== 'https://' + req.headers.host ||
          req.headers['content-type']?.split(';')[0] !== 'application/json') return res.status(403).end();
      const person = referralName(typeof req.body === 'string' ? JSON.parse(req.body) : req.body);
      if (!person) return res.status(400).end();
      const [row] = await sql`SELECT ryg.create_sales_referrer(${person.name},${person.slug}) AS link`;
      return res.status(200).json(row.link);
    } catch { return res.status(503).json({ error:'unavailable' }); }
  };
}

module.exports = createReferralHandler();
module.exports.createReferralHandler = createReferralHandler;
