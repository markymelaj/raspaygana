'use strict';

const statusLine = document.getElementById('operations-status');
const mailLine = document.getElementById('mail-status');
const retry = document.getElementById('retry-notifications');
const awards = document.getElementById('awards');
const activityHours = document.getElementById('activityHours');
const refreshButton = document.getElementById('activityRefresh');
const activityRows = document.getElementById('activityRows');
const currency = new Intl.NumberFormat('es-CL',{ style:'currency',currency:'CLP' });
const timestamp = new Intl.DateTimeFormat('es-CL',{
  dateStyle:'short',timeStyle:'short',timeZone:'America/Santiago'
});
const types = { instant:'Raspe instantáneo',complementary:'Sorteo complementario',year_end:'Sorteo de fin de año' };
const alerts = { accepted:'Aceptado por el proveedor',queued:'Pendiente',attention:'Requiere revisión' };
const get = id => document.getElementById(id);
let pendingRefresh;

function drawActivity(activity) {
  const { sales,firstVisitAt } = activity;
  const first = Date.parse(firstVisitAt);
  const labels = {
    activityVisits:activity.visits,
    activityInterested:activity.interested,
    activityStarted:sales.started,
    activityLinks:sales.payment_links,
    activityPaid:sales.paid,
    activityRevenue:currency.format(sales.revenue)
  };
  for (const [id,value] of Object.entries(labels)) get(id).textContent = value;
  get('activityCards').hidden = false;
  get('activityTime').textContent = 'Actualizado ' + timestamp.format(new Date(activity.endsAt)) + ' · Se actualiza cada 30 segundos con el panel abierto.';
  get('activityOrders').textContent = `En espera de pago: ${sales.waiting} · Procesando: ${sales.pending} · Enlaces vencidos sin pago: ${sales.expired} · Rechazados: ${sales.rejected}.`;
  get('activityCoverage').textContent = (firstVisitAt
    ? 'Primera visita registrada el ' + timestamp.format(new Date(firstVisitAt)) + '. '
    : 'Aún no hay visitas registradas con el nuevo seguimiento. ') +
    'Las visitas se cuentan por sesión del navegador. Elegir una tarjeta muestra interés. El pedido empieza al continuar al pago.';
  activityRows.replaceChildren();
  for (const hour of activity.hours) {
    const row = activityRows.insertRow();
    const start = Date.parse(hour.startsAt);
    const hasTrafficTracking = Number.isFinite(first) && start + 60 * 60 * 1000 > first;
    const values = [timestamp.format(new Date(start)),hasTrafficTracking ? hour.visits : '—',
      hasTrafficTracking ? hour.interested : '—',hour.started,hour.paymentLinks,hour.paid,currency.format(hour.revenue)];
    for (const value of values) row.insertCell().textContent = value;
  }
}

function drawRows(list) {
  awards.replaceChildren();
  for (const award of list) {
    const row = awards.insertRow();
    const values = [
      currency.format(award.amount),
      award.code,
      (types[award.mode] || 'Premio') + ' · ' + timestamp.format(new Date(award.date)),
      [award.email,award.phone].filter(Boolean).join(' · ') || 'Sin contacto',
      award.eligible ? alerts[award.alert] : 'Participación anulada: revisar antes de entregar'
    ];
    for (const value of values) row.insertCell().textContent = value;
  }
  if (!list.length) {
    const cell = awards.insertRow().insertCell();
    cell.colSpan = 5;
    cell.textContent = 'Todavía no hay premios adjudicados.';
  }
}

async function refresh() {
  pendingRefresh?.abort();
  const read = new AbortController();
  pendingRefresh = read;
  const hours = activityHours.value;
  try {
    const response = await fetch('/api/operacion?data=1&hours=' + hours,{ cache:'no-store',signal:read.signal });
    if (!response.ok) throw Error('No se pudo consultar la actividad de la campaña.');
    const data = await response.json();
    if (read.signal.aborted) return;
    statusLine.textContent = `${data.sales} compras pagadas en total · ${data.review} en revisión · ${data.awards.length} premios adjudicados.`;
    drawActivity(data.activity);
    mailLine.textContent = (data.configured ? 'Proveedor de correo configurado. ' : 'Falta conectar el proveedor de correo. ') +
      `${data.mail.accepted} envíos aceptados · ${data.mail.queued} pendientes · ${data.mail.attention} para revisar.`;
    retry.hidden = !data.configured || !data.mail.queued;
    drawRows(data.awards);
  } catch (error) {
    if (!read.signal.aborted) statusLine.textContent = error.message;
  } finally {
    if (pendingRefresh === read) pendingRefresh = null;
  }
}

retry.addEventListener('click',async () => {
  retry.disabled = true;
  try {
    const response = await fetch('/api/operacion?data=1',{ method:'POST',headers:{ 'X-RYG-Intent':'retry-mail' } });
    if (!response.ok) throw Error('No se pudieron procesar los envíos pendientes.');
    await refresh();
  } catch (error) { statusLine.textContent = error.message; }
  finally { retry.disabled = false; }
});

activityHours.addEventListener('change',refresh);
refreshButton.addEventListener('click',refresh);
document.addEventListener('visibilitychange',() => {
  if (!document.hidden) void refresh();
});
setInterval(() => {
  if (!document.hidden && !pendingRefresh) void refresh();
},30000);
void refresh();
