'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, ArrowRight, Utensils } from 'lucide-react';
import { apiFetch } from './api';

type Access = 'loading' | 'allowed' | 'denied' | 'unconfigured' | 'error';
type InvitedUser = {
  id: string;
  email: string | null;
  invitedAt: string | null;
  emailConfirmedAt: string | null;
  lastSignInAt: string | null;
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : '処理に失敗しました。もう一度お試しください。';
}

function registrationStatus(user: InvitedUser) {
  if (user.emailConfirmedAt) return 'メール確認済み';
  return user.invitedAt ? '招待未確認' : '未確認';
}

export function AdminInvitations() {
  const [access, setAccess] = useState<Access>('loading');
  const [accessError, setAccessError] = useState('');
  const [accessRevision, setAccessRevision] = useState(0);
  const [email, setEmail] = useState('');
  const [sending, setSending] = useState(false);
  const sendingRef = useRef(false);
  const [sendError, setSendError] = useState('');
  const [success, setSuccess] = useState<{ email: string; message: string } | null>(null);
  const [users, setUsers] = useState<InvitedUser[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [listRevision, setListRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setAccess('loading');
    setAccessError('');
    apiFetch<{ isAdmin: boolean; configured?: boolean }>('/api/admin/access')
      .then(result => {
        if (!active) return;
        setAccess(!result.isAdmin ? 'denied' : result.configured === false ? 'unconfigured' : 'allowed');
      })
      .catch(error => {
        if (!active) return;
        setAccessError(errorMessage(error));
        setAccess('error');
      });
    return () => { active = false; };
  }, [accessRevision]);

  useEffect(() => {
    if (access !== 'allowed') return;
    let active = true;
    setListLoading(true);
    setListError('');
    apiFetch<{ users: InvitedUser[] }>('/api/admin/invitations')
      .then(result => { if (active) setUsers(result.users); })
      .catch(error => { if (active) setListError(errorMessage(error)); })
      .finally(() => { if (active) setListLoading(false); });
    return () => { active = false; };
  }, [access, listRevision]);

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const address = email.trim();
    if (sendingRef.current || access !== 'allowed' || !address) return;
    sendingRef.current = true;
    setSending(true);
    setSendError('');
    setSuccess(null);
    try {
      const result = await apiFetch<{ email: string; message: string }>('/api/admin/invitations', {
        method: 'POST',
        body: JSON.stringify({ email: address }),
      });
      setSuccess(result);
      setEmail('');
      // Refresh separately so a list failure cannot overwrite the invitation result.
      setListRevision(revision => revision + 1);
    } catch (error) {
      setSendError(errorMessage(error));
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  }

  return <main className="support-shell admin-shell">
    <div className="support-brand"><Utensils size={22} />Fuelmetry</div>
    <a className="support-back" href="/"><ArrowLeft size={15} />食事の記録へ</a>
    <header className="admin-heading"><span>管理者メニュー</span><h1>ユーザー招待</h1></header>

    {access === 'loading' && <section className="support-card"><p role="status">管理者権限を確認しています…</p></section>}
    {access === 'denied' && <section className="support-card"><h2>アクセス権限がありません</h2><p>このページは管理者のみ利用できます。</p></section>}
    {access === 'error' && <section className="support-card"><h2>管理者権限を確認できませんでした</h2><p className="admin-notice" role="alert">{accessError}</p><button className="support-secondary" onClick={() => setAccessRevision(revision => revision + 1)}>もう一度確認</button></section>}
    {access === 'unconfigured' && <section className="support-card"><h2>招待機能の準備中です</h2><p>管理者用の招待設定が完了していません。設定後にもう一度確認してください。</p><div className="support-actions"><button className="support-secondary" onClick={() => setAccessRevision(revision => revision + 1)}>もう一度確認</button></div></section>}

    {access === 'allowed' && <>
      <section className="support-card admin-invite-card" aria-labelledby="admin-invite-title">
        <h2 id="admin-invite-title">新しいユーザーを招待</h2>
        <p>招待メールからパスワードを設定すると、Fuelmetryにログインできます。</p>
        <form className="admin-invite-form" onSubmit={invite} aria-busy={sending}>
          <label htmlFor="invitation-email">メールアドレス</label>
          <div className="admin-invite-fields">
            <input id="invitation-email" name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} maxLength={254} placeholder="name@example.com" value={email} onChange={event => setEmail(event.target.value)} disabled={sending} required />
            <button className="support-primary" type="submit" disabled={sending || !email.trim()}>{sending ? '送信中…' : '招待メールを送る'}<ArrowRight size={16} /></button>
          </div>
        </form>
        {sendError && <p className="admin-notice" role="alert">{sendError}</p>}
        {success && <div className="admin-notice admin-success" role="status"><strong>招待を受け付けました</strong><p>{success.email}</p><p>{success.message}</p><small>メールの到着は、受信トレイや迷惑メールフォルダでご確認ください。</small></div>}
      </section>

      <section className="support-card admin-users-card" aria-labelledby="admin-users-title">
        <div className="admin-list-heading"><h2 id="admin-users-title">ユーザーと登録状況</h2><button className="support-secondary" disabled={listLoading || sending} onClick={() => setListRevision(revision => revision + 1)}>{listLoading ? '読込中…' : '一覧を更新'}</button></div>
        <p>メールの確認状況を表示しています。パスワードの設定状況は確認できません。</p>
        {listError && <div className="admin-notice" role="alert"><p>一覧を更新できませんでした。</p><p>{listError}</p><button className="admin-retry" disabled={listLoading || sending} onClick={() => setListRevision(revision => revision + 1)}>もう一度読み込む</button></div>}
        <div aria-busy={listLoading}>
          {listLoading && <p className="admin-list-message" role="status">ユーザーを読み込んでいます…</p>}
          {!listLoading && !listError && users.length === 0 && <p className="admin-list-message">ユーザーはまだいません。</p>}
          {users.length > 0 && <ul className="admin-users">{users.map(user => <li key={user.id}><span className="admin-user-email">{user.email ?? 'メールアドレスなし'}</span><span className="admin-user-status">{registrationStatus(user)}</span></li>)}</ul>}
        </div>
      </section>
    </>}
  </main>;
}
