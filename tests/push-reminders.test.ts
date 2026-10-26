import test from 'node:test';
import assert from 'node:assert/strict';
import { createECDH } from 'node:crypto';
import {
  constantTimeTokenEquals, createPushDispatchHandler, createPushSender, parsePushConfig,
  parsePushSubscription, reminderPayload, reminderTtl, validatePushEndpoint,
  type PushConfig, type PushDependencies, type PushOutcome, type PushRequestDetails,
} from '../supabase/functions/_shared/push-reminders';

const ecdh = createECDH('prime256v1');
ecdh.generateKeys();
const keys = { p256dh: ecdh.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') };
const config: PushConfig = {
  publicKey: keys.p256dh, privateKey: ecdh.getPrivateKey().toString('base64url'),
  subject: 'mailto:push@example.com', dispatchToken: 'test-dispatch-token-with-at-least-32-characters',
  projectUrl: 'https://project.supabase.co', appUrl: 'https://fuelmetry.vercel.app',
};
const subscription = { endpoint: 'https://fcm.googleapis.com/fcm/send/capability?opaque=yes', keys };
const job = (index = 1) => ({ ...subscription, id: `00000000-0000-0000-0000-${String(index).padStart(12, '0')}`, subscriptionId: `subscription-${index}`, userId: `user-${index}`, date: '2026-10-26' });
const request = (authorization = `Bearer ${config.dispatchToken}`, method = 'POST') => new Request('https://example.com/dispatch', {
  method, headers: { authorization }, ...(method === 'POST' ? { body: JSON.stringify({ endpoint: 'https://attacker.example', title: 'injected', userId: 'someone-else' }) } : {}),
});
function fixture() {
  const state = { config: config as unknown, claims: [job()] as unknown, claimCalls: [] as number[], currentCalls: [] as string[],
    finished: [] as { id: string; outcome: PushOutcome }[], sent: [] as { endpoint: string; payload: string }[], isCurrent: true,
    sendError: false, sendStatus: 201, finishError: false };
  const dependencies: PushDependencies = {
    expectedProjectUrl: config.projectUrl,
    getConfig: async () => state.config,
    claim: async (limit) => { state.claimCalls.push(limit); return state.claims; },
    isCurrent: async (id) => { state.currentCalls.push(id); return state.isCurrent; },
    finish: async (id, outcome) => { state.finished.push({ id, outcome }); if (state.finishError) throw new Error('secret upstream error'); },
    send: async (value, payload) => { state.sent.push({ endpoint: value.endpoint, payload }); if (state.sendError) throw new Error('secret endpoint timeout'); return state.sendStatus; },
  };
  return { state, dependencies, handler: createPushDispatchHandler(dependencies) };
}

test('subscription keys require canonical base64url, exact decoded lengths and an uncompressed P256 prefix', () => {
  assert.deepEqual(parsePushSubscription({ ...subscription, expirationTime: null }), subscription);
  for (const invalid of [null, {}, { ...subscription, keys: null },
    { ...subscription, keys: { ...keys, auth: `${keys.auth}=` } },
    { ...subscription, keys: { ...keys, auth: 'a'.repeat(22) } }, // noncanonical low padding bits
    { ...subscription, keys: { ...keys, auth: Buffer.alloc(15).toString('base64url') } },
    { ...subscription, keys: { ...keys, p256dh: Buffer.alloc(65, 1).toString('base64url') } },
    { ...subscription, keys: { ...keys, p256dh: keys.p256dh.slice(1) } },
  ]) assert.throws(() => parsePushSubscription(invalid));
});

test('endpoint allowlist rejects SSRF, credentials, redirects destinations and ambiguous URLs while preserving opaque queries', () => {
  for (const endpoint of [subscription.endpoint, 'https://web.push.apple.com/QH-token', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://wns2-db5p.notify.windows.com/w/?token=test']) {
    assert.equal(validatePushEndpoint(endpoint), endpoint);
  }
  assert.equal(validatePushEndpoint('https://fcm.googleapis.com:443/push'), 'https://fcm.googleapis.com/push');
  for (const endpoint of ['http://fcm.googleapis.com/push', 'https://fcm.googleapis.com:444/push', 'https://user:pass@fcm.googleapis.com/push',
    'https://127.0.0.1/push', 'https://169.254.169.254/push', 'https://[::1]/push', 'https://localhost/push',
    'https://fcm.googleapis.com.attacker.example/push', 'https://attacker.example/?host=fcm.googleapis.com',
    'https://fakepush.services.mozilla.com/push', 'https://updates.push.services.mozilla.com.attacker.example/push',
    'https://wns2-db5p.notify.windows.com.attacker.example/w/?token=test', 'https://evilnotify.windows.com/w/',
    'https://notify.windows.com/w/', 'https://wns2-db5p.notify.windows.com:444/w/', 'http://wns2-db5p.notify.windows.com/w/',
    'https://user:pass@wns2-db5p.notify.windows.com/w/', 'https://wns2-db5p.notify.windows.com/w/#fragment',
    'https://a..notify.windows.com/w/', 'https://-a.notify.windows.com/w/', 'https://a-.notify.windows.com/w/',
    'https://a_b.notify.windows.com/w/', `https://${'a'.repeat(64)}.notify.windows.com/w/`,
    'https://a..push.services.mozilla.com/push', 'https://-a.push.services.mozilla.com/push',
    'https://a-.push.services.mozilla.com/push', 'https://a_b.push.services.mozilla.com/push',
    `https://${'a'.repeat(64)}.push.services.mozilla.com/push`,
    'https://fcm.googleapis.com/push#fragment', ' https://fcm.googleapis.com/push', 'https://fcm.googleapis.com\\@attacker.example/push',
  ]) assert.throws(() => validatePushEndpoint(endpoint), endpoint);
});

test('configuration keys and project URL are checked and a fixed-size token comparison checks every position', () => {
  assert.deepEqual(parsePushConfig(config, config.projectUrl), config);
  assert.throws(() => parsePushConfig(config, 'https://other-project.supabase.co'));
  assert.throws(() => parsePushConfig({ ...config, privateKey: 'short' }, config.projectUrl));
  assert.throws(() => parsePushConfig({ ...config, appUrl: 'https://example.com/?redirect=evil' }, config.projectUrl));
  assert.equal(constantTimeTokenEquals(config.dispatchToken, config.dispatchToken), true);
  for (const token of ['', `${config.dispatchToken}x`, config.dispatchToken.slice(1), `X${config.dispatchToken.slice(1)}`, `${config.dispatchToken.slice(0, -1)}X`, 'x'.repeat(257)]) {
    assert.equal(constantTimeTokenEquals(token, config.dispatchToken), false);
  }
});

test('unauthorized and wrong-method dispatch requests never claim or send reminders', async () => {
  for (const authorization of ['', 'Bearer wrong', `bearer ${config.dispatchToken}`, `Bearer ${config.dispatchToken} extra`, `Bearer ${config.dispatchToken}x`, `Bearer X${config.dispatchToken.slice(1)}`]) {
    const { handler, state } = fixture();
    assert.equal((await handler(request(authorization))).status, 401);
    assert.deepEqual(state.claimCalls, []);
    assert.deepEqual(state.sent, []);
  }
  const { handler, state } = fixture();
  const response = await handler(request(undefined, 'GET'));
  assert.equal(response.status, 405);
  assert.equal(response.headers.get('allow'), 'POST');
  assert.deepEqual(state.claimCalls, []);
});

test('authorized dispatch ignores caller payload and sends only the generic meal reminder', async () => {
  const { handler, state } = fixture();
  const response = await handler(request());
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { claimed: 1, sent: 1, failed: 0, expired: 0, skipped: 0, finishFailed: 0 });
  assert.deepEqual(state.claimCalls, [100]);
  assert.deepEqual(state.currentCalls, [job().id]);
  assert.deepEqual(state.finished, [{ id: job().id, outcome: 'sent' }]);
  assert.deepEqual(JSON.parse(state.sent[0].payload), {
    title: 'Fuelmetry', body: '今日の食事を入力してください。', tag: 'fuelmetry-reminder-2026-10-26', url: 'https://fuelmetry.vercel.app/?date=2026-10-26',
  });
  assert.equal(state.sent[0].endpoint, subscription.endpoint);
  assert.doesNotMatch(state.sent[0].payload, /user-|subscription-|calories|protein|meal|injected|someone-else/);
  assert.throws(() => reminderPayload('2026-02-30', config.appUrl));
});

test('404 and 410 expire subscriptions; rate limits, server errors and timeouts fail without retry', async () => {
  for (const [status, outcome] of [[201, 'sent'], [404, 'expired'], [410, 'expired'], [429, 'failed'], [500, 'failed']] as const) {
    const { handler, state } = fixture(); state.sendStatus = status;
    await handler(request());
    assert.equal(state.sent.length, 1);
    assert.deepEqual(state.finished, [{ id: job().id, outcome }]);
  }
  const { handler, state } = fixture(); state.sendError = true;
  const response = await handler(request());
  assert.equal((await response.json()).failed, 1);
  assert.equal(state.sent.length, 1);
  assert.equal(state.finished[0].outcome, 'failed');
});

test('revoked or transferred subscriptions are rechecked and skipped before sending', async () => {
  const { handler, state } = fixture(); state.isCurrent = false;
  const response = await handler(request());
  assert.equal((await response.json()).skipped, 1);
  assert.deepEqual(state.sent, []);
  assert.equal(state.finished[0].outcome, 'failed');
});

test('one invalid subscription or failed completion never prevents other jobs from sending', async () => {
  const { handler, state } = fixture();
  state.claims = [{ ...job(1), endpoint: 'https://127.0.0.1/push' }, job(2)];
  state.finishError = true;
  const response = await handler(request());
  assert.deepEqual(await response.json(), { claimed: 2, sent: 1, failed: 1, expired: 0, skipped: 0, finishFailed: 2 });
  assert.equal(state.sent.length, 1);
  assert.equal(state.finished.length, 2);
});

test('dispatch has at most five workers and returns no recipient, endpoint or secret details', async () => {
  const { state, dependencies } = fixture();
  state.claims = Array.from({ length: 17 }, (_, index) => job(index + 1));
  let active = 0; let maximum = 0;
  dependencies.send = async () => { active++; maximum = Math.max(maximum, active); await new Promise((resolve) => setTimeout(resolve, 2)); active--; return 201; };
  const response = await createPushDispatchHandler(dependencies)(request());
  assert.equal(maximum, 5);
  const body = await response.text();
  assert.equal(JSON.parse(body).sent, 17);
  assert.doesNotMatch(body, /fcm|subscription|user-|dispatch-token|p256dh|auth|secret/);
});

test('encryption uses per-request VAPID, AES128GCM, ten-minute TTL, and a bounded no-redirect standard fetch', async () => {
  let generated = 0; let fetched = 0;
  const sender = createPushSender((value, payload, options) => {
    generated++;
    assert.deepEqual(value, subscription);
    assert.equal(payload, 'fixed payload');
    assert.deepEqual(options, { vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey }, TTL: 600, urgency: 'normal', contentEncoding: 'aes128gcm' });
    return { endpoint: value.endpoint, method: 'POST', headers: { TTL: 600, Authorization: 'encrypted-vapid' }, body: new Uint8Array([1, 2, 3]) };
  }, async (url, init) => {
    fetched++;
    assert.equal(url, subscription.endpoint);
    assert.equal(init?.method, 'POST');
    assert.equal(init?.redirect, 'error');
    assert.ok(init?.signal instanceof AbortSignal);
    assert.equal(init.signal.aborted, false);
    assert.deepEqual(init?.body, new Uint8Array([1, 2, 3]));
    return new Response(null, { status: 201 });
  }, () => Date.parse('2026-10-26T12:00:00+09:00'));
  assert.equal(await sender(subscription, 'fixed payload', config), 201);
  assert.equal(generated, 1); assert.equal(fetched, 1);
});

