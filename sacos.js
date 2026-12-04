import { chooseCharacter, savePostcard, showPostcard } from './sacos-juego.js?v=907';

const get = id => document.getElementById(id);
const choice = chooseCharacter(document.querySelector('.sack-characters'));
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
