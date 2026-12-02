'use strict';

const statusLine = document.getElementById('operations-status');
const mailLine = document.getElementById('mail-status');
const retry = document.getElementById('retry-notifications');
const awards = document.getElementById('awards');
const currency = new Intl.NumberFormat('es-CL',{ style:'currency',currency:'CLP' });
const timestamp = new Intl.DateTimeFormat('es-CL',{
  dateStyle:'short',timeStyle:'short',timeZone:'America/Santiago'
});
const types = { instant:'Raspe instantáneo',complementary:'Sorteo complementario',year_end:'Sorteo de fin de año' };
const alerts = { accepted:'Aceptado por el proveedor',queued:'Pendiente',attention:'Requiere revisión' };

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
  const response = await fetch('/api/operacion?data=1',{ cache:'no-store' });
  if (!response.ok) throw Error('No se pudo consultar la actividad de la campaña.');
  const data = await response.json();
  statusLine.textContent = `${data.sales} compras pagadas · ${data.review} en revisión · ${data.awards.length} premios adjudicados.`;
  mailLine.textContent = (data.configured ? 'Proveedor de correo configurado. ' : 'Falta conectar el proveedor de correo. ') +
    `${data.mail.accepted} envíos aceptados · ${data.mail.queued} pendientes · ${data.mail.attention} para revisar.`;
  retry.hidden = !data.configured || !data.mail.queued;
  drawRows(data.awards);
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

refresh().catch(error => { statusLine.textContent = error.message; });
