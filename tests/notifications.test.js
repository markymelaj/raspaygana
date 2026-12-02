'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { formatReceipt,formatAward,mailSettings,sendNotification } = require('../lib/notifications');

const settings = { apiKey:'example',from:'Raspa y Gana <regalos@example.invalid>',alertTo:'operaciones@example.invalid' };
const receipt = {
  id:'3a95936e-9fd4-41ba-b66c-7ca4350d5de2',kind:'receipt',order:'3d995b7a-1dd2-4500-affa-6987e5813a61',
  email:'cliente@example.invalid',token:'d'.repeat(64),total:1490,product:'duo',
  drawAt:'2027-01-01T02:00:00.000Z',entries:['12345678-abcd']
};

test('the receipt confirms the Chilean draw date and opens the paid order privately', () => {
  const message = formatReceipt(receipt);
  assert.match(message.text,/\$1\.490/);
  assert.match(message.text,/\$500\.000 del 31 de diciembre/);
  assert.match(message.text,/12345678-abcd/);
  assert.ok(message.text.includes('?pedido=' + receipt.order + '#acceso=' + receipt.token));
  assert.match(message.text,/registra su raspe por separado/);
  assert.doesNotMatch(formatReceipt({ ...receipt,entries:[] }).text,/ya participa por/);
});

test('award alerts direct the organizer to private contacts', () => {
  const message = formatAward({ amount:500000,mode:'year_end',code:'12345678-abcd',email:receipt.email });
  assert.match(message.text,/\/api\/operacion/);
  assert.match(message.text,/Sorteo de fin de año/);
  assert.ok(!message.text.includes(receipt.email));
});

test('mail requires production credentials and a verified-domain sender configuration', () => {
  assert.equal(mailSettings({}),null);
  assert.equal(mailSettings({ RESEND_API_KEY:'example',RYG_MAIL_FROM:'onboarding@resend.dev' }),null);
  assert.deepEqual(mailSettings({
    RESEND_API_KEY:settings.apiKey, RYG_MAIL_FROM:settings.from, RYG_ALERT_TO:settings.alertTo
  }),settings);
});

test('provider requests retry with the same key and route operational alerts only to the organizer', async () => {
  const sent = [];
  const mock = async (url,options) => {
    sent.push({ url,key:options.headers['Idempotency-Key'],payload:JSON.parse(options.body) });
    return new Response(JSON.stringify({ id:'example-provider-id' }),{ status:200 });
  };
  assert.deepEqual(await sendNotification(receipt,settings,mock),{ id:'example-provider-id' });
  await sendNotification(receipt,settings,mock);
  await sendNotification({ ...receipt,id:'award-job',kind:'award',amount:2000,mode:'instant',code:'12345678-abcd' },settings,mock);
  assert.deepEqual(sent[0],sent[1]);
  assert.notEqual(sent[0].key,sent[2].key);
  assert.deepEqual(sent[0].payload.to,[receipt.email]);
  assert.deepEqual(sent[2].payload.to,[settings.alertTo]);
  assert.deepEqual(await sendNotification(receipt,settings,async () => new Response('{}',{ status:503 })),{ error:'provider_unavailable' });
});
