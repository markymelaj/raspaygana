import { chooseCharacter, savePostcard, showPostcard } from './sacos-juego.js?v=907';

const get = id => document.getElementById(id);
const choice = chooseCharacter(document.querySelector('.characters'));
const button = get('openSack');
const prize = get('prizeView');
let openedCharacter = 1;

button.addEventListener('click',() => {
  choice.busy(true);
  button.disabled = true;
  prize.hidden = true;
  get('gameStatus').textContent = 'Abriendo tu saco.';
  window.setTimeout(() => {
    openedCharacter = choice.value();
    showPostcard(openedCharacter,get('resultImage'),get('cardMessage'),get('cardGreeting'));
    get('prizeDescription').textContent = 'Guarda tu postal. Si quieres sorprender a alguien, envíale su propio saco por WhatsApp.';
    get('saveStatus').textContent = '';
    prize.hidden = false;
    choice.busy(false);
    button.disabled = false;
    get('gameStatus').textContent = 'Tu postal está lista.';
    get('prizeTitle').focus({ preventScroll:true });
    prize.scrollIntoView({ block:'nearest' });
  },matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 660);
});
get('saveCard').addEventListener('click',() => void savePostcard(openedCharacter,get('saveStatus')));

const referral = new URLSearchParams(location.search).get('ref');
if (/^[a-z0-9][a-z0-9-]{0,35}-[0-9a-f]{12}$/.test(referral || '')) {
  for (const link of document.querySelectorAll('[data-checkout]')) {
    const target = new URL(link.href);
    target.searchParams.set('ref',referral);
    link.href = target.href;
  }
}
fetch('/api/checkout?action=config',{ cache:'no-store' })
  .then(response => response.ok ? response.json() : null)
  .then(offer => {
    const instant = get('sackInstant');
    if (offer?.instant?.state === 'available' && Number.isSafeInteger(offer.instant.amount)) {
      instant.textContent = 'En juego: ' + new Intl.NumberFormat('es-CL',{ style:'currency',currency:'CLP' }).format(offer.instant.amount) + '.';
    } else if (offer?.instant?.state === 'pending') instant.textContent = 'Por ahora no hay premios instantáneos activos.';
    if (offer?.available && offer.products?.saco === 1000) return;
    for (const link of document.querySelectorAll('[data-checkout]')) {
      link.removeAttribute('href');
      link.setAttribute('aria-disabled','true');
      link.textContent = 'Compra temporalmente no disponible';
    }
  })
  .catch(() => {});
