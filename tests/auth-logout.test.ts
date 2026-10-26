import test from 'node:test';
import assert from 'node:assert/strict';
import { AuthError } from '@supabase/supabase-js';
import { logoutCurrentBrowser } from '../src/client/auth-logout';

test('browser logout clears device notifications before signing out only the local session', async () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const calls: unknown[] = [];
  let blocked = false;
  let authError: AuthError | null = null;
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { PushManager: {} } });
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { serviceWorker: { getRegistration: async () => ({
    pushManager: { getSubscription: async () => blocked ? { unsubscribe: async () => false } : null },
    getNotifications: async () => [{ close: () => calls.push('clear-notification') }],
  }) } } });
  const auth: Parameters<typeof logoutCurrentBrowser>[0] = {
    signOut: async options => { calls.push(options); return { error: authError }; },
  };
  try {
    assert.deepEqual(await logoutCurrentBrowser(auth), { error: null });
    assert.deepEqual(calls, ['clear-notification', { scope: 'local' }]);

    // Keep the existing boundary: do not sign out while this device can still
    // receive the previous user's notifications.
    calls.length = 0;
    blocked = true;
    await assert.rejects(logoutCurrentBrowser(auth), /通知を解除できません/);
    assert.deepEqual(calls, []);

    blocked = false;
    authError = new AuthError('Sign out failed');
    assert.equal((await logoutCurrentBrowser(auth)).error, authError);
    assert.deepEqual(calls, ['clear-notification', { scope: 'local' }]);
  } finally {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator); else Reflect.deleteProperty(globalThis, 'navigator');
    if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow); else Reflect.deleteProperty(globalThis, 'window');
  }
});
