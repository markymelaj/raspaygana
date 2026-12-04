const messages = {
  navidad: '¡Feliz Navidad!',
  nuevo: '¡Feliz 2027!',
  secreto: 'Alguien pensó en ti',
  duende: 'Un detalle para ti'
};
const designs = { navidad:'rudi', nuevo:'pipo', secreto:'copito', duende:'niko' };
const currency = new Intl.NumberFormat('es-CL',{ style:'currency',currency:'CLP' });
export const clp = amount => currency.format(amount);
export const character = design => designs[design] || 'rudi';

export async function checkout(action, body) {
  const response = await fetch('/api/checkout?action=' + action, {
    method: 'POST',
    headers: { 'Content-Type':'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store'
  });
  if (!response.ok) {
    const error = new Error('No pudimos completar esta acción. Intenta de nuevo.');
    error.status = response.status;
    throw error;
  }
  return response.json();
}

export function paintCard(panel, card) {
  panel.dataset.design = card.design;
  panel.querySelector('[data-card-title]').textContent = messages[card.design] || 'Un regalo para ti';
  panel.querySelector('[data-card-recipient]').textContent = card.recipient ? 'Para ' + card.recipient : '';
  panel.querySelector('[data-card-message]').textContent = card.message || 'Un detalle para alguien especial.';
  panel.querySelector('[data-card-sender]').textContent = card.sender ? 'De ' + card.sender : '';
}

export function compactGiftLink(token) {
  if (!/^[a-f0-9]{64}$/.test(token)) throw Error('No pudimos preparar tu regalo.');
  const bytes = token.match(/../g).map(byte => Number.parseInt(byte,16));
  const compact = btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'');
  return location.origin + '/r#' + compact;
}

export function giftToken(hash) {
  const legacy = /^#regalo=([a-f0-9]{64})$/.exec(hash);
  if (legacy) return legacy[1];
  if (!/^#[a-zA-Z0-9_-]{43}$/.test(hash)) return null;
  try {
    return Array.from(atob(hash.slice(1).replaceAll('-','+').replaceAll('_','/') + '='),
      byte => byte.charCodeAt(0).toString(16).padStart(2,'0')).join('');
  } catch { return null; }
}

function scratchMessage(result) {
  if (result.state === 'revealed' && result.amount) return '¡Ganaste una gift card de ' + clp(result.amount) + '! Usaremos el contacto que registraste para coordinar la entrega.';
  if (result.state === 'revealed') return 'Esta vez no salió un premio instantáneo. Ya participas por la gift card de $500.000 del 31 de diciembre.';
  if (result.state === 'waiting') return '¡Ya participas por $500.000! Tu raspe sigue disponible. Vuelve cuando se active el próximo premio instantáneo.';
  if (result.state === 'registered') return 'Tu participación por $500.000 está lista. Los premios instantáneos ya fueron entregados.';
  if (result.state === 'claimed') return 'Este raspe se registró con otro contacto. Usa el mismo correo o teléfono con que lo abriste.';
  return result.entry ? 'El período para raspar terminó. Puedes consultar los resultados del sorteo.' : 'El período de participación terminó.';
}

export function connectScratch(panel, request, initial, form, sack) {
  const canvas = panel.querySelector('canvas');
  const surface = canvas.parentElement;
  const action = panel.querySelector('.scratch-reveal');
  const resultLine = panel.querySelector('.scratch-result');
  const context = sack ? null : canvas.getContext('2d');
  if (sack) surface.hidden = true;
  let last;
  let distance = 0;
  let busy = false;
  let done = false;

  function paintCover() {
    if (!context || surface.hidden || !canvas.clientWidth) return;
    canvas.width = canvas.clientWidth * Math.min(devicePixelRatio, 2);
    canvas.height = canvas.clientHeight * Math.min(devicePixelRatio, 2);
    context.globalCompositeOperation = 'source-over';
    const foil = context.createLinearGradient(0,0,canvas.width,canvas.height);
    foil.addColorStop(0,'#8e521e');
    foil.addColorStop(.28,'#efba59');
    foil.addColorStop(.52,'#ffedab');
    foil.addColorStop(.81,'#cf8d39');
    foil.addColorStop(1,'#a96325');
    context.fillStyle = foil;
    context.fillRect(0,0,canvas.width,canvas.height);
    context.fillStyle = '#50252a';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.font = Math.round(canvas.height * .25) + 'px Georgia';
    context.fillText('✦ Raspa aquí',canvas.width/2,canvas.height/2);
    context.globalCompositeOperation = 'destination-out';
  }

  function show(result) {
    const retry = result.state === 'waiting';
    done = !retry && result.state !== 'claimed';
    surface.hidden = Boolean(sack) || result.state !== 'claimed';
    action.hidden = done;
    if (retry) action.textContent = 'Comprobar si ya puedo raspar';
    resultLine.textContent = scratchMessage(result);
    sack?.show(result);
  }

  async function reveal() {
    if (busy || done || (form && !form.reportValidity())) return;
    busy = true;
    action.disabled = true;
    const label = action.textContent;
    action.textContent = sack && label.startsWith('Abrir') ? 'Abriendo tu saco…' : 'Comprobando tu raspe…';
    sack?.busy(true);
    try {
      const result = await request();
      action.textContent = label;
      show(result);
    } catch (error) {
      resultLine.textContent = error.message;
      action.textContent = label;
      paintCover();
    } finally {
      action.disabled = false;
      sack?.busy(false);
      busy = false;
      distance = 0;
      last = null;
    }
  }

  const press = form || action;
  press.addEventListener(form ? 'submit' : 'click', event => {
    event.preventDefault();
    void reveal();
  });
  if (context) {
    new ResizeObserver(paintCover).observe(canvas);
    canvas.addEventListener('pointerdown', event => {
      if (busy || done) return;
      canvas.setPointerCapture(event.pointerId);
      last = { x:event.offsetX, y:event.offsetY, id:event.pointerId };
    });
    canvas.addEventListener('pointermove', event => {
      if (!last || event.pointerId !== last.id || busy || done) return;
      const scale = canvas.width / canvas.clientWidth;
      context.lineWidth = 27 * scale;
      context.lineCap = 'round';
      context.beginPath();
      context.moveTo(last.x*scale,last.y*scale);
      context.lineTo(event.offsetX*scale,event.offsetY*scale);
      context.stroke();
      distance += Math.hypot(event.offsetX-last.x,event.offsetY-last.y);
      last = { x:event.offsetX, y:event.offsetY, id:event.pointerId };
      if (distance >= Math.max(55,canvas.clientWidth * .36)) void reveal();
    });
    for (const type of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(type, () => { last = null; });
  }
  if (initial?.revealed) show({ state:'revealed',amount:initial.amount,entry:initial.entry });
}
