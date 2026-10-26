import { ArrowUpRight, Utensils } from 'lucide-react';
import { ConnectionCopyField } from '@/client/connection-copy-field';
import {
  CHATGPT_CONNECTION_TEST_PROMPT,
  CHATGPT_PLUGINS_URL,
  FUELMETRY_PUBLIC_OAUTH_CLIENT_ID,
  MEALWEAVE_CHATGPT_URL,
} from '@/lib/chatgpt';
import { mcpConfig } from '@/mcp/auth';
import './connect.css';

export const dynamic = 'force-dynamic';

function getConfiguredServerUrl() {
  try {
    const config = mcpConfig();
    return config.clientIds.includes(FUELMETRY_PUBLIC_OAUTH_CLIENT_ID) ? config.resource : null;
  } catch {
    return null;
  }
}

export default function ConnectPage() {
  const serverUrl = getConfiguredServerUrl();

  return <main className="support-shell connection-guide">
    <div className="support-brand"><Utensils size={22} />Fuelmetry</div>
    <nav className="connection-nav" aria-label="ページ内の案内">
      <a className="support-back" href="/">← 食事の記録へ</a>
      <a className="connection-shortcut" href="#daily-use">接続済みの方：いつもの使い方へ ↓</a>
    </nav>

    <section className="support-card connection-setup" aria-labelledby="connection-title">
      <p className="connection-eyebrow">初回だけの設定</p>
      <h1 id="connection-title">ChatGPTと接続する</h1>
      <p>ご自身のChatGPTにFuelmetryを追加します。接続すると、会話から食事の確認・登録・訂正ができます。</p>
      <p className="connection-intro-note">ChatGPTとFuelmetry、それぞれご自身のアカウントを使って進めてください。</p>

      {serverUrl ? <ol className="connection-setup-steps">
        <li id="open-chatgpt-settings">
          <h2>ブラウザでChatGPTのプラグインを開く</h2>
          <p>PC・スマートフォンとも、初回設定はSafariやChromeなどでブラウザ版ChatGPTを開いて行います。</p>
          <div className="connection-browser-help">
            <p><strong>スマートフォンの場合（iPhone・Android）</strong></p>
            <p>下のURLをコピーし、SafariやChromeなどのブラウザを開いて、アドレス欄に貼り付けて移動してください。リンクをタップすると、ChatGPTアプリが開く場合があります。</p>
            <ConnectionCopyField label="ChatGPTの設定URL" value={CHATGPT_PLUGINS_URL} />
          </div>
          <a className="support-secondary" href={CHATGPT_PLUGINS_URL} target="_blank" rel="noopener noreferrer">PC：ブラウザ版のプラグイン画面を開く<ArrowUpRight size={16} /></a>
          <p>ご自身のChatGPTアカウントでログインし、プラグイン画面の「＋」→「カスタム MCP サーバーを追加」を選びます。</p>
        </li>
        <li>
          <h2>名前とサーバーURLを入力する</h2>
          <p>次の2つを、それぞれ対応する欄に貼り付けます。</p>
          <ConnectionCopyField label="表示名" value="Fuelmetry" />
          <ConnectionCopyField label="MCPサーバーURL" value={serverUrl} />
        </li>
        <li>
          <h2>認証にOAuthを選ぶ</h2>
          <p>認証方式は「OAuth」、クライアントは「ユーザー定義」を選びます。「OIDC」はOFFにして、次のIDを入力してください。</p>
          <ConnectionCopyField label="OAuthクライアントID" value={FUELMETRY_PUBLIC_OAUTH_CLIENT_ID} />
          <p className="connection-field-note">これは公開の接続用IDです。パスワードではありません。</p>
          <details className="connection-details">
            <summary>OAuthの詳しい入力値</summary>
            <p>次の設定値を確認してください。</p>
            <dl className="connection-settings-list">
              <div><dt>OAuthクライアント</dt><dd>ユーザー定義</dd></div>
              <div><dt>クライアントシークレット</dt><dd>空欄</dd></div>
              <div><dt>トークン認証方式</dt><dd>none</dd></div>
              <div><dt>デフォルトスコープ</dt><dd>openid</dd></div>
              <div><dt>OIDC</dt><dd>OFF</dd></div>
            </dl>
          </details>
        </li>
        <li>
          <h2>作成して、Fuelmetryにログインする</h2>
          <p>プラグインを作成し、「接続」を選びます。開いたFuelmetryの画面で、ご自身のメールアドレスとパスワードでログインし、接続を承認してください。</p>
          <p className="connection-field-note">パスワードはFuelmetryのログイン画面にだけ入力します。ChatGPTの会話に送る必要はありません。</p>
        </li>
        <li>
          <h2>食事記録の読み取りで確認する</h2>
          <p>次の文をコピーしてChatGPTを開きます。入力欄で <code>@Fuelmetry</code> と入力し、<strong>表示された候補を選んでから</strong>、確認文を貼り付けて送ってください。</p>
          <ConnectionCopyField label="接続の確認文" value={CHATGPT_CONNECTION_TEST_PROMPT} />
          <a className="support-primary" href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">ChatGPTを開く<ArrowUpRight size={16} /></a>
          <p className="connection-field-note">「@Fuelmetry」と文字を打つだけでは選択されません。今日の記録や「記録なし」の結果が返れば、接続を確認できます。この確認文は登録・変更を依頼しません。</p>
        </li>
      </ol> : <div className="connection-unavailable" role="status">
        <h2>接続設定の準備中です</h2>
        <p>現在、この環境ではChatGPTへの初回接続に必要な設定が整っていません。設定が完了するまでは、Fuelmetryから食事を記録してください。</p>
        <a className="support-primary" href="/">食事を手入力する<ArrowUpRight size={16} /></a>
      </div>}

      <details className="connection-details connection-troubleshooting">
        <summary>設定や接続がうまくいかないとき</summary>
        <p>追加メニューが見つからない場合は、ブラウザ版のChatGPTやPCからも確認してください。画面の表示や利用できる機能は、ChatGPTのアカウントや提供状況によって異なる場合があります。</p>
        <p>Fuelmetryが呼ばれない場合は、接続したChatGPTアカウントを使っているか確認し、<code>@Fuelmetry</code> の候補を選び直してください。{serverUrl && 'OAuthの入力欄がある場合は、手順3の詳しい入力値も確認します。'}</p>
        <p>ログインや接続でエラーが続く場合は、表示されたエラーメッセージを添えて管理者にお問い合わせください。パスワードは送らないでください。</p>
        {serverUrl && <a className="support-secondary" href="#open-chatgpt-settings">手順1のURLコピーに戻る</a>}
      </details>
    </section>

    <section className="support-card connection-daily" id="daily-use" aria-labelledby="daily-use-title">
      <p className="connection-eyebrow">接続後はこちら</p>
      <h2 id="daily-use-title">いつもの使い方</h2>
      <p>食べたものを送ると、食品・分量を整理してFuelmetryに登録します。</p>
      <div className="support-actions connect-actions">
        <a className="support-primary" href={MEALWEAVE_CHATGPT_URL} target="_blank" rel="noopener noreferrer">ChatGPTで食事を入力<ArrowUpRight size={16} /></a>
        <a className="support-secondary" href="/">手入力する</a>
      </div>
      <ol className="connect-steps">
        <li><strong>ChatGPTを開く</strong><p>上のボタンから入力欄を開けます。ChatGPTから始める場合は、<code>@Fuelmetry</code> と入力し、表示された候補を選んでください。</p></li>
        <li><strong>食べたものを続けて送る</strong><p>例えば「今日の朝食、バナナ1本と牛乳200g」。分量や日付などが曖昧な場合は、ChatGPTから確認します。</p></li>
        <li><strong>登録結果を確認する</strong><p>ChatGPTが「登録済み」と返したら完了です。食事履歴と栄養集計に反映され、あとから訂正できます。</p></li>
      </ol>
      <div className="connect-save-note"><strong>登録はChatGPT内で完了します。</strong><p>Fuelmetryで保存ボタンを押す必要はありません。ChatGPT側の権限確認が表示される場合は、その案内に従ってください。「下書き」と依頼した場合は、確認リンクから保存できます。</p></div>
      <details className="connection-details connection-my-foods">
        <summary>「いつもの食品」を登録する</summary>
        <p>「このプロテインをマイ食品に保存して。1杯30gで、栄養表示は…」のように商品名・分量・栄養値を送ります。次からは「いつものプロテイン1杯」で保存済みの食品を検索して使えます。候補が複数あるときは確認します。</p>
        <p>マイ食品の登録だけでは食事記録は増えません。Web画面上部の「マイ食品」からも登録・編集できます。</p>
      </details>
      <small>同じFuelmetryアカウントのiPhoneとPCで記録を共有できます。追加の有料モデルAPIは使用していません。</small>
    </section>
  </main>;
}
