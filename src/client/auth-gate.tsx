'use client';

import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Utensils, ArrowRight, LogOut, LockKeyhole } from 'lucide-react';
import { browserSupabase } from './api';
import { passwordCallbackRedirect } from './password-flow';
import { AdminLink } from './admin-link';
import { beginPushLogout, disconnectPushDevice, endPushLogout } from './push-device';
import { logoutCurrentBrowser } from './auth-logout';

export function AuthGate({ children, local = false }: { children: ReactNode; local?: boolean }) {
  const [ready, setReady] = useState(local);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const supabase = browserSupabase();
  useEffect(() => {
    // A default invitation may fall back to Site URL. Keep credentials in the
    // fragment and move only to our fixed password route, never a supplied URL.
    const callbackPath = passwordCallbackRedirect(window.location.href);
    if (callbackPath) {
      window.location.replace(callbackPath);
      return;
    }
    if (!supabase) { setReady(true); return; }
    let active = true;
    let sessionEventReceived = false;
    supabase.auth.getSession().then(({ data, error }) => {
      if (!active || sessionEventReceived) return;
      setSessionUserId(data.session?.user.id ?? null); setReady(true);
      if (error) setError('ログイン状態を確認できませんでした。');
    });
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      if (!active) return;
      sessionEventReceived = true;
      setSessionUserId(session?.user.id ?? null); setReady(true);
    });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, [supabase]);
  async function login(event: FormEvent) {
    event.preventDefault(); if (!supabase || busy) return;
    setBusy(true); setError('');
    try {
      // An expired previous account may still own this browser's push subscription.
      // Revoke it before allowing a different account to log in.
      await disconnectPushDevice();
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setError('ログインできませんでした。メールアドレスとパスワードを確認してください。');
    } catch { setError('通信に失敗しました。接続を確認してください。'); }
    finally { setBusy(false); }
  }
  if (local && !supabase) return <>{children}</>;
  if (!ready) return <div className="support-loading" role="status">Fuelmetry を開いています…</div>;
  if (sessionUserId) return <Fragment key={sessionUserId}><div className="support-session"><LockKeyhole size={12} /><span>プライベートな食事記録</span><AdminLink /><button disabled={busy} onClick={async () => {
    if (busy) return;
    beginPushLogout(); setBusy(true); setError('');
    try {
      const result = await logoutCurrentBrowser(supabase!.auth); if (result.error) setError('ログアウトできませんでした。');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'ログアウトできませんでした。'); }
    finally { endPushLogout(); setBusy(false); }
  }}><LogOut size={13} />ログアウト</button></div>{error && <p role="alert">{error}</p>}{busy ? <p role="status">ログアウトしています…</p> : children}</Fragment>;
  return <main className="support-shell"><div className="support-brand"><Utensils size={22} />Fuelmetry</div>
    <section className="support-card support-login"><h1>ログイン</h1>
    {supabase ? <><form onSubmit={login}>
      <label>メールアドレス<input type="email" autoComplete="username" value={email} onChange={e => setEmail(e.target.value)} required /></label>
      <label>パスワード<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} required /></label>
      {error && <p className="support-error" role="alert">{error}</p>}<button className="support-primary" disabled={busy}>{busy ? 'ログイン中…' : 'ログイン'}<ArrowRight size={16} /></button>
    </form><div className="support-actions"><a className="support-secondary" href="/auth/recovery">パスワードを忘れた方</a></div><small>初めての方は、招待メールのリンクからパスワードを設定してください。</small></> : <><p>クラウドへの接続準備中です。</p><p>Supabaseの接続設定が完了すると、iPhoneとPCで同じ記録を使えます。</p><a className="support-secondary" href="/connect">接続の準備状況を見る</a></>}
    </section></main>;
}
