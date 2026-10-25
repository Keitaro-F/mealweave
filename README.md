# MealWeave

iPhone・PCで使う個人用の食事・栄養管理アプリ。Web初期版をVercel Hobby＋Supabase Freeで公開済みです。

**本番URL:** https://mealweave-keitaro.vercel.app

名称はMealWeaveへ変更しました。作業フォルダ名、`NUTRILOG_`環境変数、DBの`nutrilog_`識別子は互換性のため維持しています。

## 実装済み

- 食事の登録・編集・削除。登録と編集は必ず確認画面を経由。
- 日付・朝食／昼食／夕食／間食ごとの表示。
- エネルギー、PFC、食物繊維、食塩相当量の日別集計と手動目標。目標の初期値は未設定。
- 文科省の公式データに基づく12食品、食品表示からの任意食品入力。
- 栄養値の不明（null）、食品・重量の推定、出典を保持。取得した追加のビタミン・ミネラルは記録に保存。
- 未記録・記録中・記録完了・食事なしを区別。過去の記録を変更すると完了状態を解除。
- SQLite永続化、JSONエクスポート、Supabase保存アダプタとSQL/RLS。
- ChatGPT用MCP（食品検索・日別読取・新規／訂正の下書き）、OAuth認可画面、Web確認リンク。

**公開状況（2026年10月26日 JST）:** Web版・Supabase DBは本番配置済み。本人が指定した新しいメールアドレスで、管理画面からアカウントとパスワードを作成済みです。一般新規登録・匿名ログインは無効。旧招待先の未使用アカウントは残っており、停止は本人承認待ちです。

**メール送信の制限:** 現在はSupabase標準SMTPを使用しており、組織のTeamメンバー以外へは認証メールを送れません。現在のアプリ用アドレスへのパスワード再設定メールは未対応です。一般宛先への送信には別途custom SMTPの設定が必要です。パスワードは本人が管理し、会話やGitには保存しません。

**残作業:** 本人ログイン後の食事登録・再読込・iPhone同期、ChatGPTのOAuth接続承認、自然言語→下書き→Web確認保存の実機E2E確認。OAuthクライアント・許可リストは作成済みで、ChatGPT側のOAuth自動検出とMealWeave認可画面への遷移を確認しました。本人のログインと接続承認を待っています。

通知、週・月集計、写真、音声、在庫・レシピ、目標の自動提案は今回の実装範囲外です。

## ローカルで起動

Node.js 24系を利用します。SQLiteはNode組み込みの実験的モジュールです。

```sh
npm ci
cp .env.example .env.local
npm run dev
```

`http://127.0.0.1:3000` を開きます。ローカルモードはループバック接続のみ・developmentのみ利用可能です。自宅PCを停止すると利用できず、iPhoneや外出先への共有はありません。

データは `data/nutrilog.sqlite`（`NUTRILOG_DB_PATH`で変更可）に保存されます。再起動しても残ります。データ、環境変数、認証情報はGit対象外です。バックアップは画面右上のエクスポートで取得できます。JSONの復元UIは未実装です。

```sh
npm test
npm run typecheck
npm run build
```

自動テスト36件、型チェック、Vercel上の本番ビルドを確認済みです。DBの2つのmigrationは隔離したPGlite（PostgreSQL）環境で適用し、所有者分離・書込権限・再送・版競合・OAuth制限など15項目を検証しました。本番では全表RLS・所有者別SELECT・直接書込禁止・公開RPCの権限と定義を監査済み。未ログインのWeb APIは401、MCPも401とOAuth案内を返すことを確認しています。本番DBではロールバック付きの統合テスト24項目も成功し、所有者分離・RPC再送・版競合・日付変更・OAuthのdraft限定権限を確認しました。テスト用ユーザーと記録は残っていません。実ユーザーJWTでのログイン・保存・OAuth連携は本人操作後に確認します。画面はPCと幅390pxで確認していますが、iPhone実機は未検証です。

`npm run start` はproductionモードです。認証未設定では記録APIを拒否します。ローカル確認には `npm run dev` を使ってください。

## 構成

