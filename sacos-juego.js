const characters = [
  { name:'El de la Playa',title:'Un abrazo con olor a mar',note:'Que tu diciembre tenga sol, risas y una buena siesta.',color:'#184d56' },
  { name:'El de la Cordillera',title:'Un abrazo de cordillera',note:'Que esta Navidad te encuentre cerca de quienes más quieres.',color:'#5d2443' },
  { name:'El del Sur',title:'Un abrazo desde el sur',note:'Que nunca te falten buenas historias ni gente con quien compartirlas.',color:'#324640' }
];

export function chooseCharacter(group) {
  const buttons = Array.from(group.querySelectorAll('[data-character]'));
  let chosen = 1;
  group.addEventListener('click',event => {
    const button = event.target.closest('[data-character]');
    if (!buttons.includes(button) || button.disabled) return;
    chosen = Number(button.dataset.character);
    for (const option of buttons) option.setAttribute('aria-pressed',String(option === button));
  });
  return {
    value:() => chosen,
    busy(active) {
      group.setAttribute('aria-busy',String(active));
      for (const button of buttons) button.disabled = active;
    }
  };
}

export function showPostcard(index,portrait,title,greeting) {
  const card = characters[index];
  portrait.dataset.look = index;
  portrait.setAttribute('aria-label',card.name);
  title.textContent = card.title;
  greeting.textContent = card.note;
}

function wrapText(context,text,width) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? line + ' ' + word : word;
    if (line && context.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

export async function savePostcard(index,status) {
  try {
    const character = characters[index];
    const picture = new Image();
    picture.src = '/sacos-personajes.jpg';
    await picture.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 1000;
    canvas.height = 1150;
    const context = canvas.getContext('2d');
    context.fillStyle = character.color;
    context.fillRect(0,0,1000,1150);
    const segment = picture.naturalWidth/3;
    const scale = Math.max(1000/segment,825/picture.naturalHeight);
    context.save();
    context.beginPath();
    context.rect(0,0,1000,825);
    context.clip();
    context.drawImage(picture,index*segment,0,segment,picture.naturalHeight,
      (1000-segment*scale)/2,0,segment*scale,picture.naturalHeight*scale);
    context.restore();
    const fade = context.createLinearGradient(0,650,0,825);
    fade.addColorStop(0,character.color + '00');
    fade.addColorStop(1,character.color);
    context.fillStyle = fade;
    context.fillRect(0,650,1000,175);
    context.strokeStyle = '#f1c488';
    context.lineWidth = 3;
    context.strokeRect(22,22,956,1106);
    context.fillStyle = '#ffdf9b';
    context.font = '700 20px Arial';
    context.fillText('RASPA Y GANA · NAVIDAD',62,828);
    context.fillStyle = '#fff5e3';
    context.font = 'italic 59px Georgia';
    wrapText(context,character.title,868).forEach((line,index) => context.fillText(line,62,905+index*64,868));
    context.font = '24px Arial';
    wrapText(context,character.note,868).forEach((line,index) => context.fillText(line,62,1018+index*34,868));
    const link = document.createElement('a');
    link.href = canvas.toDataURL('image/png');
    link.download = 'Mi postal de Raspa y Gana.png';
    link.click();
    status.textContent = 'Tu postal está lista para guardar.';
  } catch {
    status.textContent = 'No se pudo guardar la postal en este navegador.';
  }
}

export function mountSack(panel) {
  panel.classList.add('sack-panel');
  const heading = panel.querySelector('h2');
  heading.textContent = 'Elige a tu Viejito Pascuero';
  const choices = document.createElement('div');
  choices.className = 'sack-choices';
  choices.setAttribute('role','group');
  choices.setAttribute('aria-label',heading.textContent);
  for (const [index,character] of characters.entries()) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.character = index;
    button.setAttribute('aria-pressed',String(index === 1));
    const portrait = document.createElement('span');
    portrait.className = 'sack-portrait';
    portrait.dataset.look = index;
    portrait.setAttribute('aria-hidden','true');
    button.append(portrait,character.name);
    choices.append(button);
  }
  heading.after(choices);
  const selection = chooseCharacter(choices);
  const postal = document.createElement('div');
  postal.className = 'sack-postal';
  postal.hidden = true;
  postal.innerHTML = '<div class="sack-portrait" role="img"></div><div><h3>Tu postal navideña</h3><strong></strong><p></p><button type="button" class="button button-outline">Guardar postal</button><p role="status"></p></div>';
  panel.append(postal);
  let openedCharacter = 1;
  postal.querySelector('button').addEventListener('click',() => void savePostcard(openedCharacter,postal.querySelector('[role=status]')));
  panel.querySelector('.scratch-reveal').textContent = 'Abrir mi saco ✦';
  return {
    busy(active) { if (!choices.hidden) selection.busy(active); },
    show(result) {
      if (!result.entry || !['waiting','revealed','registered','closed'].includes(result.state)) return;
      const key = 'ryg-sack:' + result.entry;
      openedCharacter = selection.value();
      try {
        const stored = localStorage.getItem(key);
        if (/^[0-2]$/.test(stored || '')) openedCharacter = Number(stored);
        else localStorage.setItem(key,String(openedCharacter));
      } catch { /* The postal is still available on this page. */ }
      heading.textContent = 'Tu saco está abierto';
      choices.hidden = true;
      showPostcard(openedCharacter,postal.firstElementChild,postal.querySelector('strong'),postal.querySelector('p'));
      postal.hidden = false;
    }
  };
}
