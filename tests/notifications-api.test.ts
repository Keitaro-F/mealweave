import test from 'node:test';
import assert from 'node:assert/strict';
import { GET, POST } from '../src/app/api/notifications/route';
import { notificationInput } from '../src/server/notifications';

test('notification API requires a verified Web login and never allows OAuth to enable reminders', async (t) => {
  const names = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'];
  const previous = names.map(name => process.env[name]);
  process.env[names[0]] = 'https://notification-test.supabase.co';
  process.env[names[1]] = 'sb_publishable_test';
  let rpcCalls = 0;
  let authStatus = 200;
  let rpcInput: unknown;
  const mock = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    if (request.url.endsWith('/auth/v1/user')) return Response.json(authStatus === 200 ? { id: 'verified-user', aud: 'authenticated' } : { message: 'Invalid token' }, { status: authStatus });
    assert.match(request.url, /\/rest\/v1\/rpc\/fuelmetry_(notification_settings|update_notifications)$/);
    rpcCalls++;
    rpcInput = await request.json();
    return Response.json({ configured: true, enabled: false, time: '21:00', timezone: 'Asia/Tokyo', publicKey: 'public-only', subscriptions: [] });
  });
  const request = (body?: object, extraClaims = {}) => new Request('https://fuelmetry.example/api/notifications', {
    method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer test.${Buffer.from(JSON.stringify({ sub: 'verified-user', aud: 'authenticated', ...extraClaims })).toString('base64url')}.test`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  try {
    assert.equal((await GET(new Request('https://fuelmetry.example/api/notifications'))).status, 401);
    assert.equal((await POST(request({ action: 'enable', time: '21:00' }, { client_id: 'mcp-client' }))).status, 403);
    assert.equal(rpcCalls, 0);
    authStatus = 401;
    assert.equal((await GET(request())).status, 401);
    assert.equal(rpcCalls, 0);
    authStatus = 200;
    const state = await GET(request());
    assert.equal(state.headers.get('cache-control'), 'no-store');
    assert.equal((await state.json()).enabled, false);
    const before = rpcCalls;
    for (const body of [{ action: 'time', time: '24:00' }, { action: 'enable', time: '12:30', subscription: { endpoint: 'https://localhost/' } }, { action: 'remove-device', id: 'not-a-uuid' }]) {
      assert.equal((await POST(request(body))).status, 400);
    }
    assert.equal(rpcCalls, before);
    assert.equal((await POST(request({ action: 'time', time: '00:05', userId: 'someone-else', enabled: true }))).status, 200);
    assert.deepEqual(rpcInput, { p_action: 'time', p_time: '00:05', p_subscription: null, p_id: null });
    assert.equal((await POST(request({ action: 'disable' }))).status, 200);
  } finally {
    mock.mock.restore();
    names.forEach((name, index) => { if (previous[index] === undefined) delete process.env[name]; else process.env[name] = previous[index]; });
  }
});

test('notification mutations reject invalid times instead of enabling from truthy values', () => {
  for (const time of ['1:00', '23:60', '24:00', '', null, 2100]) assert.throws(() => notificationInput({ action: 'time', time }));
  assert.throws(() => notificationInput({ action: true, enabled: true }));
  assert.deepEqual(notificationInput({ action: 'disable', time: 'invalid', enabled: true }), { p_action: 'disable', p_time: null, p_subscription: null, p_id: null });
});
