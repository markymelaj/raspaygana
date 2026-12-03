'use strict';

const { authorizeOperator } = require('../lib/operator-access');
const { connect } = require('../lib/neon-db');
const { protect } = require('../lib/checkout-config');
const { mailSettings,flushNotifications } = require('../lib/notifications');

const html = `<!doctype html>
<html lang="es-CL"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ventas y actividad · Raspa y Gana</title><link rel="stylesheet" href="/coleccion.css?v=828"><script src="/operacion.js?v=2" defer></script>
<style>
main.campaign-page{max-width:68rem;padding:clamp(1.1rem,4vw,3.2rem) 0}
.activity-heading{display:flex;justify-content:space-between;align-items:end;gap:1rem;flex-wrap:wrap;margin-bottom:.75rem}
.activity-heading h2{margin:0}.activity-controls{display:flex;gap:.5rem;align-items:end;flex-wrap:wrap}
.activity-controls label{display:grid;gap:.2rem;font-size:.83rem;font-weight:700}
.activity-controls select{padding:.47rem .6rem;border:1px solid #b3918d;border-radius:.5rem;background:#fffaf5;color:inherit}
.activity-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:.6rem;margin:.65rem 0}
.activity-cards>div{margin:0;padding:.65rem .85rem;border:1px solid #dccab8;border-radius:.65rem;background:#fffdf7}
.activity-cards dt{font-size:.82rem;font-weight:700}.activity-cards dd{margin:0;font-size:1.5rem;font-weight:800;line-height:1.3}
.activity-note{font-size:.87rem;color:var(--muted)}.activity-table{min-width:35rem;white-space:nowrap}
</style></head><body><main class="shell invitation campaign-page">
<a href="/api/admin">Planificación</a> · <a href="/api/referidos">Referidos y comisiones</a>
<h1>Ventas y actividad</h1>
<p id="operations-status" role="status">Consultando la actividad de la campaña…</p>
<section aria-labelledby="activityTitle">
<div class="activity-heading">
<h2 id="activityTitle">Primeras horas</h2>
<div class="activity-controls">
<label for="activityHours">Período
<select id="activityHours"><option value="1">Última hora</option><option value="3" selected>Últimas 3 horas</option><option value="24">Últimas 24 horas</option></select>
</label><button class="button button-outline button-small" id="activityRefresh" type="button">Actualizar</button>
</div>
</div>
<p class="activity-note" id="activityTime"></p>
<dl class="activity-cards" id="activityCards" hidden>
<div><dt>Visitas</dt><dd id="activityVisits">—</dd></div>
<div><dt>Eligieron tarjeta</dt><dd id="activityInterested">—</dd></div>
<div><dt>Pedidos iniciados</dt><dd id="activityStarted">—</dd></div>
<div><dt>Con enlace de pago</dt><dd id="activityLinks">—</dd></div>
<div><dt>Compras pagadas</dt><dd id="activityPaid">—</dd></div>
<div><dt>Monto pagado</dt><dd id="activityRevenue">—</dd></div>
</dl>
<p id="activityOrders"></p>
<p class="activity-note" id="activityCoverage"></p>
<div class="campaign-table"><table class="activity-table">
<caption>Detalle por hora de Chile continental</caption>
<thead><tr><th>Desde</th><th>Visitas</th><th>Eligieron tarjeta</th><th>Pedidos</th><th>Con enlace</th><th>Pagadas</th><th>Monto</th></tr></thead>
<tbody id="activityRows"></tbody>
</table></div>
</section>
<h2>Correos y premios</h2>
<p id="mail-status"></p>
<button class="button button-dark" id="retry-notifications" type="button" hidden>Procesar envíos pendientes</button>
<h2>Ganadores y contacto</h2>
<p>Comprueba la vigencia de la participación antes de entregar un premio.</p>
<div class="campaign-table"><table>
<thead><tr><th>Premio</th><th>Código</th><th>Adjudicación</th><th>Contacto</th><th>Estado del aviso</th></tr></thead>
<tbody id="awards"></tbody></table></div>
</main></body></html>`;

function createOperationsHandler({ env=process.env,authorize=authorizeOperator,open=connect,flush=flushNotifications }={}) {
  return async function operations(req,res) {
    protect(res);
    res.setHeader('X-Frame-Options','DENY');
    if (!await authorize(req.headers.authorization,env)) {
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
      const hours = ['1','3','24'].includes(req.query?.hours) ? Number(req.query.hours) : 3;
      const [row] = await sql`SELECT ryg.notification_operations() AS result,ryg.store_activity(${hours}) AS activity`;
      return res.status(200).json({ ...row.result,activity:row.activity,configured:Boolean(mailSettings(env)) });
    } catch { return res.status(503).json({ error:'unavailable' }); }
  };
}

module.exports = createOperationsHandler();
module.exports.createOperationsHandler = createOperationsHandler;
