import { character, checkout, connectScratch, giftToken, paintCard } from './entrega.js?v=907';
import { mountSack } from './sacos-juego.js?v=907';

const get = id => document.getElementById(id);
const form = get('giftContact');
const emailInput = get('giftEmail');
const phoneInput = get('giftPhone');

emailInput.addEventListener('input',() => emailInput.setCustomValidity(''));
phoneInput.addEventListener('input',() => emailInput.setCustomValidity(''));

async function loadGift() {
  let token = giftToken(location.hash);
  try {
    if (token) {
      sessionStorage.setItem('ryg-open-gift',token);
      history.replaceState(history.state,'',location.pathname);
    } else if (!location.hash) token = sessionStorage.getItem('ryg-open-gift');
  } catch { /* The link still works with browser storage disabled. */ }
  const status = get('giftStatus');
  if (!token) {
    status.textContent = 'Abre el enlace que te enviaron para ver tu tarjeta.';
    return;
  }
  try {
    const gift = await checkout('gift',{ token });
    const card = get('giftCard');
    paintCard(card,gift);
    get('coverCharacter').className = 'character-art ' + character(gift.design);
    get('giftCover').hidden = false;
    if (gift.saco) {
      get('giftCover').classList.add('sack-cover');
      get('coverCharacter').className = 'character-art sack-cover-art';
      get('openGift').firstChild.textContent = 'Abrir mi regalo ';
      const next = get('createGift');
      next.querySelector('p').textContent = 'Abre un saco y envía el segundo por WhatsApp. Los dos por $1.000.';
      next.querySelector('a').href = '/sacos.html';
      next.querySelector('a').firstChild.textContent = 'Conoce a los Viejitos ';
    }
    status.textContent = gift.saco ? '¡Un Viejito Pascuero trae tu dedicatoria, tu postal y un raspe!' : gift.duo ? 'Tu tarjeta trae un raspe para participar por $500.000 el 31 de diciembre.' : 'Alguien especial pensó en ti.';
    get('openGift').addEventListener('click',() => {
      get('giftCover').hidden = true;
      get('giftContent').hidden = false;
      card.querySelector('[data-card-title]').focus();
    },{ once:true });
    if (gift.duo) {
      const panel = get('giftScratchPanel');
      panel.hidden = false;
      if (gift.claimed) get('giftContactHelp').textContent = 'Para volver a ver tu raspe, usa el correo o teléfono que registraste.';
      connectScratch(panel,async () => {
        const email = emailInput.value.trim();
        const phone = phoneInput.value.trim().replace(/[ ()-]/g,'');
        if (!email && !phone) throw Error('Ingresa tu correo o teléfono para revelar el raspe.');
        if (phone && !/^(?:\+56)?[2-9]\d{8}$/.test(phone)) throw Error('Ingresa un teléfono chileno válido.');
        const result = await checkout('scratch-gift',{ token,email,phone });
        if (result.entry && result.state !== 'claimed') form.hidden = result.state !== 'waiting';
        return result;
      },null,form,gift.saco ? mountSack(panel) : null);
    }
  } catch (error) {
    status.textContent = error.status === 404 ? 'Este regalo ya no está disponible.' : 'No pudimos cargar tu tarjeta. Intenta abrir el enlace otra vez.';
  }
}

void loadGift();
