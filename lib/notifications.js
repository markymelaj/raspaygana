'use strict';

const { connect } = require('./neon-db');
const { waitUntil } = require('@vercel/functions');

const checkoutOrigin = 'https://raspayganachile.vercel.app';
const operatorEmail = 'sistemas@luminartchile.com';
const money = new Intl.NumberFormat('es-CL', { style:'currency',currency:'CLP' });
const day = new Intl.DateTimeFormat('es-CL', { day:'numeric',month:'long',timeZone:'America/Santiago' });
const products = { single:'Tarjeta individual',duo:'Pack Dúo',premium:'Tarjeta Premium',triple:'Pack 3×2',saco:'Sacos de los Viejitos Pascueros' };
const awards = { instant:'Raspe instantáneo',complementary:'Sorteo complementario',year_end:'Sorteo de fin de año' };
const emailAddress = /^[^\s@<>]+@[^\s@<>.]+(?:\.[^\s@<>.]+)+$/;
const htmlEscape = value => String(value).replace(/[&<>"']/g,char => ({
  '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'
})[char]);

function mailSettings(env = process.env) {
  const apiKey = env.RESEND_API_KEY;
  const from = env.RYG_MAIL_FROM?.trim();
  const alertTo = env.RYG_ALERT_TO?.trim() || operatorEmail;
  const fromAddress = from?.match(/^[^<>\r\n]+<([^<>]+)>$/)?.[1] || from;
  if (!apiKey || !fromAddress || !emailAddress.test(fromAddress) ||
      /@resend\.dev$/i.test(fromAddress) || !emailAddress.test(alertTo)) return null;
  return { apiKey,from,alertTo };
}

function writeMessage(subject, lines, action, link) {
  const text = [subject,...lines,action + ': ' + link,'Raspa y Gana · Nacar Produce'].join('\n\n');
  const paragraphs = lines.map(line => '<p style="margin:0 0 14px">' + htmlEscape(line) + '</p>').join('');
  const html = '<div style="max-width:570px;margin:0 auto;color:#351421;background:#fff7eb;padding:24px;font:16px/1.55 Arial,sans-serif;border-radius:12px">' +
    '<div style="font-weight:700;color:#811c40">RASPA Y GANA</div><h1 style="font-size:26px;line-height:1.15">' + htmlEscape(subject) +
    '</h1>' + paragraphs + '<p style="margin:22px 0"><a style="display:inline-block;background:#621b36;color:#fff;padding:11px 17px;border-radius:18px;text-decoration:none;font-weight:bold" href="' +
    htmlEscape(link) + '">' + htmlEscape(action) + '</a></p><small>Raspa y Gana · Nacar Produce</small></div>';
  return { subject,text,html };
}

function formatReceipt(job) {
  const codes = Array.isArray(job.entries) ? job.entries : [];
  const drawDate = job.drawAt ? day.format(new Date(job.drawAt)) : '31 de diciembre';
  const lines = [
    (products[job.product] || 'Tarjeta Raspa y Gana') + ' · Total pagado: ' + money.format(job.total),
    'Pedido ' + job.order + '. Pago confirmado por Mercado Pago.'
  ];
  if (codes.length) {
    lines.push(codes.length === 1
      ? 'Tu raspe ya participa por la gift card de $500.000 del ' + drawDate + '.'
      : 'Tus ' + codes.length + ' raspes ya participan por la gift card de $500.000 del ' + drawDate + '.');
    lines.push('Código' + (codes.length === 1 ? '' : 's') + ' para ver los resultados: ' + codes.join(', ') + '.');
  }
  if (job.product === 'saco') lines.push('Quien recibe tu regalo registra su propio saco al abrirlo.');
  if (job.product === 'duo') lines.push('La persona que recibe la tarjeta Dúo registra su raspe por separado al abrirla.');
  lines.push('Guarda este correo. El botón contiene un acceso privado a tu compra.');
  return writeMessage('Pago confirmado. Tu compra está lista',lines,'Abrir mi compra y mis raspes',
    checkoutOrigin + '/confirmacion.html?pedido=' + encodeURIComponent(job.order) + '#acceso=' + encodeURIComponent(job.token));
}

function formatAward(job) {
  return writeMessage('Premio adjudicado · ' + money.format(job.amount),[
    (awards[job.mode] || 'Premio de campaña') + ' · Código ' + job.code + '.',
    'Abre el panel privado para revisar la participación, consultar el contacto de la persona ganadora y coordinar la entrega.'
  ],'Abrir panel de premios',checkoutOrigin + '/api/operacion');
}

async function sendNotification(job,settings,request = fetch) {
  const receipt = job.kind === 'receipt';
  const to = receipt ? job.email : settings.alertTo;
  if (!emailAddress.test(to || '')) return { error:'invalid_address' };
  if (receipt && !/^[0-9a-f]{64}$/.test(job.token || '')) return { error:'invalid_payload' };
  const message = receipt ? formatReceipt(job) : formatAward(job);
  try {
    const response = await request('https://api.resend.com/emails',{
      method:'POST',
      headers:{ Authorization:'Bearer ' + settings.apiKey,'Content-Type':'application/json',
        'Idempotency-Key':'raspaygana-notification/' + job.id },
      body:JSON.stringify({ from:settings.from,to:[to],reply_to:settings.alertTo,...message }),
      signal:AbortSignal.timeout(4500)
    });
    const result = await response.json().catch(() => ({}));
    if (response.ok && typeof result.id === 'string' && result.id.length<100) return { id:result.id };
    if (response.status === 422 && result.name === 'invalid_recipient') return { error:'invalid_address' };
    if (response.status === 400 || (response.status === 409 && result.name === 'invalid_idempotent_request')) {
      return { error:'provider_rejected' };
    }
    return { error:'provider_unavailable' };
  } catch { return { error:'provider_unavailable' }; }
}

async function flushNotifications({ order = null,kind = null,limit = 1,env = process.env } = {}) {
  const settings = mailSettings(env);
  if (env.VERCEL_ENV !== 'production' || !settings || !env.RYG_CHECKOUT_DATABASE_URL) return { configured:false };
  try {
    const sql = connect(env.RYG_CHECKOUT_DATABASE_URL,'ryg_checkout_runtime');
    const rows = await sql`SELECT item FROM ryg.claim_notifications(${order}::uuid,${kind},${limit}) AS item`;
    let accepted = 0;
    for (const { item } of rows) {
      const result = await sendNotification(item,settings);
      const [status] = await sql`SELECT ryg.finish_notification(${item.id},${item.lease},${result.id || null},${result.error || null}) AS saved`;
      if (result.id && status.saved) accepted++;
    }
    return { configured:true,claimed:rows.length,accepted };
  } catch {
    console.warn('ryg_notification_processing_failed');
    return { configured:true,retry:true };
  }
}

function queueNotifications(options) {
  if (process.env.VERCEL_ENV === 'production' && mailSettings()) {
    waitUntil(flushNotifications(options));
  }
}

module.exports = { mailSettings,formatReceipt,formatAward,sendNotification,flushNotifications,queueNotifications };