| 場所 | 責務 |
|---|---|
| `src/components/nutrilog-app.tsx`、`src/app/globals.css` | レスポンシブ画面・確認フロー |
| `src/domain/` | 型、検証、公式食品カタログ、栄養計算 |
| `src/server/` | SQLite/Supabase保存、認証、競合・再送制御 |
| `src/app/api/` | Web用API、下書き確認、MCP |
| `src/mcp/` | MCPツール、OAuthトークン検証 |
| `src/client/` | ログイン、OAuth認可、ChatGPT下書き確認 |
| `supabase/migrations/` | DB定義、RLS、OAuth用フック |
| `tests/` | 計算、欠損、履歴、認証境界、MCPのテスト |

Next.js App Router・React・TypeScriptを使用。初期画面は通常のCSSと軽量なアイコンで構成しています。AI推論APIを呼ぶコードはありません。

## 計算・保存ルール

食品カタログの栄養値は可食部100g当たり。重量に比例して計算し、エネルギーは公式掲載値を使います。生・焼き等を別食品として扱い、重量を自動変換しません。個数に対する重量の目安はアプリ側の推定として表示します。牛乳もg入力です。mLからの換算をAIに任せる場合は換算根拠を確認します。

未知の値は0に変換しません。部分的に既知の合計には不明を含むことを表示します。公式値は実際に食べた食事の実測値を保証しません。追加微量栄養素は取得できた範囲を保存していますが、初期画面での集計対象にはしていません。

記録時の食品名・栄養値・出典をスナップショットとして保存します。変更しない食品は過去の値を維持します。食品や重量を変更すると、その食品を現在のカタログで再計算します。訂正は版番号をチェックし、通信再送は操作IDで重複登録を防ぎます。削除は確認ダイアログ後に行われ、復元機能はありません。

## 本番環境と再設定手順

Supabase Free＋Vercel Hobbyを利用しています。有料プラン・追加オプションは契約していません。

