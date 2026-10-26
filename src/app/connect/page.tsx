import { Leaf, ArrowUpRight, CheckCircle2, CircleDashed } from 'lucide-react';
import { MEALWEAVE_CHATGPT_URL } from '@/lib/chatgpt';

export const dynamic = 'force-dynamic';

export default function ConnectPage() {
  const cloudReady = !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.APP_URL);
  const configured = cloudReady && !!process.env.MCP_OAUTH_CLIENT_IDS;

  return <main className="support-shell">
    <div className="support-brand"><Leaf size={22} />MealWeave<span>CONNECTED, SIMPLY</span></div>
    <a className="support-back" href="/">← 食事の記録へ</a>
    <section className="support-card">
      <span className="support-eyebrow">CHATGPT × MEALWEAVE</span>
      <h1>食事は、ChatGPTに。<br />記録は、ここに。</h1>
      <p>いつものメッセージ欄から食べたものを送ると、MealWeaveに下書きが届きます。返信のリンクを開き、内容を確認して保存すれば、食事履歴と栄養の集計に反映されます。</p>
      <span className="support-badge">{configured ? <CheckCircle2 size={13} /> : <CircleDashed size={13} />} {configured ? 'ChatGPTからの入力に対応' : cloudReady ? 'ChatGPTの初回設定待ち' : 'クラウド接続の準備中'}</span>
      {configured ? <>
        <div className="support-actions connect-actions"><a className="support-primary" href={MEALWEAVE_CHATGPT_URL} target="_blank" rel="noopener noreferrer">ChatGPTで食事を入力<ArrowUpRight size={16} /></a><a className="support-secondary" href="/">手入力する</a></div>
        <p className="connect-launch-hint">開いたMealWeaveのページで「チャットで試す」を押してください。</p>
      </> : <p>{cloudReady ? '初回の連携設定と、ご本人によるChatGPT側での接続承認が必要です。' : 'このPCのローカル版です。ChatGPTからの入力には、クラウド環境への接続と初回設定が必要です。'}</p>}

      <ol className="connect-steps">
        <li><strong>ChatGPTでMealWeaveを選ぶ</strong><p>{configured && <>上のボタンから「チャットで試す」を押すか、</>}ChatGPTのメッセージ欄に <code>@MealWeave</code> と入力して、候補から選びます。</p></li>
        <li><strong>食べたものを送る</strong><p>例えば「今日の朝食、バナナ1本と牛乳200gを記録して」。食品と分量を整理し、下書きを作ります。不明なところはChatGPTが確認します。</p></li>
        <li><strong>返信のリンクを開いて、保存する</strong><p>MealWeaveで食品・分量を確認し、「内容を確認して保存する」を押します。保存した記録は、同じアカウントのiPhoneとPCで見られます。</p></li>
      </ol>
      <div className="connect-save-note"><strong>自動で作られるのは「下書き」まで。</strong><p>食事履歴や栄養の集計に入るのは、保存ボタンを押したあとです。食事内容のコピー＆ペーストは必要ありません。下書きは24時間で期限切れになります。</p></div>
      <small>接続したChatGPTアカウントで利用してください。MealWeaveへのログインを求められたら、ご自身の食事記録用アカウントでログインします。追加の有料モデルAPIは使用していません。</small>
      {!configured && <div className="support-actions"><a className="support-primary" href="/">食事を手入力する<ArrowUpRight size={16} /></a></div>}
    </section>
    {cloudReady && <details className="support-card connect-settings"><summary>接続を設定し直す場合</summary><p>接続先アドレス</p><code className="support-code">{`${process.env.APP_URL!.replace(/\/$/, '')}/api/mcp`}</code><p>初回設定したOAuth認証を使います。パスワードを会話に貼り付ける必要はありません。</p></details>}
  </main>;
}
