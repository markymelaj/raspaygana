'use strict';

const get = id => document.getElementById(id);
const token = /^#regalo=([a-f0-9]{64})$/.exec(location.hash)?.[1];
const titles = { navidad:'¡Feliz Navidad!', nuevo:'¡Feliz 2027!', secreto:'Alguien pensó en ti' };
const form = get('giftScratchForm');
const resultLine = get('giftResult');

async function giftRequest(action,body) {
  const response = await fetch(`/api/checkout?action=${action}`,{
    method:'POST',headers:{ 'Content-Type':'application/json' },body:JSON.stringify(body),cache:'no-store'
  });
  if (!response.ok) throw Error('El regalo no está disponible.');
  return response.json();
}

async function loadGift() {
  let giftToken = token;
  try {
    if (giftToken) {
      sessionStorage.setItem('ryg-open-gift',giftToken);
      history.replaceState(history.state,'',location.pathname);
    } else giftToken = sessionStorage.getItem('ryg-open-gift');
  } catch { /* A recipient can still use the original link. */ }
  if (!giftToken) {
    get('giftStatus').textContent = 'Abre el enlace que te enviaron para ver tu tarjeta.';
    return;
  }
  try {
    const gift = await giftRequest('gift',{ token:giftToken });
    get('giftCard').dataset.design = gift.design;
    get('giftGreeting').textContent = titles[gift.design] || 'Un regalo para ti';
    get('giftRecipient').textContent = gift.recipient ? `Para ${gift.recipient}` : '';
    get('giftMessage').textContent = gift.message || '';
    get('giftSender').textContent = gift.sender ? `De ${gift.sender}` : '';
    get('giftCard').hidden = false;
    get('giftStatus').textContent = gift.duo ? 'Tu tarjeta incluye un raspe personal.' : '';
    if (gift.duo) {
      form.hidden = false;
      if (gift.claimed) get('giftContactHelp').textContent = 'Ingresa los mismos datos de contacto que usaste al registrar este raspe.';
      form.addEventListener('submit',event => openScratch(event,giftToken));
    }
  } catch (error) { get('giftStatus').textContent = error.message; }
}

async function openScratch(event,giftToken) {
  event.preventDefault();
  const button = get('giftScratchButton');
  const email = get('giftEmail').value.trim();
  const phone = get('giftPhone').value.trim().replace(/[ ()-]/g,'');
  if (!email && !phone) return void (resultLine.textContent = 'Ingresa un correo o un teléfono.');
  if (phone && !/^(?:\+56)?[2-9]\d{8}$/.test(phone)) return void (resultLine.textContent = 'Ingresa un teléfono chileno válido.');
  button.disabled = true;
  try {
    const result = await giftRequest('scratch-gift',{ token:giftToken,email,phone });
    const amount = Intl.NumberFormat('es-CL',{style:'currency',currency:'CLP'}).format(result.amount || 0);
    const messages = {
      claimed:'Este raspe ya se registró con otros datos de contacto.',
      waiting:'Tu participación ya está registrada. Puedes volver cuando se habilite un premio instantáneo.',
      registered:'Tu participación está registrada para el sorteo.', closed:'El período para raspar terminó.',
      revealed:result.amount ? `¡Ganaste una gift card de ${amount}! Te contactaremos para entregarla.` :
        'Este raspe quedó registrado para el sorteo de fin de año.'
    };
    resultLine.textContent = `${messages[result.state] || 'No se pudo abrir el raspe.'}${result.entry ? ` Código ${result.entry}.` : ''}`;
  } catch (error) { resultLine.textContent = error.message; }
  finally { button.disabled = false; }
}

loadGift();
