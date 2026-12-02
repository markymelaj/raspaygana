'use strict';

const products = {
  single: ['Tarjeta individual', '$990', 'Una tarjeta digital y tu raspe personal.', 'TU RASPE PERSONAL + TARJETA'],
  duo: ['Pack Dúo', '$1.490', 'Tu raspe personal y una tarjeta con un segundo raspe.', 'UNA TARJETA · TU RASPE Y EL DE QUIEN LA RECIBE'],
  premium: ['Premium', '$1.990', 'Una tarjeta digital, tu raspe y una colección de personajes.', 'TU RASPE + TARJETA PREMIUM']
};
const titles = { navidad: '¡Feliz Navidad!', nuevo: '¡Feliz 2027!', secreto: 'Alguien pensó en ti' };
const get = id => document.getElementById(id);
const checkoutButton = get('checkoutButton');
const checkoutMessage = get('checkoutMessage');
let selectedProduct;
let access;
let attempt;
let checkoutOffer;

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
    updateCheckout();
  } catch { checkoutButton.hidden = true; }
}

function updateCheckout() {
  const price = checkoutOffer?.products?.[selectedProduct];
  const visible = checkoutOffer?.available && (checkoutOffer.products ? Number.isSafeInteger(price) :
    !checkoutOffer.product || checkoutOffer.product === selectedProduct);
  checkoutButton.hidden = !visible;
  const hasTerms = visible && /^\/bases\/[a-z0-9-]+\.html$/.test(checkoutOffer.terms || '');
  get('checkoutTerms').hidden = !hasTerms;
  get('checkoutAccept').required = !!hasTerms;
  get('checkoutEmail').required = !!hasTerms && !checkoutOffer.products;
  get('contactHelp').textContent = get('checkoutEmail').required ? 'Usa tu correo verificado para registrar la compra y la participación.' :
    'Ingresa al menos un correo o teléfono para recibir avisos sobre tu compra y premios.';
  if (hasTerms) get('checkoutTermsLink').href = checkoutOffer.terms;
  if (Number.isSafeInteger(price)) get('previewPrice').textContent = Intl.NumberFormat('es-CL', { style:'currency', currency:'CLP' }).format(price);
}

function updateCard() {
  const design = get('design').value;
  get('cardPreview').dataset.design = design;
  get('previewTitle').textContent = titles[design];
  get('previewTo').textContent = get('recipient').value ? 'Para ' + get('recipient').value : '';
  get('previewMsg').textContent = get('dedication').value || 'Un detalle para alguien especial.';
  get('previewFrom').textContent = get('sender').value ? 'De ' + get('sender').value : '';
}

for (const button of document.querySelectorAll('[data-product]')) {
  button.addEventListener('click', () => {
    const product = products[button.dataset.product];
    if (!product) return;
    selectedProduct = button.dataset.product;
    checkoutMessage.textContent = '';
    for (const [index, id] of ['previewName', 'previewPrice', 'previewDesc', 'previewPack'].entries()) {
      get(id).textContent = product[index];
    }
    updateCheckout();
    updateCard();
    get('preview').showModal();
  });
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
    ...(checkoutOffer?.version ? { termsVersion:checkoutOffer.version, accepted:get('checkoutAccept').checked } : {}) };
  const intent = JSON.stringify(order);
  if (attempt?.intent !== intent) attempt = { intent, key: randomKey() };
  checkoutButton.disabled = true;
  checkoutMessage.textContent = 'Estamos preparando tu pago.';
  try {
    const response = await fetch('/api/checkout?action=create', {
      method:'POST', headers:{ 'Content-Type':'application/json', ...(access ? { 'X-RYG-Sandbox-Key':access } : {}) },
      body: JSON.stringify({ ...order, key: attempt.key }), cache: 'no-store'
    });
    if (!response.ok) throw Error(response.status === 409 ? 'No se pudo reabrir este pedido. Revisa si hay un pago pendiente.' : 'No pudimos iniciar el pago. Intenta nuevamente.');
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

enableCheckout();
