'use strict';

const get = id => document.getElementById(id);
const refForm = get('refForm');
const refStatus = get('refStatus');
const endpoint = '/api/referidos?data=1';
const publicOrigin = 'https://raspayganachile.vercel.app';
const price = new Intl.NumberFormat('es-CL',{ style:'currency',currency:'CLP' });
const time = new Intl.DateTimeFormat('es-CL',{ dateStyle:'short',timeStyle:'short',timeZone:'America/Santiago' });
const states = { paid:'Pagado',created:'Iniciado',pending:'Pendiente',rejected:'Rechazado',refunded:'Reembolsado',review:'En revisión' };

function shareLink(code) {
  return publicOrigin + '/?ref=' + encodeURIComponent(code);
}

async function copyLink(url) {
  try {
    await navigator.clipboard.writeText(url);
    refStatus.textContent = 'Enlace copiado.';
  } catch {
    get('newUrl').value = url;
    get('newLink').hidden = false;
    get('newUrl').select();
    refStatus.textContent = 'Selecciona y copia el enlace.';
  }
}

function writeRow(table,values) {
  const row = table.insertRow();
  for (const value of values) row.insertCell().textContent = value;
  return row;
}

function emptyRow(table,text,columns) {
  const cell = table.insertRow().insertCell();
  cell.colSpan = columns;
  cell.textContent = text;
}

async function refreshReferrals() {
  const response = await fetch(endpoint,{ cache:'no-store' });
  if (!response.ok) throw Error('No pudimos cargar los referidos.');
  const { links,orders } = await response.json();
  const list = get('refRows');
  const activity = get('refOrders');
  list.replaceChildren();
  activity.replaceChildren();
  for (const link of links) {
    const row = writeRow(list,[link.name,link.orders,link.paid,price.format(link.sales),price.format(link.commission),link.excluded]);
    const action = document.createElement('button');
    action.type = 'button';
    action.textContent = 'Copiar enlace';
    action.className = 'button button-outline button-small';
    action.disabled = !link.enabled;
    action.setAttribute('aria-label','Copiar enlace de ' + link.name);
    action.addEventListener('click',() => copyLink(shareLink(link.code)));
    row.insertCell().append(action);
  }
  for (const order of orders) {
    writeRow(activity,[time.format(new Date(order.created_at)),order.name,order.order_id.slice(0,8),
      states[order.state] || order.state,price.format(order.total_clp),price.format(order.commission)]);
  }
  if (!links.length) emptyRow(list,'Todavía no hay enlaces de referido.',7);
  if (!orders.length) emptyRow(activity,'Todavía no hay pedidos asociados.',6);
}

refForm.addEventListener('submit',async event => {
  event.preventDefault();
  const button = refForm.querySelector('button');
  button.disabled = true;
  try {
    const response = await fetch(endpoint,{
      method:'POST',headers:{ 'Content-Type':'application/json','X-RYG-Intent':'create-referrer' },
      body:JSON.stringify({ name:get('refName').value })
    });
    if (!response.ok) throw Error('No pudimos crear el enlace.');
    const link = await response.json();
    get('newUrl').value = shareLink(link.code);
    get('newLink').hidden = false;
    refForm.reset();
    refStatus.textContent = 'Enlace listo para ' + link.name + '.';
    await refreshReferrals();
  } catch (error) { refStatus.textContent = error.message; }
  finally { button.disabled = false; }
});

get('copyNew').addEventListener('click',() => copyLink(get('newUrl').value));
refreshReferrals().then(() => {
  if (refStatus.textContent === 'Cargando referidos…') refStatus.textContent = '';
}).catch(error => { refStatus.textContent = error.message; });
