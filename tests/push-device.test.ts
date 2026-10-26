import test from 'node:test';
import assert from 'node:assert/strict';
import { beginPushLogout, disconnectPushDevice, endPushLogout, pushChangesAllowed } from '../src/client/push-device';
import { createHash } from 'node:crypto';

test('logout revokes the browser subscription then removes only that device, without prompting', async (t) => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const order: string[] = [];
  let revokeSucceeds = true;
  const endpoint = 'https://fcm.googleapis.com/fcm/send/test-logout';
  const hash = createHash('sha256').update(endpoint).digest('hex');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { PushManager: {} } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: { getRegistration: async () => ({
    pushManager: { getSubscription: async () => ({ endpoint, unsubscribe: async () => { order.push('unsubscribe'); return revokeSucceeds; } }) },
    getNotifications: async () => [{ close: () => order.push('close') }],
  }) } } });
  const mock = t.mock.method(globalThis, 'fetch', async (input: string | URL | Request, init?: RequestInit) => {
    assert.equal(input, '/api/notifications');
    order.push(init?.method ?? 'GET');
    if (init?.method === 'POST') {
      assert.deepEqual(JSON.parse(init.body as string), { action: 'remove-device', id: 'current-device' });
      return Response.json({});
    }
    return Response.json({ subscriptions: [{ id: 'other-device', endpointHash: 'other' }, { id: 'current-device', endpointHash: hash }] });
  });
  try {
    beginPushLogout();
    assert.equal(pushChangesAllowed(), false);
    await disconnectPushDevice();
    assert.deepEqual(order, ['unsubscribe', 'GET', 'POST', 'close']);
    order.length = 0;
    revokeSucceeds = false;
    await assert.rejects(disconnectPushDevice(), /通知を解除できません/);
    assert.deepEqual(order, ['unsubscribe']);
  } finally {
    endPushLogout(); mock.mock.restore();
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator); else Reflect.deleteProperty(globalThis, 'navigator');
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else Reflect.deleteProperty(globalThis, 'window');
  }
  assert.equal(pushChangesAllowed(), true);
});
