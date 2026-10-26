'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { ArrowLeft, Bell, BellOff, Clock3, Smartphone, Utensils } from 'lucide-react';
import { apiFetch } from './api';
import { pushChangesAllowed } from './push-device';

type NotificationSettings = {
  configured: boolean;
  enabled: boolean;
  time: string;
  timezone: 'Asia/Tokyo';
  publicKey: string | null;
  subscriptions: { id: string; endpointHash: string }[];
};
type BrowserState = { supported: boolean; ios: boolean; standalone: boolean; permission: NotificationPermission | 'unsupported' };
const validTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const message = (error: unknown) => error instanceof Error ? error.message : '処理できませんでした。もう一度お試しください。';

function nextTimeMessage(time: string, enabled: boolean) {
  const now = new Date();
  const japanDate = new Date(now.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
  let next = new Date(`${japanDate}T${time}:00+09:00`);
  if (next <= now) next = new Date(next.getTime() + 24 * 60 * 60 * 1000);
  const label = new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(next);
  return enabled ? `次回は${label}（日本時間）の予定です。` : '通知はオフのままです。オンにすると、次に設定時刻を迎える日から通知します。';
}

function applicationServerKey(value: string): ArrayBuffer {
  const raw = atob(value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4));
  return Uint8Array.from(raw, char => char.charCodeAt(0)).buffer;
}

async function endpointHash(subscription: PushSubscription) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(subscription.endpoint));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function withTimeout<T>(promise: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([promise, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('通知の準備に時間がかかっています。もう一度お試しください。')), 15000);
    })]);
  } finally { clearTimeout(timer); }
}

