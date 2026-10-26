'use client';
import { useEffect, useState } from 'react';
import type { OAuthAuthorizationDetails } from '@supabase/supabase-js';
import { browserSupabase } from './api';
import { Leaf } from 'lucide-react';

function navigate(url: string) {
  const target = new URL(url);
  if (target.protocol !== 'https:') throw new Error('認可の戻り先を確認してください。');
  window.location.assign(target.href);
}
export function OAuthConsent({ authorizationId }: { authorizationId: string }) {
  const [details, setDetails] = useState<OAuthAuthorizationDetails | null>(null);
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { let active = true;
    (async () => {
      if (!authorizationId) throw new Error('認可リクエストがありません。ChatGPTから接続し直してください。');
      const client = browserSupabase(); if (!client) throw new Error('クラウド接続が未設定です。');
      const { data, error } = await client.auth.oauth.getAuthorizationDetails(authorizationId);
      if (error || !data) throw new Error('認可リクエストを取得できませんでした。接続し直してください。');
      if (!active) return;
      if ('redirect_url' in data) navigate(data.redirect_url); else setDetails(data);
    })().catch(e => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [authorizationId]);
  async function decide(approve: boolean) {
    if (busy) return; setBusy(true); setError('');
    try {
      const client = browserSupabase()!;
      const { data, error } = approve ? await client.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true }) : await client.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true });
      if (error || !data) throw new Error('認可を完了できませんでした。もう一度お試しください。');
      navigate(data.redirect_url);
    } catch (e) { setError(e instanceof Error ? e.message : '認可できませんでした。'); setBusy(false); }
  }
  return <main className="support-shell"><div className="support-brand"><Leaf />MealWeave</div><section className="support-card"><span className="support-eyebrow">PERMISSION TO CONNECT</span><h1>食事の記録と接続します。</h1>
    {error && <p role="alert" className="support-error">{error}</p>}{!details && !error && <p role="status">リクエストを確認中…</p>}
    {details && <><h2>{details.client.name}</h2><p>このアプリに、あなたの食事履歴・栄養目標の読み取りと、食事の登録・訂正・下書き作成を許可します。ChatGPTから登録・訂正した食事は、Webでの確認を挟まず反映されます。削除と栄養目標の変更はMealWeaveのWeb画面で行います。</p><p>ログイン中：{details.user.email}</p><p>要求された権限：{details.scope}</p><small>接続先：{details.redirect_uri}</small><div className="support-actions"><button disabled={busy} className="support-primary" onClick={() => decide(true)}>接続を許可する</button><button disabled={busy} className="support-secondary" onClick={() => decide(false)}>許可しない</button></div></>}
    </section></main>;
}
