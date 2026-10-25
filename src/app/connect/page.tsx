import { Leaf, ArrowUpRight, CheckCircle2, CircleDashed } from 'lucide-react';
export const dynamic = 'force-dynamic';
export default function ConnectPage() {
  const cloudReady = !!(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.APP_URL);
  const configured = cloudReady && !!process.env.MCP_OAUTH_CLIENT_IDS;
  return <main className="support-shell"><div className="support-brand"><Leaf size={22} />MealWeave<span>CONNECTED, SIMPLY</span></div><a className="support-back" href="/">← 食事の記録へ</a>
    <section className="support-card"><span className="support-eyebrow">CHATGPT × MEALWEAVE</span><h1>食べたものを、<br />いつもの言葉で。</h1><p>ChatGPTに食事を伝えると、食品と分量を整理して確認画面へのリンクを作成します。確認して保存した記録は、iPhoneとPCの両方で見られます。</p>
    <span className="support-badge">{configured ? <CheckCircle2 size={13} /> : <CircleDashed size={13} />} {configured ? '接続設定済み・ChatGPT側で連携を確認' : cloudReady ? 'Web版は利用可能・ChatGPTの初回設定待ち' : 'クラウド接続の準備中'}</span>
    {!configured && <p>{cloudReady ? 'ログインすると、iPhoneとPCで同じ食事記録を使えます。ChatGPTからの入力には、初回の連携設定とご本人による接続承認が必要です。' : '現在はこのPCで使うローカル版です。ChatGPTからの入力と端末間の共有には、無料クラウド環境への接続と初回設定が必要です。'}</p>}
    <ol><li><strong>食事を伝える</strong><br />「MealWeaveに、今日の朝食：バナナ1本と牛乳200gを記録したい」</li><li><strong>曖昧なところを確認</strong><br />分量や調理方法が不明なときは、ChatGPTと確認します。</li><li><strong>リンクを開いて保存</strong><br />食品・分量・栄養値の根拠を確認して、保存します。</li></ol>
    <small>ChatGPT上での利用枠を使う構成です。MealWeaveから有料のモデルAPIは呼び出しません。現在、実際のChatGPTとの接続テストは未実施です。</small>
    <div className="support-actions"><a className="support-primary" href="/">食事を手入力する<ArrowUpRight size={16} /></a><a className="support-secondary" href="https://developers.openai.com/api/docs/guides/custom-mcp-server" target="_blank" rel="noopener noreferrer">ChatGPTの接続方法</a></div>
    </section>
    {cloudReady && <section className="support-card"><h2>接続に使うアドレス</h2><code className="support-code">{`${process.env.APP_URL!.replace(/\/$/, '')}/api/mcp`}</code><p>初回設定したOAuth認証を使って接続します。パスワードを会話に貼り付ける必要はありません。</p></section>}
  </main>;
}
