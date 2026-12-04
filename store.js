'use strict';

const products = {
  saco: ['Sacos de los Viejitos Pascueros', '$1.000', 'Abre tu saco y envía el otro por WhatsApp para que alguien más pueda jugar.', 'DOS SACOS · UNA TARJETA PERSONALIZADA'],
  single: ['Tarjeta individual', '$990', 'Una tarjeta digital y tu raspe personal.', 'TU RASPE PERSONAL + TARJETA'],
  duo: ['Pack Dúo', '$1.490', 'Tu raspe personal y una tarjeta con un segundo raspe para que quien la reciba también participe.', 'UNA TARJETA · TU RASPE Y EL DE QUIEN LA RECIBE'],
  premium: ['Premium', '$1.990', 'Una tarjeta digital, tu raspe y los cuatro personajes de la colección.', 'TARJETA + RASPE + COLECCIÓN'],
  triple: ['Tres tarjetas · 3×2', '$1.980', 'Tres tarjetas independientes y tres raspes personales para ti.', 'DISEÑO DE TU PRIMERA TARJETA']
};
const titles = { navidad: '¡Feliz Navidad!', nuevo: '¡Feliz 2027!', secreto: 'Alguien pensó en ti', duende: 'Un detalle para ti' };
const get = id => document.getElementById(id);
const checkoutButton = get('checkoutButton');
const checkoutMessage = get('checkoutMessage');
let selectedProduct;
let access;
let attempt;
let checkoutOffer;
let promoSource;
let activitySession;
const currency = new Intl.NumberFormat('es-CL', { style:'currency', currency:'CLP' });
const referralPattern = /^[a-z0-9][a-z0-9-]{0,35}-[0-9a-f]{12}$/;

function rememberReferral() {
  const code = new URLSearchParams(location.search).get('ref');
  try {
    if (code && referralPattern.test(code)) {
      localStorage.setItem('ryg-referral',JSON.stringify({ code,expires:Date.now() + 30 * 24 * 60 * 60 * 1000 }));
      return code;
    }
    const previous = JSON.parse(localStorage.getItem('ryg-referral') || 'null');
    if (previous && previous.expires > Date.now() && referralPattern.test(previous.code)) return previous.code;
  } catch { /* This visit still works with storage disabled. */ }
  return code && referralPattern.test(code) ? code : null;
}

const referral = rememberReferral();

function trackActivity(event,product='') {
  if (navigator.globalPrivacyControl || navigator.doNotTrack === '1' || typeof crypto.randomUUID !== 'function') return;
  const now = Date.now();
  try {
    activitySession ||= JSON.parse(sessionStorage.getItem('ryg-activity') || 'null');
  } catch { /* Keep the identifier in this page when storage is unavailable. */ }
  if (!activitySession?.id || !(activitySession.expires > now) || !Array.isArray(activitySession.events)) {
    activitySession = { id:crypto.randomUUID(),expires:0,events:[] };
  }
  activitySession.expires = now + 30 * 60 * 1000;
  const key = event + ':' + product;
  if (activitySession.events.includes(key)) {
    rememberActivity();
    return;
  }
  const session = activitySession;
  session.events.push(key);
  rememberActivity();
  void fetch('/api/checkout?action=activity',{
    method:'POST',headers:{ 'Content-Type':'application/json' },keepalive:true,
    body:JSON.stringify({ session:session.id,event,product })
  }).then(response => {
    if (!response.ok) throw Error('activity unavailable');
  }).catch(() => {
    session.events = session.events.filter(recorded => recorded !== key);
    if (activitySession === session) rememberActivity();
  });
}

function rememberActivity() {
  try { sessionStorage.setItem('ryg-activity',JSON.stringify(activitySession)); } catch { /* Continue without storage. */ }
}

function trackFirstVisit() {
  if (document.visibilityState !== 'visible') return;
  trackActivity('visit');
  document.removeEventListener('visibilitychange',trackFirstVisit);
}

function randomKey() {
  return Array.from(crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, '0')).join('');
}