- Vercel: `keitaro-fs-projects/mealweave-keitaro`、Node 24、Next.js、関数リージョン`hnd1`。
- Supabase: 組織`Keitaro Fujita`、新規プロジェクト`MealWeave`（`sskfaeoyoymavwgydxym`）、東京リージョン。
- `001_nutrilog.sql`と`002_mcp_resource_hook.sql`は適用済み。**作成済みDBへ001を再実行しないでください。**
- 本番環境変数はVercelに設定済み。`.env.local`はローカル確認用のままです。
- GitHub: [Keitaro-F/mealweave](https://github.com/Keitaro-F/mealweave)（private）。ローカルの`origin`を接続し、コミット履歴を保持して`main`と`codex/mealweave-production`をpush済み。既定ブランチは`main`です。
- Vercelは上記GitHubリポジトリに接続済み。本番ブランチは`main`で、以後そのブランチへのpushが本番デプロイの対象です。既存の会社関連リポジトリや他のクラウドプロジェクトは変更していません。

以下は新しい環境を再構築する際の手順です。

1. Supabase Freeプロジェクトを作成し、`001_nutrilog.sql`をSQL Editorで実行します。個人用メールアドレスとパスワードのユーザーを作成し、一般の新規登録は無効化します。パスワードはユーザー本人が設定します。
2. VercelのHobbyプロジェクトでNext.js・Node 24系を選び、Production環境に`NEXT_PUBLIC_SUPABASE_URL`と`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`をビルド前に設定します。これらはブラウザ用コードに埋め込まれるため、変更後は再デプロイが必要です。service_roleキーは使用しません。CLI公開では`.vercelignore`でアプリとビルド設定だけをアップロードし、Git経由では`.gitignore`によるDB・環境変数の除外を維持します。
3. `NUTRILOG_LOCAL_MODE=false`、`APP_URL=https://アプリのホスト名`を設定します。Supabase AuthのSite URLも同じ値にします。まずWebログインと保存・再読込・別端末同期・所有者分離を確認します。
4. 個人の食事データを入れる前に、テスト記録でmigration/RLS・競合制御を検証します。本番JWTによる操作検証は本人の初回ログイン後に実施します。

## ChatGPT連携の設定と残りの接続手順

Supabase OAuth 2.1 Serverを利用します。公式案内では現在全プランの無料ベータです。モデルAPIは利用しません。ChatGPTの契約上の利用枠・クラウド無料枠は適用され、今後有料への変更が必要になった場合は本人確認まで停止します。

準備済みの接続情報（秘密情報ではありません）:

- MCP URL: `https://mealweave-keitaro.vercel.app/api/mcp`
- OAuth client ID: `282a5d58-dcf4-45bf-a47b-1ceb85cdb95f`
- Client type: Public、token endpoint auth method: `none`、PKCE S256、scope: `openid`。クライアントシークレットなし。
- 現在ChatGPTの作成フォームに表示されたcallback: `https://chatgpt.com/connector/oauth/5PEoCco15FPF`。フォームを作り直す場合は表示される値を再確認し、必要ならSupabase側のこのクライアントを更新します。
- OAuth Serverは有効、Authorization Pathは`/oauth/consent`、動的クライアント登録は無効。ES256の公開署名鍵を確認済み。
- Custom Access Token Hookは`public.nutrilog_access_token_hook`で有効になっていることを管理画面で確認済み。関数単体は本番DBで検証済み（対象clientのみresource/scope追加、通常Web claimsは不変）。実際の発行トークンの確認は本人のOAuth接続承認後に行います。

ChatGPT側でOAuth設定の自動検出に成功し、上記クライアントIDと`openid`スコープを設定しました。追加のプロフィール取得を要求するOIDC連携は無効です。MealWeave認可画面への遷移を確認しましたが、本人のログインと接続承認が残っています。認可リクエストが期限切れの場合はChatGPTから接続をやり直します。以下は設定の詳細です。

1. SupabaseでOAuth Serverを有効化し、非対称JWT署名（ES256/RS256）を使用。Authorization Pathを `/oauth/consent` にします。
2. ChatGPTのカスタムMCP接続で表示される正確なリダイレクトURIを確認し、Supabaseに専用OAuthクライアントを登録します。MCP URLは `APP_URL/api/mcp`。自動登録の無条件許可は不要です。
3. `002_mcp_resource_hook.sql`を実行し、登録したクライアントIDを管理者として設定します（下記の値は実際の登録値に置き換える）。

```sql
insert into public.nutrilog_mcp_clients (client_id, resource)
values ('登録したクライアントID', 'https://アプリのホスト名/api/mcp');
```

4. SupabaseのCustom Access Token Hookに `public.nutrilog_access_token_hook`を設定します。対象クライアントのJWTだけに署名済みの`resource`と`scope`を追加し、Supabase標準の`aud=authenticated`を維持します。
5. ホスティングに`MCP_OAUTH_CLIENT_IDS=登録したクライアントID`を設定。ChatGPT側にOAuthクライアント情報を設定し、`openid`で認可します。認証情報を会話やGitに貼り付けないでください。
6. `/.well-known/oauth-protected-resource/api/mcp`による発見、OAuth認可、食品検索、下書き作成、Web保存を端から端まで確認します。iPhoneでの利用可否も実アカウントで確認します。

MCPは`search_foods`、`get_day`、`prepare_meal`、`prepare_correction`だけを公開します。確定保存・削除ツールはありません。下書きURLは不透明なUUIDで、食事文やトークンを含みません。閲覧には同じユーザーでのログインが必要で、24時間で失効します。通常のWeb APIおよびDBの確定書込RPCはOAuthクライアントのトークンを拒否します。

## データ・設計の一次資料

- [文科省 食品成分データベース](https://fooddb.mext.go.jp/)（各食品の個別URLをカタログに保存）
- [食品成分表の項目・単位・欠損表記](https://fooddb.mext.go.jp/help.html)
- [Supabase OAuth Server](https://supabase.com/docs/guides/auth/oauth-server/getting-started)
- [Supabase MCP認証](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication)
- [Supabase認証メール・SMTP制限](https://supabase.com/docs/guides/auth/auth-smtp)
- [OpenAI MCP認証](https://developers.openai.com/plugins/build/auth)

開発は親エージェントが共通契約・連携・統合を担当し、6.1 Solが画面と栄養計算、6 AstraがDB/APIと認証境界のレビューを担当しました。担当領域を分け、統合時に型チェック・実行テスト・ブラウザ確認を行います。
