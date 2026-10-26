'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createClient } from '@supabase/supabase-js';
import { ArrowRight, Check, Utensils } from 'lucide-react';
import { browserSupabase } from './api';
import { clearPasswordFlow, parsePasswordCallback, PASSWORD_PATH, savePasswordWithSession, startPasswordFlow, type PasswordIdentity } from './password-flow';

export function PasswordSetup() {
  const [identity, setIdentity] = useState<PasswordIdentity | null>(null);
  const [error, setError] = useState(''); const [loading, setLoading] = useState(true);
  const [password, setPassword] = useState(''); const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(false); const [saved, setSaved] = useState(false);
  const pending = useRef<Promise<PasswordIdentity> | null>(null);

  useEffect(() => {
    let active = true;
    if (!pending.current) {
      const callback = parsePasswordCallback(window.location.href);
      // Strip both fragment credentials and any query immediately, before I/O.
      window.history.replaceState(null, '', PASSWORD_PATH);
      pending.current = (async () => {
        const client = browserSupabase();
        if (!client) throw new Error('クラウドへの接続が未設定です。設定完了後にメールのリンクを開いてください。');
        let storage: Storage | undefined;
        try { storage = window.sessionStorage; } catch { /* Private browsing may disable it. */ }
        return startPasswordFlow(client.auth, callback, storage);
      })();
    }
    pending.current.then(value => { if (active) setIdentity(value); }).catch(e => {
      if (active) setError(e instanceof Error ? e.message : 'リンクを確認できませんでした。接続を確認してメールを開き直してください。');
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault(); if (!identity || busy || saved) return;
    setBusy(true); setError('');
    try {
      const client = browserSupabase(); if (!client) throw new Error('クラウドに接続できません。');
      await savePasswordWithSession(client.auth, () => createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        (process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY)!,
        { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: `mealweave-password-operation-${crypto.randomUUID()}` } },
      ).auth, identity, password, confirmation);
      try { clearPasswordFlow(window.sessionStorage); } catch { /* No secrets are stored in this marker. */ }
      setPassword(''); setConfirmation(''); setSaved(true);
    } catch (e) { setError(e instanceof Error ? e.message : '通信できませんでした。もう一度お試しください。'); }
    finally { setBusy(false); }
  }

  return <main className="support-shell"><div className="support-brand"><Utensils size={22} />Fuelmetry</div>
    <section className="support-card support-login">
      <h1>{saved ? 'パスワードを設定しました' : 'パスワードの設定'}</h1>
      {loading && <p role="status">メールのリンクを確認しています…</p>}
      {error && <p className="support-error" role="alert">{error}</p>}
      {identity && !saved && <><p>{identity.email} のパスワードを設定します。12文字以上で、他のサービスと異なるものをお使いください。</p>
        <form onSubmit={submit}>
          <label>新しいパスワード<input type="password" autoComplete="new-password" minLength={12} maxLength={128} value={password} onChange={e => setPassword(e.target.value)} required /></label>
          <label>新しいパスワード（確認）<input type="password" autoComplete="new-password" minLength={12} maxLength={128} value={confirmation} onChange={e => setConfirmation(e.target.value)} required /></label>
          <button className="support-primary" disabled={busy}>{busy ? '設定中…' : 'パスワードを設定する'}<Check size={16} /></button>
        </form></>}
      {saved && <><p>次回から、このパスワードでログインできます。ChatGPTから食事を記録する場合は、初回の接続へ進んでください。</p><div className="support-actions"><a className="support-primary" href="/connect">ChatGPTを接続する<ArrowRight size={16} /></a><a className="support-secondary" href="/">食事画面へ</a></div></>}
      {!loading && !saved && <div className="support-actions"><a className="support-secondary" href="/auth/recovery">新しい設定メールを受け取る</a><a className="support-secondary" href="/">ログインへ戻る</a></div>}
    </section>
  </main>;
}
