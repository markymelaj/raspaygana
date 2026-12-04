'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHmac } = require('node:crypto');
const { cleanCheckout } = require('../lib/checkout-input');
const { createMercadoPago, confirmPayment, signedPaymentId } = require('../lib/mercadopago');
const { sandboxConfig, checkoutConfig } = require('../lib/checkout-config');
const { createCheckoutHandler } = require('../api/checkout');
const { createWebhookHandler } = require('../api/checkout-webhook');

const order = '6ba7b810-9dad-41d1-80b4-00c04fd430c8';
const key = 'a'.repeat(64);
const access = 'c'.repeat(64);
const origin = 'https://raspaygana-demo-test-sistemas-1879s-projects.vercel.app';
const expiry = '2099-12-02T12:00:00.000Z';
const input = { product:'duo', key, email:'', phone:'', design:'navidad', recipient:'Alex', sender:'', message:'' };
const approved = { id: 4321, external_reference: `ryg-test-${order}`, status:'approved', collector_id:9876,
  live_mode:false, currency_id:'CLP', transaction_amount:1490, date_last_updated:'2026-12-02T12:00:00.000Z' };
const sandboxUrl = 'https://sandbox.mercadopago.com/mlc/checkout/pay?pref_id=123456-test';

test('order requires one valid contact and ignores buyer supplied prices', () => {
  assert.equal(cleanCheckout(input), null);
  assert.equal(cleanCheckout({ ...input, email:'x@localhost' }), null);
  assert.equal(cleanCheckout({ ...input, phone:'+57 9 1234 5678' }), null);
  const phone = cleanCheckout({ ...input, phone:'9 1234 5678', amount:1 });
  assert.equal(phone.phone,'+56912345678');
  assert.equal(phone.amount,undefined);
  assert.equal(cleanCheckout({ ...input, email:' CLIENTE@EXAMPLE.INVALID ' }).email,'cliente@example.invalid');
});

test('Checkout Pro uses the stored CLP amount, an opaque reference and a sandbox link', async () => {
  let data;
  const client = createMercadoPago({ token:'placeholder-for-test', origin, collectorId:'9876', fetchImpl:async (url, req) => {
    assert.equal(url,'https://api.mercadopago.com/checkout/preferences');
    data = JSON.parse(req.body);
    return { ok:true, json:async()=>({ id:'123456-test', collector_id:9876, sandbox_init_point:sandboxUrl, init_point:'https://mercadopago.cl/checkout/v1/redirect' }) };
  } });
  assert.equal((await client.createPreference({ id:order, product_code:'duo', total_clp:1490,
    expires_at:expiry, title:'Pack Dúo', phone:'+56912345678' })).url,sandboxUrl);
  assert.deepEqual(data.items.map(x=>[x.currency_id,x.unit_price,x.quantity]),[['CLP',1490,1]]);
  assert.equal(data.external_reference,`ryg-test-${order}`);
  assert.equal(data.back_urls.success,origin+'/confirmacion.html');
  assert(!JSON.stringify(data).includes('56912345678'));
  const missing = createMercadoPago({ token:'placeholder-for-test', origin,
    fetchImpl:async()=>({ ok:true,json:async()=>({ id:'123456-test', init_point:'https://www.mercadopago.cl/checkout/pagar' }) }) });
  await assert.rejects(missing.createPreference({ expires_at:expiry }), /sandbox preference/);
});

test('signature binds request and payment ID and rejects altered or stale notifications', () => {
  const now = Date.parse('2026-12-02T12:00:00Z');
  const secret = 'signature-fixture';
  const signed = (timestamp) => ({ query:{ type:'payment','data.id':'4321' }, headers:{
    'x-request-id':'request_1', 'x-signature':'ts='+timestamp+',v1='+createHmac('sha256',secret)
      .update('id:4321;request-id:request_1;ts:'+timestamp+';').digest('hex') } });
  assert.equal(signedPaymentId(signed(now),secret,now),'4321');
  assert.equal(signedPaymentId(signed(now), 'different-secret', now),null);
  assert.equal(signedPaymentId(signed(now-25*3600000),secret,now),null);
  const tampered = signed(now);tampered.query['data.id']='7654';
  assert.equal(signedPaymentId(tampered,secret,now),null);
});

test('provider reconciliation rejects a live payment, another collector, currency or reference', () => {
  assert.equal(confirmPayment(approved,'4321','9876').orderId,order);
  for (const change of [{ live_mode:true }, { collector_id:42 }, { currency_id:'USD' }, { external_reference:'unrelated' }]) {
    assert.equal(confirmPayment({ ...approved,...change },'4321','9876'),null);
  }
  assert.equal(sandboxConfig({ VERCEL_ENV:'production', RYG_MP_SANDBOX:'1' }), null);
});

