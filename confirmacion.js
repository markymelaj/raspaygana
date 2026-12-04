import { checkout, clp, compactGiftLink, connectScratch, paintCard } from './entrega.js?v=907';
import { mountSack } from './sacos-juego.js?v=907';

const get = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const order = query.get('pedido');
let payment = query.get('payment_id');
const validId = value => /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value || '');
let receipt;
let retries = 0;
let timer;

const savedKey = /^#acceso=([a-f0-9]{64})$/.exec(location.hash)?.[1];
history.replaceState(history.state,'',validId(order) ? location.pathname + '?pedido=' + order : location.pathname);

function recoverReceipt() {
  if (savedKey && validId(order)) {
    const value = { order,key:savedKey };
    try { localStorage.setItem('ryg-receipt:' + order,JSON.stringify(value)); } catch { /* The current page can still show the receipt. */ }
    return value;
  }
  let stored;
  try {
    stored = (validId(order) && localStorage.getItem('ryg-receipt:' + order)) || sessionStorage.getItem('ryg-receipt');
    const value = JSON.parse(stored || 'null');
    if (validId(value?.order) && /^[a-f0-9]{64}$/.test(value.key) && (!validId(order) || value.order === order)) return value;
  } catch { /* No receipt is available in this browser. */ }
  return null;
}

async function prepareShare(item, body, product) {
  const retry = item.querySelector('[data-prepare]');
  const whatsapp = item.querySelector('[data-whatsapp]');
  const copy = item.querySelector('[data-copy]');
  const feedback = item.querySelector('[data-share-status]');
  async function setup() {
    retry.disabled = true;
    retry.textContent = 'Preparando tu tarjeta…';
    try {
      const result = await checkout('share',body);
      const link = compactGiftLink(result.token);
      const message = product === 'saco'
        ? '🎁 ¡Te mandé un saco de los Viejitos Pascueros! Ábrelo aquí para descubrir tu postal y tu raspe. '
        : product === 'duo'
        ? '¡Te envié una tarjeta con un raspe! Ábrela para leer tu dedicatoria y participar por $500.000 el 31 de diciembre. '
        : '¡Te envié una tarjeta! Ábrela para leer tu dedicatoria. ';
      whatsapp.href = 'https://wa.me/?text=' + encodeURIComponent(message + link);
      whatsapp.hidden = false;
      copy.hidden = !navigator.clipboard;
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(link);
          feedback.textContent = 'Enlace de tu tarjeta copiado.';
        } catch {
          feedback.textContent = 'Prueba compartir directamente por WhatsApp.';
        }
      };
      retry.hidden = true;
      feedback.textContent = '';
    } catch {
      retry.textContent = 'Reintentar el envío';
      feedback.textContent = 'Todavía no pudimos preparar el enlace de tu tarjeta.';
      retry.disabled = false;
    }
  }
  retry.addEventListener('click',setup);
  await setup();
}

function showPaid(result) {
  get('orderLabel').textContent = 'Pago confirmado · ' + clp(result.total);
  const isSack = result.product === 'saco';
  get('paymentTitle').textContent = isSack ? 'Tus dos sacos están listos.' : result.product === 'triple' ? 'Tus tres tarjetas están listas.' : 'Tu tarjeta está lista.';
  get('paymentStatus').textContent = isSack ? 'Abre el tuyo y manda el segundo por WhatsApp.' : result.product === 'duo'
    ? 'Raspa tu sorpresa y envía la tarjeta. Quien la recibe tiene su propio raspe.'
    : 'Tu regalo está listo para compartir.';
  const cards = get('receiptCards');
  const template = get('receiptCardTemplate');
  const purchaseCards = result.cards?.length ? result.cards : result.card ? [{ ...result.card,slot:1,entry:result.entry }] : [];
  for (const card of purchaseCards) {
    const item = template.content.firstElementChild.cloneNode(true);
    paintCard(item.querySelector('.custom-card'),card);
    cards.append(item);
    if (!result.public) continue;
    const body = { ...receipt,slot:card.slot };
    if (card.entry) {
      item.querySelector('[data-entry]').hidden = false;
      item.querySelector('[data-entry-code]').textContent = 'Código para resultados: ' + card.entry.slice(0,8) + '-' + card.entry.slice(-4);
      const panel = item.querySelector('[data-scratch]');
      panel.hidden = false;
      if (isSack) item.querySelector('[data-whatsapp]').firstChild.textContent = 'Enviar el segundo saco por WhatsApp ';
      connectScratch(panel,() => checkout('scratch',body),card,null,isSack ? mountSack(panel) : null);
    }
    void prepareShare(item,body,result.product);
  }
  get('premiumCollection').hidden = result.product !== 'premium';
  if (result.public && result.product !== 'triple') void offerBundle();
  const copyReceipt = get('copyReceipt');
  copyReceipt.hidden = !navigator.clipboard;
  copyReceipt.onclick = async () => {
    try {
      await navigator.clipboard.writeText(location.origin + '/confirmacion.html?pedido=' + receipt.order + '#acceso=' + receipt.key);
      get('receiptFeedback').textContent = 'Acceso copiado. Guárdalo para volver a tu compra y compartir tu tarjeta.';
    } catch { get('receiptFeedback').textContent = 'El navegador no permitió copiar el acceso.'; }
  };
}

async function offerBundle() {
  try {
    const response = await fetch('/api/checkout?action=config',{ cache:'no-store' });
    const offer = await response.json();
    if (offer.products?.triple !== 1980) return;
    sessionStorage.setItem('ryg-triple-source',JSON.stringify(receipt));
    get('bundleLink').addEventListener('click',() => sessionStorage.setItem('ryg-triple-source',JSON.stringify(receipt)));
    get('bundleOffer').hidden = false;
  } catch { /* The original purchase stays available. */ }
}

async function refresh() {
  clearTimeout(timer);
  const retry = get('paymentRetry');
  const status = get('paymentStatus');
  retry.disabled = true;
  receipt = recoverReceipt();
  if (!receipt) {
    get('paymentTitle').textContent = 'Encuentra tu compra';
    status.textContent = 'Abre esta página en el mismo navegador donde empezaste el pago.';
    return;
  }
  try {
    let result = await checkout('status',receipt);
    if (result.state !== 'paid' && /^[1-9]\d{0,18}$/.test(payment || '')) {
      try {
        result = await checkout('status',{ ...receipt,payment });
        payment = null;
      } catch (error) {
        if ([400,404].includes(error.status)) payment = null;
      }
    }
    retry.hidden = !['created','pending'].includes(result.state);
    if (result.state === 'paid') {
      showPaid(result);
      return;
    }
    get('paymentTitle').textContent = {
      created:'Esperando el pago', pending:'Confirmando tu pago', rejected:'El pago fue rechazado',
      refunded:'El pago fue reembolsado', review:'Estamos revisando tu pago'
    }[result.state] || 'Estado de tu pago';
    status.textContent = retry.hidden ? 'Consulta el detalle de la operación en Mercado Pago.' : 'Esta página se actualizará cuando Mercado Pago confirme la operación.';
    if (!retry.hidden && retries < 8) {
      retries++;
      timer = setTimeout(refresh,4500);
    } else if (!retry.hidden) status.textContent = 'Mercado Pago todavía no confirma la operación. Puedes volver a comprobar.';
  } catch (error) {
    status.textContent = error.message;
    retry.hidden = false;
  } finally { retry.disabled = false; }
}

get('paymentRetry').addEventListener('click', () => { retries = 0; void refresh(); });
void refresh();
