'use strict';

const products = {
  single: ['Tarjeta individual', '$990', 'Una tarjeta digital y tu raspe personal.', 'TU RASPE PERSONAL + TARJETA'],
  duo: ['Pack Dúo', '$1.490', 'Tu raspe personal y una tarjeta con un segundo raspe.', 'UNA TARJETA · TU RASPE Y EL DE QUIEN LA RECIBE'],
  premium: ['Premium', '$1.990', 'Una tarjeta digital, tu raspe y una colección de personajes.', 'TU RASPE + TARJETA PREMIUM']
};
const titles = { navidad: '¡Feliz Navidad!', nuevo: '¡Feliz 2027!', secreto: 'Alguien pensó en ti' };
const get = id => document.getElementById(id);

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
    for (const [index, id] of ['previewName', 'previewPrice', 'previewDesc', 'previewPack'].entries()) {
      get(id).textContent = product[index];
    }
    get('sampleReveal').textContent = 'Abrir raspe de muestra';
    get('sampleReveal').setAttribute('aria-expanded', 'false');
    get('sampleMessage').hidden = true;
    updateCard();
    get('preview').showModal();
  });
}

for (const id of ['design', 'recipient', 'dedication', 'sender']) get(id).addEventListener('input', updateCard);

get('sampleReveal').addEventListener('click', event => {
  if (!get('sampleMessage').hidden) return;
  event.currentTarget.setAttribute('aria-expanded', 'true');
  event.currentTarget.textContent = 'Raspe abierto';
  get('sampleMessage').hidden = false;
});