export function NotificationSettings() {
  const [settings, setSettings] = useState<NotificationSettings | null>(null);
  const [time, setTime] = useState('21:00');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [revision, setRevision] = useState(0);
  const [browser, setBrowser] = useState<BrowserState | null>(null);
  const [deviceHash, setDeviceHash] = useState<string | null>(null);
  const [deviceReady, setDeviceReady] = useState(false);
  const [deviceError, setDeviceError] = useState('');
  const [deviceRevision, setDeviceRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const registration = useRef<ServiceWorkerRegistration | null>(null);
  const actionPending = useRef(false);
  const active = useRef(true);

  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);

  useEffect(() => {
    let current = true;
    setLoading(true); setLoadError('');
    apiFetch<NotificationSettings>('/api/notifications', { signal: AbortSignal.timeout(15000) })
      .then(result => { if (current) { setSettings(result); setTime(result.time); } })
      .catch(reason => { if (current) setLoadError(message(reason)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [revision]);

  useEffect(() => {
    let current = true;
    const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    const standalone = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const supported = window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !!window.crypto?.subtle;
    const readPermission = () => { if (current) setBrowser({ supported, ios, standalone, permission: supported ? Notification.permission : 'unsupported' }); };
    readPermission();
    window.addEventListener('focus', readPermission);
    setDeviceReady(false); setDeviceError(''); registration.current = null;
    if (supported && (!ios || standalone)) {
      // Registering and inspecting an existing subscription never asks for permission.
      const prepare = async () => {
        await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
        const ready = await navigator.serviceWorker.ready;
        const subscription = await ready.pushManager.getSubscription();
        const hash = subscription ? await endpointHash(subscription) : null;
        return { ready, hash };
      };
      withTimeout(prepare()).then(({ ready, hash }) => {
        if (current) { registration.current = ready; setDeviceHash(hash); setDeviceReady(true); }
      }).catch(() => { if (current) setDeviceError('この端末で通知の準備ができませんでした。接続やブラウザの設定を確認してください。'); });
    }
    return () => { current = false; window.removeEventListener('focus', readPermission); };
  }, [deviceRevision]);

  function beginAction() {
    if (actionPending.current) return false;
    actionPending.current = true; setBusy(true); setError(''); setNotice('');
    return true;
  }
  function finishAction() { actionPending.current = false; if (active.current) setBusy(false); }
  function updateSettings(result: NotificationSettings) { if (active.current) { setSettings(result); setTime(result.time); } }

  function enable() {
    if (!pushChangesAllowed() || !settings?.configured || !settings.publicKey || !deviceReady || !browser?.supported || browser.permission === 'denied' || !validTime(time) || !beginAction()) return;
    try {
      // Keep this call in the click handler, before any await, for iOS user activation.
      const permission = Notification.requestPermission();
      void registerDevice(permission, settings.publicKey, time);
    } catch { setError('通知の許可を確認できませんでした。ブラウザの通知設定を確認してください。'); finishAction(); }
  }

  async function registerDevice(permissionResult: Promise<NotificationPermission>, publicKey: string, selectedTime: string) {
    let created: PushSubscription | null = null;
    try {
      const permission = await permissionResult;
      if (!active.current || !pushChangesAllowed()) return;
      setBrowser(previous => previous ? { ...previous, permission } : previous);
      if (permission !== 'granted') throw new Error(permission === 'denied' ? '通知が許可されていません。下の手順で通知を許可してから、もう一度お試しください。' : '通知はオフのままです。受け取る場合は「この端末で通知をオンにする」を押して許可してください。');
      const ready = registration.current;
      if (!ready) throw new Error('通知の準備ができていません。「端末の準備をやり直す」をお試しください。');
      let subscription = await ready.pushManager.getSubscription();
      if (!active.current || !pushChangesAllowed()) return;
      const key = applicationServerKey(publicKey);
      const existingKey = subscription?.options.applicationServerKey;
      if (existingKey && (existingKey.byteLength !== key.byteLength || new Uint8Array(existingKey).some((byte, index) => byte !== new Uint8Array(key)[index]))) {
        throw new DOMException('Application server key changed', 'InvalidStateError');
      }
      if (!subscription) {
        subscription = await ready.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
        created = subscription;
      }
      if (!active.current || !pushChangesAllowed()) throw new Error('通知の設定を中断しました。');
      const serialized = subscription.toJSON();
      if (!serialized.endpoint || !serialized.keys?.p256dh || !serialized.keys.auth) throw new Error('この端末の通知情報を読み取れませんでした。端末の準備をやり直してください。');
      const hash = await endpointHash(subscription);
      if (!active.current || !pushChangesAllowed()) throw new Error('通知の設定を中断しました。');
      const result = await apiFetch<NotificationSettings>('/api/notifications', { method: 'POST', body: JSON.stringify({ action: 'enable', time: selectedTime, subscription: { endpoint: serialized.endpoint, keys: { p256dh: serialized.keys.p256dh, auth: serialized.keys.auth } } }) });
      if (!active.current || !pushChangesAllowed()) throw new Error('通知の設定を中断しました。');
      created = null;
      updateSettings(result);
      if (active.current) { setDeviceHash(hash); setNotice(`この端末で通知をオンにしました。${nextTimeMessage(result.time, result.enabled)}`); }
    } catch (reason) {
      let cleanupFailed = false;
      if (created) { try { cleanupFailed = !(await created.unsubscribe()); } catch { cleanupFailed = true; } }
      const detail = reason instanceof DOMException && reason.name === 'InvalidStateError'
        ? '通知の登録情報が更新されています。この端末の登録を解除するか、ブラウザのサイト設定で通知をリセットしてから、もう一度オンにしてください。'
        : message(reason);
      if (active.current) setError(`${detail}${cleanupFailed ? '端末の通知登録を解除できませんでした。ブラウザのサイト設定から通知をリセットしてください。' : ''}`);
    } finally { finishAction(); }
  }

  async function changeSetting(action: 'time' | 'disable' | 'remove-device', id?: string) {
    if (!settings?.configured || (action === 'time' && !validTime(time)) || !beginAction()) return;
    try {
      const currentDevice = settings.subscriptions.find(subscription => subscription.id === id && subscription.endpointHash === deviceHash);
      const result = await apiFetch<NotificationSettings>('/api/notifications', { method: 'POST', body: JSON.stringify({ action, ...(action === 'time' ? { time } : {}), ...(id ? { id } : {}) }) });
      updateSettings(result);
      if (currentDevice && registration.current) {
        try {
          const subscription = await registration.current.pushManager.getSubscription();
          if (subscription && !(await subscription.unsubscribe())) throw new Error('unsubscribe failed');
          if (active.current) setDeviceHash(null);
        } catch { if (active.current) setError('サーバーの登録は解除しました。端末側の解除は完了していませんが、この登録への通知は停止しています。'); }
      }
      if (active.current) setNotice(action === 'time' ? `通知時刻を保存しました。${nextTimeMessage(result.time, result.enabled)}` : action === 'disable' ? 'すべての端末への通知をオフにしました。' : '端末の登録を解除しました。');
    } catch (reason) { if (active.current) setError(message(reason)); }
    finally { finishAction(); }
  }

  function saveTime(event: FormEvent<HTMLFormElement>) { event.preventDefault(); void changeSetting('time'); }
  const currentDevice = settings?.subscriptions.find(subscription => subscription.endpointHash === deviceHash);
  const needsInstall = browser?.ios && !browser.standalone;
  const canEnable = settings?.configured && settings.publicKey && browser?.supported && !needsInstall && deviceReady && browser.permission !== 'denied' && validTime(time);

  return <main className="support-shell notifications-shell">
    <div className="support-brand"><Utensils size={22} />Fuelmetry</div>
    <Link className="support-back" href="/"><ArrowLeft size={15} />食事の記録へ</Link>
    <header className="notifications-heading"><span><Bell size={15} />毎日のリマインダー</span><h1>通知設定</h1><p>毎日の通知時刻を設定できます。初期状態はオフです。</p></header>

    {loading && <section className="support-card"><p role="status">通知設定を読み込んでいます…</p></section>}
    {loadError && <section className="support-card"><p role="alert">{loadError}</p><button className="support-secondary" disabled={loading || busy} onClick={() => setRevision(value => value + 1)}>もう一度読み込む</button></section>}
    {!loading && !loadError && settings && <>
      <section className="support-card notifications-main" aria-labelledby="reminder-title" aria-busy={busy}>
        <div className="notifications-card-heading"><h2 id="reminder-title">食事記録の通知</h2><span className="notifications-badge">{settings.enabled ? <Bell size={14} /> : <BellOff size={14} />}{settings.enabled ? 'オン' : 'オフ'}</span></div>
        <p>{settings.enabled ? '登録した端末に通知します。' : '通知をオンにすると、登録した端末で受け取れます。'} 当日の記録が「記録完了」「食事なし」の日は通知しません。</p>
        {!settings.configured && <div className="notifications-note" role="status"><strong>通知機能は準備中です</strong><p>設定が完了すると、このページからオンにできます。</p></div>}
        <form className="notifications-time-form" onSubmit={saveTime}>
          <label htmlFor="reminder-time"><Clock3 size={16} />通知時刻 <span>日本時間（JST）</span></label>
          <div className="notifications-time-fields"><input id="reminder-time" type="time" step="60" value={time} onChange={event => setTime(event.target.value)} disabled={busy || !settings.configured} required /><button className="support-secondary" disabled={busy || !settings.configured || !validTime(time) || time === settings.time} type="submit">時刻を保存</button></div>
          <p>通知がオフの間も、時刻を保存できます。</p>
        </form>
        <div className="notifications-device-status"><Smartphone size={19} /><div><strong>この端末</strong><p>{!browser ? '確認中…' : needsInstall ? 'ホーム画面への追加が必要です' : !browser.supported ? 'このブラウザは通知に対応していません' : browser.permission === 'denied' ? 'ブラウザで通知がブロックされています' : currentDevice ? browser.permission !== 'granted' ? 'ブラウザで通知の許可が必要です' : settings.enabled ? '受け取る設定になっています' : '登録済み・通知はオフです' : '通知はオフです'}</p></div></div>
        {deviceError && <p className="notifications-note" role="alert">{deviceError}</p>}
        <div className="notifications-actions">
          {(!currentDevice || !settings.enabled || browser?.permission !== 'granted') && <button type="button" className="support-primary" onClick={enable} disabled={busy || !canEnable}>{busy ? '設定中…' : 'この端末で通知をオンにする'}<Bell size={16} /></button>}
          {settings.enabled && <button type="button" className="support-secondary" disabled={busy || !settings.configured} onClick={() => void changeSetting('disable')}>すべての通知をオフにする</button>}
          {browser?.supported && !needsInstall && !deviceReady && <button type="button" className="support-secondary" disabled={busy || (!deviceError && deviceRevision === 0)} onClick={() => setDeviceRevision(value => value + 1)}>{deviceError ? '端末の準備をやり直す' : '端末を準備しています…'}</button>}
        </div>
        {error && <div className="notifications-note" role="alert"><p>{error}</p><button type="button" className="notifications-retry" disabled={busy} onClick={() => { setRevision(value => value + 1); setDeviceRevision(value => value + 1); }}>設定を再確認</button></div>}
        {notice && <p className="notifications-note" role="status">{notice}</p>}
        <small>「オンにする」を押したときだけ、ブラウザに通知の許可を求めます。端末の省電力設定や通信状況によって、通知が遅れたり届かなかったりすることがあります。</small>
      </section>

      {settings.subscriptions.length > 0 && <section className="support-card" aria-labelledby="notification-devices-title"><h2 id="notification-devices-title">登録した端末</h2><p>使わなくなった端末は、ここから登録を解除できます。</p><ul className="notifications-devices">{settings.subscriptions.map((subscription, index) => <li key={subscription.id}><span>{subscription.endpointHash === deviceHash ? 'この端末' : `別の端末 ${index + 1}`}</span><button type="button" className="support-secondary" disabled={busy || !settings.configured} onClick={() => void changeSetting('remove-device', subscription.id)}>登録を解除<span className="notifications-sr-only">：{subscription.endpointHash === deviceHash ? 'この端末' : `別の端末 ${index + 1}`}</span></button></li>)}</ul></section>}
      {settings.enabled && settings.subscriptions.length === 0 && <p className="notifications-empty">受信する端末がありません。この端末で通知をオンにしてください。</p>}
    </>}

    <section className="support-card notifications-help" aria-labelledby="notification-help-title"><h2 id="notification-help-title">通知を受け取るには</h2>
      {needsInstall && <div className="notifications-note"><strong>iPhone・iPadでは、ホーム画面から開いてください</strong><p>SafariでFuelmetryを開き、共有メニューの「ホーム画面に追加」を選びます。追加したアイコンから開いてログインし、このページで通知をオンにしてください。</p></div>}
      {browser?.permission === 'denied' && <p className="notifications-note">このページから許可を再表示することはできません。ブラウザまたは端末の設定で通知を許可した後、このページを開き直してください。</p>}
      <details open={needsInstall || browser?.permission === 'denied'}><summary>端末ごとの設定方法</summary><ul>
        <li><strong>iPhone・iPad</strong><p>iOS・iPadOS 16.4以降で、Safariの共有メニューから「ホーム画面に追加」し、追加したアイコンから開きます。通知を許可済みでも届かない場合は、端末の「設定」→「通知」でFuelmetryを確認してください。</p></li>
        <li><strong>Android</strong><p>Chromeなどの対応ブラウザで開き、通知をオンにして許可します。ブロック中はブラウザのサイト設定と、端末の「設定」→「通知」でブラウザの通知を確認してください。</p></li>
        <li><strong>Mac・Windows</strong><p>対応ブラウザで通知を許可します。届かない場合は、ブラウザのサイト設定とOSの「通知」設定で、使用中のブラウザの通知を確認してください。集中モードも通知を制限する場合があります。</p></li>
      </ul></details>
    </section>
  </main>;
}
