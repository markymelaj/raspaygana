'use strict';

const statusLine = document.getElementById('paymentStatus');
const details = document.getElementById('paymentDetails');
const retry = document.getElementById('paymentRetry');
const card = document.getElementById('purchasedCard');
const entry = document.getElementById('drawEntry');
const actions = document.getElementById('receiptActions');
const feedback = document.getElementById('receiptFeedback');
const scratchButton = document.getElementById('scratchButton');
const shareButton = document.getElementById('shareButton');
const giftLink = document.getElementById('giftLink');
const query = new URLSearchParams(location.search);
const payment = query.get('payment_id');
const order = query.get('pedido');
const validOrder = value => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value || '');
let receipt;
history.replaceState(history.state,'',validOrder(order) ? `${location.pathname}?pedido=${order}` : location.pathname);

const labels = {
  created: 'Todavía no tenemos confirmación del pago.', pending: 'Mercado Pago está procesando tu pago.',
  paid: 'Pago confirmado por Mercado Pago.', rejected: 'Mercado Pago no aprobó el pago.',
  refunded: 'El pago fue reembolsado.', review: 'El pago requiere una revisión.'
};

function recoverReceipt() {
  let saved = null;
  if (validOrder(order)) {
    try { saved = JSON.parse(localStorage.getItem(`ryg-receipt:${order}`)); } catch { /* Use this tab's receipt. */ }
  }
  if (!saved) saved = JSON.parse(sessionStorage.getItem('ryg-receipt') || 'null');
  return saved?.order && saved?.key && (!validOrder(order) || saved.order === order) ? saved : null;
}

async function checkoutRequest(action,body) {
  const response = await fetch(`/api/checkout?action=${action}`, {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(body), cache:'no-store'
  });
  if (!response.ok) throw Error('No se pudo completar esta acción.');
  return response.json();
}

function showPremium(characters) {
  const container = document.getElementById('premiumCharacters');
  container.replaceChildren();
  for (const character of characters || []) {
    const item = document.createElement('article');
    const portrait = document.createElement('span');
    const name = document.createElement('h3');
    const text = document.createElement('p');
    portrait.textContent = character.symbol;
    portrait.setAttribute('aria-hidden','true');
    name.textContent = character.name;
    text.textContent = character.message;
    item.append(portrait,name,text);
    container.append(item);
  }
  document.getElementById('premiumCollection').hidden = !container.children.length;
}

async function refresh() {
  retry.disabled = true;
  details.textContent = '';
  card.hidden = true;
  entry.hidden = true;
  actions.hidden = true;
  showPremium();
  try {
    receipt = recoverReceipt();
    if (!receipt) {
      statusLine.textContent = 'Abre esta página en el mismo navegador en que comenzaste el pago.';
      retry.hidden = true;
      return;
    }
    const body = { ...receipt, ...(payment && /^[1-9]\d{0,18}$/.test(payment) ? { payment } : {}) };
    const result = await checkoutRequest('status',body);
    statusLine.textContent = labels[result.state] || 'No pudimos comprobar el pago.';
    if (result.state === 'paid') details.textContent = 'Total confirmado: ' + Intl.NumberFormat('es-CL', { style: 'currency', currency: 'CLP' }).format(result.total);
    if (result.state === 'paid' && result.card) {
      const titles = { navidad:'¡Feliz Navidad!', nuevo:'¡Feliz 2027!', secreto:'Alguien pensó en ti' };
      card.dataset.design = result.card.design;
      document.getElementById('purchasedTitle').textContent = titles[result.card.design] || 'Tu tarjeta';
      document.getElementById('purchasedRecipient').textContent = result.card.recipient ? `Para ${result.card.recipient}` : '';
      document.getElementById('purchasedMessage').textContent = result.card.message || '';
      document.getElementById('purchasedSender').textContent = result.card.sender ? `De ${result.card.sender}` : '';
      card.hidden = false;
    }
    if (result.state === 'paid' && result.entry) {
      entry.textContent = `Participación inscrita para el sorteo de $500.000. Código ${result.entry}.`;
      entry.hidden = false;
    }
    if (result.state === 'paid' && result.public) {
      actions.hidden = false;
      scratchButton.hidden = !result.entry;
      showPremium(result.characters);
    }
    retry.hidden = !['created','pending'].includes(result.state);
  } catch {
    statusLine.textContent = 'No pudimos comprobar el pago. Puedes volver a intentarlo.';
    retry.hidden = false;
  } finally { retry.disabled = false; }
}

scratchButton.addEventListener('click',async () => {
  scratchButton.disabled = true;
  try {
    const result = await checkoutRequest('scratch',receipt);
    const amount = Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP'}).format(result.amount || 0);
    feedback.textContent = result.state === 'revealed' ? (result.amount ? `¡Ganaste una gift card de ${amount}! Te contactaremos para entregarla.` :
      'Este raspe quedó registrado para el sorteo de fin de año.') :
      result.state === 'waiting' ? 'Tu participación ya está registrada. Puedes volver cuando se habilite un premio instantáneo.' :
      result.state === 'registered' ? 'Tu participación está registrada para el sorteo.' : 'El período para raspar terminó.';
  } catch (error) { feedback.textContent = error.message; }
  finally { scratchButton.disabled = false; }
});

shareButton.addEventListener('click',async () => {
  shareButton.disabled = true;
  try {
    const result = await checkoutRequest('share',receipt);
    if (!/^[a-f0-9]{64}$/.test(result.token || '')) throw Error('El enlace de regalo no está disponible.');
    giftLink.value = `${location.origin}/regalo.html#regalo=${result.token}`;
    giftLink.hidden = false;
    document.getElementById('giftLinkLabel').hidden = false;
    const whatsapp = document.getElementById('shareWhatsApp');
    whatsapp.href = `https://wa.me/?text=${encodeURIComponent(`Te envié una tarjeta de Raspa y Gana. Ábrela aquí: ${giftLink.value}`)}`;
    whatsapp.hidden = false;
    feedback.textContent = 'Enlace de regalo listo.';
  } catch (error) { feedback.textContent = error.message; }
  finally { shareButton.disabled = false; }
});

retry.addEventListener('click', refresh);
refresh();
