'use client';

import { apiFetch } from './api';

let loggingOut = false;
export function pushChangesAllowed() { return !loggingOut; }
export function beginPushLogout() { loggingOut = true; }
export function endPushLogout() { loggingOut = false; }

// Called on explicit logout only. Browser permission stays the user's choice;
// removing the subscription prevents reminders for the signed-out account.
export async function disconnectPushDevice(): Promise<void> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;
  const registration = await navigator.serviceWorker.getRegistration('/');
  if (!registration) return;
  const subscription = await registration.pushManager.getSubscription();
  if (subscription && !(await subscription.unsubscribe())) {
    throw new Error('この端末の通知を解除できませんでした。通知設定でオフにしてから、もう一度ログアウトしてください。');
  }
  if (subscription) {
    // Best effort after browser revocation: stale DB rows must not consume all
    // five device slots after repeated logout/login cycles. An expired login
    // may be unable to remove its old row; provider 404/410 also cleans it up.
    try {
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(subscription.endpoint));
      const hash = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
      const settings = await apiFetch<{ subscriptions: { id: string; endpointHash: string }[] }>('/api/notifications', { signal: AbortSignal.timeout(5000) });
      const device = settings.subscriptions.find(item => item.endpointHash === hash);
      if (device) await apiFetch('/api/notifications', { method: 'POST', body: JSON.stringify({ action: 'remove-device', id: device.id }), signal: AbortSignal.timeout(5000) });
    } catch { /* The browser subscription has already been revoked. */ }
  }
  // Failure to clear an already visible generic reminder must not prevent logout.
  try { for (const notification of await registration.getNotifications()) notification.close(); }
  catch { /* The revoked browser subscription is the security boundary. */ }
}