test('sender rejects invalid curve points and a changed generated destination before fetching', async () => {
  let generated = 0; let fetched = 0;
  const details: PushRequestDetails = { endpoint: 'https://attacker.example/push', method: 'POST', headers: {}, body: null };
  const sender = createPushSender(() => { generated++; return details; }, async () => { fetched++; return new Response(null, { status: 201 }); });
  const invalidPoint = Buffer.alloc(65); invalidPoint[0] = 4;
  await assert.rejects(sender({ ...subscription, keys: { ...keys, p256dh: invalidPoint.toString('base64url') } }, 'fixed', config));
  assert.equal(generated, 0);
  await assert.rejects(sender(subscription, 'fixed', config));
  assert.equal(generated, 1); assert.equal(fetched, 0);
});

test('TTL is capped at ten minutes and expires by JST midnight', () => {
  assert.equal(reminderTtl(Date.parse('2026-10-26T12:00:00+09:00')), 600);
  assert.equal(reminderTtl(Date.parse('2026-10-26T23:59:30+09:00')), 30);
  assert.equal(reminderTtl(Date.parse('2026-10-26T23:59:59.999+09:00')), 1);
  assert.equal(reminderTtl(Date.parse('2026-10-27T00:00:00+09:00')), 600);
});

test('malformed bearer authorization is rejected before loading privileged configuration', async () => {
  const { dependencies } = fixture();
  dependencies.getConfig = async () => { throw new Error('Must not read secrets for missing auth'); };
  const response = await createPushDispatchHandler(dependencies)(request(''));
  assert.equal(response.status, 401);
});