test('the production adapter separates preferences and payment references from QA', async () => {
  const publicOrigin = 'https://raspayganachile.vercel.app';
  const liveUrl = 'https://www.mercadopago.cl/checkout/v1/redirect?pref_id=123456-live';
  let resultUrl = liveUrl;
  let payload;
  const client = createMercadoPago({ token:'placeholder-for-test', origin:publicOrigin, collectorId:'9876', live:true,
    fetchImpl:async (_url, request) => {
      payload = JSON.parse(request.body);
      return { ok:true, json:async()=>({ id:'123456-live', collector_id:9876, init_point:resultUrl, sandbox_init_point:sandboxUrl }) };
    } });
  const purchase = { id:order, product_code:'duo', total_clp:1490, expires_at:expiry, title:'Pack Dúo',receiptPublic:true };
  assert.equal((await client.createPreference(purchase)).url,liveUrl);
  assert.equal(payload.external_reference,`ryg-live-${order}`);
  assert.equal(payload.items[0].unit_price,1490);
  assert.equal(payload.back_urls.success,publicOrigin+'/confirmacion.html?pedido='+order);
  assert.equal(payload.notification_url,publicOrigin+'/api/checkout-webhook?source_news=webhooks');
  resultUrl = sandboxUrl;
  await assert.rejects(client.createPreference(purchase), /production preference/);

  const live = { ...approved, external_reference:`ryg-live-${order}`, live_mode:true, transaction_amount:990,
    date_approved:'2026-12-02T11:59:50.000Z' };
  assert.equal(confirmPayment(live,'4321','9876',true).amount,990);
  const withNet = net => confirmPayment({ ...live,transaction_details:{ net_received_amount:net } },'4321','9876',true).netReceived;
  assert.equal(withNet(951.4),951);
  assert.equal(withNet(-1),undefined);
  assert.equal(withNet(991),undefined);
  assert.equal(withNet(null),undefined);
  assert.equal(confirmPayment(live,'4321','9876'),null);
  assert.equal(confirmPayment(approved,'4321','9876',true),null);
  assert.equal(confirmPayment({ ...live, live_mode:false },'4321','9876',true),null);
  assert.equal(confirmPayment({ ...live, collector_id:42 },'4321','9876',true),null);
  assert.equal(confirmPayment({ ...live, date_approved:null },'4321','9876',true),null);
});

test('production returns to the same approved host used to start payment', () => {
  const env = { VERCEL_ENV:'production', RYG_MP_FIRST_PURCHASE:'1', RYG_MP_FIRST_ACCESS:access,
    RYG_CHECKOUT_DATABASE_URL:'postgresql://ryg_checkout_runtime:fixture@ep-fixture.neon.tech/raspaygana?sslmode=require',
    MP_ACCESS_TOKEN:'test-fixture', MP_WEBHOOK_SECRET:'test-fixture', MP_COLLECTOR_ID:'9876' };
  assert.equal(checkoutConfig(env,'raspaygana.cl').origin,'https://raspaygana.cl');
  assert.equal(checkoutConfig(env,'raspayganachile.vercel.app').origin,'https://raspayganachile.vercel.app');
  assert.equal(checkoutConfig(env,'raspaygana-demo-sistemas-1879s-projects.vercel.app').origin,
    'https://raspaygana-demo-sistemas-1879s-projects.vercel.app');
  assert.equal(checkoutConfig(env,'raspaygana-demo.vercel.app').origin,'https://raspaygana-demo.vercel.app');
  for (const host of ['raspaygana.cl.example.invalid', 'raspaygana.cl:80', 'raspaygana-demo-untrusted.vercel.app', undefined]) {
    assert.equal(checkoutConfig(env,host),null);
  }
  assert.equal(checkoutConfig({ ...env, RYG_MP_FIRST_PURCHASE:'0' },'raspaygana.cl').public,true);
});

test('a signed notification verifies Chilean seller credentials while sales are closed', async () => {
  const secret = 'signature-fixture';
  const now = Date.now();
  function request(signed) {
    return { method:'POST', query:{ type:'payment', 'data.id':'4321' }, headers:{ 'x-request-id':'request_1',
      'x-signature':'ts='+now+',v1='+createHmac('sha256',signed ? secret : 'unrelated')
        .update('id:4321;request-id:request_1;ts:'+now+';').digest('hex') } };
  }
  let checks = 0;
  let seller = 9876;
  let site = 'MLC';
  const mp = createMercadoPago({ token:'test-fixture', origin, collectorId:'9876', live:true, fetchImpl:async url => {
    checks++;
    assert.equal(url,'https://api.mercadopago.com/users/me');
    return { ok:true, json:async()=>({ id:seller, site_id:site }) };
  } });
  const handler = createWebhookHandler(() => null, () => ({ webhookSecret:secret, mp }));
  async function respond(signed) {
    const res = { status(code){this.code=code; return this;}, setHeader(){}, end(){}, json(body){this.body=body;} };
    await handler(request(signed),res);
    return [res.code,res.body?.error];
  }
  assert.deepEqual(await respond(false),[401,undefined]);
  assert.equal(checks,0);
  assert.deepEqual(await respond(true),[503,'verified_checkout_closed']);
  seller = 4567;
  assert.deepEqual(await respond(true),[503,'unavailable']);
  seller = 9876;
  site = 'MLA';
  assert.deepEqual(await respond(true),[503,'unavailable']);
});

test('checkout API rejects missing contact, foreign origin and a mismatched return payment', async () => {
  let settled = false;
  const store = { gate:async()=>true, get:async()=>({ id:order, total_clp:1490 }), settle:async()=>{settled=true;} };
  const mp = { getPayment:async()=>({ ...approved,transaction_amount:990 }) };
  const handler = createCheckoutHandler(() => ({ store, mp, origin, collector:'9876', access }));
  async function request(action,body,from=origin) {
    const res = { status(code){this.code=code;return this;}, setHeader(){}, json(){return this;} };
    await handler({ method:'POST', query:{action}, headers:{origin:from,'content-type':'application/json','x-ryg-sandbox-key':access},body },res);
    return res.code;
  }
  assert.equal(await request('create',input),400);
  assert.equal(await request('create',{...input,email:'valid@example.invalid'},'https://wrong.example'),404);
  assert.equal(await request('status',{ order,key,payment:'4321' }),400);
  assert.equal(settled,false);
});
