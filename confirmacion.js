'use strict';

const statusLine = document.getElementById('paymentStatus');
const details = document.getElementById('paymentDetails');
const retry = document.getElementById('paymentRetry');
const payment = new URLSearchParams(location.search).get('payment_id');
history.replaceState(history.state, '', location.pathname);

const labels = {
  created: 'Todavía no tenemos confirmación del pago.', pending: 'Mercado Pago está procesando tu pago.',
  paid: 'Pago confirmado por Mercado Pago.', rejected: 'Mercado Pago no aprobó el pago.',
  refunded: 'El pago fue reembolsado.', review: 'El pago requiere una revisión.'
};

async function refresh() {
  retry.disabled = true;
  details.textContent = '';
  try {
    const saved = JSON.parse(sessionStorage.getItem('ryg-receipt') || 'null');
    if (!saved?.order || !saved?.key) {
      statusLine.textContent = 'Abre esta página en el mismo navegador en que comenzaste el pago.';
      retry.hidden = true;
      return;
    }
    const body = { ...saved, ...(payment && /^[1-9]\d{0,18}$/.test(payment) ? { payment } : {}) };
    const response = await fetch('/api/checkout?action=status', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store'
    });
    if (!response.ok) throw Error('Could not confirm payment');
    const result = await response.json();
    statusLine.textContent = labels[result.state] || 'No pudimos comprobar el pago.';
    if (result.state === 'paid') details.textContent = 'Total confirmado: ' + Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(result.total);
    retry.hidden = !['created','pending'].includes(result.state);
  } catch {
    statusLine.textContent = 'No pudimos comprobar el pago. Puedes volver a intentarlo.';
    retry.hidden = false;
  } finally { retry.disabled = false; }
}

retry.addEventListener('click', refresh);
refresh();