async function enableCheckout() {
  try {
    const fragment = location.hash.match(/^#acceso=([a-f0-9]{64})$/);
    if (fragment) {
      access = fragment[1];
      history.replaceState(history.state, '', location.pathname + location.search);
      sessionStorage.setItem('ryg-sandbox-access', access);
    } else access = sessionStorage.getItem('ryg-sandbox-access');
    const response = await fetch('/api/checkout?action=config', {
      headers:access ? { 'X-RYG-Sandbox-Key':access } : {}, cache:'no-store'
    });
    checkoutOffer = response.ok ? await response.json() : null;
    showPrizeStatus(checkoutOffer?.instant);
    const query = new URLSearchParams(location.search);
    if (query.get('oferta') === '3x2' && checkoutOffer?.products?.triple === 1980) {
      try { promoSource = JSON.parse(sessionStorage.getItem('ryg-triple-source') || 'null'); } catch { /* Normal catalogue. */ }
      if (promoSource?.order && /^[a-f0-9]{64}$/.test(promoSource.key || '')) openProduct('triple');
    } else if (['duo','saco'].includes(query.get('regalar'))) openProduct(query.get('regalar'));
    updateCheckout();
  } catch {
    checkoutOffer = null;
    updateCheckout();
  }
}

function showPrizeStatus(instant) {
  if (!instant) return;
  const status = get('instantStatus');
  if (instant.state === 'available' && Number.isSafeInteger(instant.amount)) {
    status.textContent = `En juego: gift card de ${currency.format(instant.amount)}.`;
  } else if (instant.state === 'pending') {
    status.textContent = 'Por ahora no hay premios instantáneos activos.';
  } else return;
  status.hidden = false;
}

function updateCheckout() {
  const price = checkoutOffer?.products?.[selectedProduct];
  const isSack = selectedProduct === 'saco';
  const visible = checkoutOffer?.available && (checkoutOffer.products || isSack ? Number.isSafeInteger(price) :
    !checkoutOffer.product || checkoutOffer.product === selectedProduct);
  checkoutButton.hidden = !visible;
  const hasTerms = visible && /^\/bases\/[a-z0-9-]+\.html$/.test(checkoutOffer.terms || '');
  get('checkoutTerms').hidden = !hasTerms;
  get('checkoutAccept').required = !!hasTerms;
  get('checkoutEmail').required = Boolean(hasTerms);
  get('contactHelp').textContent = hasTerms && checkoutOffer.products
    ? 'Usaremos tu correo para el respaldo de tu compra y para contactarte si ganas.'
    : hasTerms ? 'Usa tu correo verificado para registrar la compra y la participación.'
      : 'Ingresa un correo o teléfono de contacto.';
  if (hasTerms) get('checkoutTermsLink').href = checkoutOffer.terms;
  if (Number.isSafeInteger(price)) get('previewPrice').textContent = currency.format(price);
  checkoutButton.firstChild.textContent = isSack && visible
    ? 'Pagar ' + currency.format(price) + ' con Mercado Pago ' : 'Continuar al pago ';
  if (isSack) checkoutMessage.textContent = visible ? '' : checkoutOffer === undefined
    ? 'Consultando disponibilidad…' : 'La compra de los sacos no está disponible en este momento.';
}

function updateCard() {
  const design = get('design').value;
  get('cardPreview').dataset.design = design;
  get('previewTitle').textContent = titles[design];
  get('previewTo').textContent = get('recipient').value ? 'Para ' + get('recipient').value : '';
  get('previewMsg').textContent = get('dedication').value || 'Un detalle para alguien especial.';
  get('previewFrom').textContent = get('sender').value ? 'De ' + get('sender').value : '';
}

function openProduct(code) {
  const product = products[code];
  if (!product) return;
  trackActivity('selection',code);
  selectedProduct = code;
  get('customizer-title').textContent = code === 'saco' ? 'Prepara tu saco de regalo' : 'Personaliza tu tarjeta';
  checkoutMessage.textContent = '';
  for (const [index, id] of ['previewName', 'previewPrice', 'previewDesc', 'previewPack'].entries()) get(id).textContent = product[index];
  const extras = get('extraCards');
  extras.hidden = code !== 'triple';
  get('dedicationSummary').textContent = code === 'triple' ? 'Personalizar tarjeta 1' : 'Agregar una dedicatoria';
  if (code === 'triple' && !extras.children.length) {
    for (const [index, design] of ['nuevo','secreto'].entries()) {
      const section = get('extraCardTemplate').content.cloneNode(true);
      section.querySelector('summary').textContent = `Personalizar tarjeta ${index + 2}`;
      section.querySelector('select').value = design;
      extras.append(section);
    }
  }
  updateCheckout();
  updateCard();
  const preview = get('preview');
  if (!preview.open) preview.showModal();
  preview.scrollTop = 0;
}

for (const button of document.querySelectorAll('[data-product]')) button.addEventListener('click', () => openProduct(button.dataset.product));

async function promoCheckoutKey(key) {
  const bytes = Uint8Array.from(key.match(/../g), value => Number.parseInt(value,16));
  const secret = await crypto.subtle.importKey('raw',bytes,{ name:'HMAC',hash:'SHA-256' },false,['sign']);
  const signature = await crypto.subtle.sign('HMAC',secret,new TextEncoder().encode('raspaygana:triple:checkout'));
  return Array.from(new Uint8Array(signature), byte => byte.toString(16).padStart(2,'0')).join('');
}

for (const id of ['design', 'recipient', 'dedication', 'sender']) get(id).addEventListener('input', updateCard);

get('checkoutBack').addEventListener('click', () => get('preview').close());
get('checkoutEmail').addEventListener('input', () => get('checkoutEmail').setCustomValidity(''));
get('checkoutPhone').addEventListener('input', () => {
  get('checkoutPhone').setCustomValidity('');
  get('checkoutEmail').setCustomValidity('');
});

get('checkoutForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (checkoutButton.hidden || checkoutButton.disabled || !selectedProduct) return;
  const emailInput = get('checkoutEmail');
  const phoneInput = get('checkoutPhone');
  const email = emailInput.value.trim();
  const phone = phoneInput.value.trim().replace(/[ ()-]/g, '');
  if (!email && !phone) {
    emailInput.setCustomValidity('Ingresa tu correo o teléfono.');
    emailInput.reportValidity();
    return;
  }
  if (phone && !/^(?:\+56)?[2-9]\d{8}$/.test(phone)) {
    phoneInput.setCustomValidity('Ingresa un teléfono chileno de nueve dígitos, con o sin +56.');
    phoneInput.reportValidity();
    return;
  }
  const order = { product: selectedProduct, email, phone, design: get('design').value,
    recipient: get('recipient').value, sender: get('sender').value, message: get('dedication').value,
    ...(referral ? { referral } : {}),
    ...(checkoutOffer?.version ? { termsVersion:checkoutOffer.version, accepted:get('checkoutAccept').checked } : {}) };
  if (selectedProduct === 'triple') {
    order.source = promoSource;
    order.extras = [...get('extraCards').children].map(section =>
      Object.fromEntries([...section.querySelectorAll('[name]')].map(field => [field.name,field.value])));
  }
  checkoutButton.disabled = true;
  checkoutMessage.textContent = 'Estamos preparando tu pago.';
  try {
    const intent = JSON.stringify(order);
    if (attempt?.intent !== intent) {
      attempt = { intent, key:order.source ? await promoCheckoutKey(order.source.key) : randomKey() };
    }
    const response = await fetch('/api/checkout?action=create', {
      method:'POST', headers:{ 'Content-Type':'application/json', ...(access ? { 'X-RYG-Sandbox-Key':access } : {}) },
      body: JSON.stringify({ ...order, key: attempt.key }), cache: 'no-store'
    });
    if (!response.ok) {
      const failure = await response.json().catch(() => ({}));
      if (failure.error === 'offer_used') throw Error('La oferta 3×2 ya se usó con esta compra.');
      throw Error(response.status === 409 ? 'No se pudo reabrir este pedido. Revisa si hay un pago pendiente.' : 'No pudimos iniciar el pago. Intenta nuevamente.');
    }
    const result = await response.json();
    const receipt = JSON.stringify({ order:result.order, key:attempt.key });
    sessionStorage.setItem('ryg-receipt',receipt);
    if (checkoutOffer?.products) {
      try { localStorage.setItem(`ryg-receipt:${result.order}`,receipt); } catch { /* Keep the current tab's receipt. */ }
    }
    location.assign(result.url);
  } catch (error) {
    checkoutMessage.textContent = error.message || 'No pudimos iniciar el pago.';
    checkoutButton.disabled = false;
  }
});

if (document.visibilityState === 'visible') trackFirstVisit();
else document.addEventListener('visibilitychange',trackFirstVisit);
enableCheckout();
