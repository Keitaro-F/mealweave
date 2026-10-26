import { Utensils, ArrowUpRight, CheckCircle2, CircleDashed } from 'lucide-react';
import { MEALWEAVE_CHATGPT_URL, MEALWEAVE_PLUGIN_URL } from '@/lib/chatgpt';

export const dynamic = 'force-dynamic';

export default function ConnectPage() {
  const cloudReady = !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.APP_URL);
  const configured = cloudReady && !!process.env.MCP_OAUTH_CLIENT_IDS;

  return <main className="support-shell">
    <div className="support-brand"><Utensils size={22} />MealWeave</div>
    <a className="support-back" href="/">← 食事の記録へ</a>
    <section className="support-card">
      <h1>ChatGPTで記録</h1>
      <p>食べたものを送ると、食品・分量を整理してMealWeaveに登録します。アプリで保存ボタンを押す必要はありません。</p>
      <span className="support-badge">{configured ? <CheckCircle2 size={13} /> : <CircleDashed size={13} />} {configured ? 'ChatGPTから登録・訂正できます' : cloudReady ? 'ChatGPTの初回設定待ち' : 'クラウド接続の準備中'}</span>
      {configured ? <div className="support-actions connect-actions"><a className="support-primary" href={MEALWEAVE_CHATGPT_URL} target="_blank" rel="noopener noreferrer">ChatGPTで食事を入力<ArrowUpRight size={16} /></a><a className="support-secondary" href="/">手入力する</a></div>
        : <p>{cloudReady ? '初回の連携設定と、ご本人によるChatGPT側での接続承認が必要です。' : 'このPCのローカル版です。ChatGPTからの入力には、クラウド環境への接続と初回設定が必要です。'}</p>}
      <ol className="connect-steps">
        <li><strong>ChatGPTを開く</strong><p>MealWeaveのボタンから入力欄を直接開けます。ChatGPTから始める場合は、<code>@MealWeave</code> と入力し、表示された候補を選んでください。</p></li>
        <li><strong>食べたものを続けて送る</strong><p>例えば「今日の朝食、バナナ1本と牛乳200g」。分量や日付などが曖昧な場合は、ChatGPTから確認します。</p></li>
        <li><strong>登録結果を確認する</strong><p>ChatGPTが「登録済み」と返したら完了です。食事履歴と栄養集計に反映され、あとから訂正できます。</p></li>
      </ol>
      <div className="connect-save-note"><strong>登録はChatGPT内で完了します。</strong><p>MealWeaveへのコピー＆ペーストや保存確認は不要です。ChatGPT側の権限確認が表示される場合は、その案内に従ってください。「下書き」と依頼した場合は、従来どおり確認リンクから保存できます。</p></div>
      <details className="connect-settings" style={{ marginTop: 24 }}><summary>「いつもの食品」を登録する</summary><p>「このプロテインをマイ食品に保存して。1杯30gで、栄養表示は…」のように商品名・分量・栄養値を送ります。次からは「いつものプロテイン1杯」で保存済みの食品を検索して使えます。候補が複数あるときは確認します。</p><p>マイ食品の登録だけでは食事記録は増えません。Web画面上部の「マイ食品」からも登録・編集できます。</p></details>
      <details className="connect-settings" style={{ marginTop: 24 }}><summary>MealWeaveが呼ばれないとき</summary><p>接続したChatGPTアカウントを使っているか確認してください。入力欄に <code>@MealWeave</code> と入力し、候補から選ぶ方法でも利用できます。</p><a className="support-secondary" href={MEALWEAVE_PLUGIN_URL} target="_blank" rel="noopener noreferrer">連携設定を開く<ArrowUpRight size={16} /></a></details>
      <small>同じMealWeaveアカウントのiPhoneとPCで記録を共有できます。追加の有料モデルAPIは使用していません。</small>
      {!configured && <div className="support-actions"><a className="support-primary" href="/">食事を手入力する<ArrowUpRight size={16} /></a></div>}
    </section>
    {cloudReady && <details className="support-card connect-settings"><summary>接続を設定し直す場合</summary><p>接続先アドレス</p><code className="support-code">{`${process.env.APP_URL!.replace(/\/$/, '')}/api/mcp`}</code><p>初回設定したOAuth認証を使います。パスワードを会話に貼り付ける必要はありません。</p></details>}
  </main>;
}
