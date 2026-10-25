'use client';

import { useState, type FormEvent } from 'react';
import { Leaf, Mail } from 'lucide-react';
import { browserSupabase } from './api';
import { passwordRedirectUrl } from './password-flow';

export function PasswordRecovery() {
  const [email, setEmail] = useState(''); const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false); const [error, setError] = useState('');
  async function submit(event: FormEvent) {
    event.preventDefault(); if (busy || sent) return;
    setBusy(true); setError('');
    try {
      const client = browserSupabase();
      if (!client) throw new Error('クラウドへの接続が未設定です。設定完了後にお試しください。');
      const result = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo: passwordRedirectUrl(window.location.origin) });
      if (result.error) throw new Error('メールを送信できませんでした。時間をおいて再度お試しください。');
      setSent(true);
    } catch (e) { setError(e instanceof Error ? e.message : '通信できませんでした。接続を確認してください。'); }
    finally { setBusy(false); }
  }
  return <main className="support-shell"><div className="support-brand"><Leaf size={22} />MealWeave<span>ACCOUNT ACCESS</span></div>
    <section className="support-card support-login"><span className="support-eyebrow">PASSWORD RESET</span><h1>ログインできないときは。</h1>
      {sent ? <p role="status">登録済みのメールアドレスであれば、パスワード設定用のメールが届きます。迷惑メールフォルダもご確認ください。届かない場合は、時間をおいてお試しください。</p> : <><p>招待を受け取ったメールアドレスを入力してください。新しいパスワードを設定するためのリンクを送ります。</p>
        <form onSubmit={submit}><label>メールアドレス<input type="email" autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} maxLength={254} required /></label>
          {error && <p className="support-error" role="alert">{error}</p>}
          <button className="support-primary" disabled={busy}>{busy ? '送信中…' : '設定メールを送る'}<Mail size={16} /></button>
        </form></>}
      <div className="support-actions"><a className="support-secondary" href="/">ログインへ戻る</a></div>
    </section>
  </main>;
}
