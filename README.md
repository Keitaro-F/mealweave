# MealWeave

iPhone・PCで使う個人用の食事・栄養管理アプリ。Web初期版をVercel Hobby＋Supabase Freeで公開済みです。

**本番URL:** https://mealweave-keitaro.vercel.app

名称はMealWeaveへ変更しました。作業フォルダ名、`NUTRILOG_`環境変数、DBの`nutrilog_`識別子は互換性のため維持しています。

## 実装済み

- 食事の登録・編集・削除。手入力は確認画面を経由し、ChatGPTでは本人の変更方針に基づき直接登録・訂正。
- 日付・朝食／昼食／夕食／間食ごとの表示。白・黒・グレーを基調とし、栄養素のラベルと進捗バーを項目別に色分けしています。
- エネルギー、PFC、食物繊維、食塩相当量の日別集計と手動目標。目標の初期値は未設定。
- 文科省の公式データに基づく12食品、食品表示からの任意食品入力。
- 栄養値の不明（null）、食品・重量の推定、出典を保持。取得した追加のビタミン・ミネラルは記録に保存。
- 未記録・記録中・記録完了・食事なしを区別。過去の記録を変更すると完了状態を解除。
- SQLite永続化、JSONエクスポート、Supabase保存アダプタとSQL/RLS。
- ChatGPT用MCP（食品検索・日別読取・直接登録／訂正・任意の確認用下書き）、OAuth認可画面。

**公開状況（2026年10月26日 JST）:** Web版・Supabase DBは本番配置済み。本人が指定した新しいメールアドレスで、管理画面からアカウントとパスワードを作成し、本人ログインとChatGPTの接続承認まで確認済みです。一般新規登録・匿名ログインは無効。旧招待先の未使用アカウントは残っており、停止は本人承認待ちです。

**メール送信の制限:** 現在はSupabase標準SMTPを使用しており、組織のTeamメンバー以外へは認証メールを送れません。現在のアプリ用アドレスへのパスワード再設定メールは未対応です。一般宛先への送信には別途custom SMTPの設定が必要です。パスワードは本人が管理し、会話やGitには保存しません。

**ChatGPT連携の確認状況:** OAuth接続、食品検索、下書き作成、Web確認画面は実機確認済み。本人が保存した食事をWeb画面とChatGPTの読取で確認できています。公式ページで使われる`?prompt=`形式で、食事記録用の文章が入った通常Chatの入力欄を直接開けます。プラグインを明示選択しない新規会話からもMealWeaveの読取が呼ばれることを確認しました。個々の会話でツールが選ばれない場合は`@MealWeave`を選ぶ案内を残しています。

**保存方針（2026年10月26日変更）:** 本人の依頼により、ChatGPTからの通常の食事入力はWeb確認なしの直接保存へ変更。曖昧な分量・日付・訂正対象は会話で確認し、任意の下書きツールも維持します。ChatGPT側の権限確認は独立しています。

**残作業:** 別端末・iPhone実機での同期とE2E確認。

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

認証境界・栄養計算・保存・MCPの自動テストがあります。直接保存の追加では、即時保存、同じrequestIdの再送、内容の異なる再送の拒否、同内容の別食事、訂正の版競合、所有者分離、不明栄養値と任意下書きの維持を検証します。`tests/direct-save-rpc.sql`は**使い捨てのローカルPostgreSQL専用**で、001〜003を適用し、OAuthクライアント・resource・aud・role・scopeの検査、他ユーザーへのアクセス拒否、直接テーブル書込拒否、delete/goals/day拒否を確認できます。本番では実行しないでください。

既存の正規Web JWTのaud両形式、OAuthトークンのWeb API拒否、RLS、再送・版競合のチェックは維持しています。通常のPC表示と幅390px・320px、食事の編集・保存・再読込、未記録日の表示、目標フォームを確認していますが、iPhone実機は未検証です。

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
- `001_nutrilog.sql`〜`003_mcp_direct_save.sql`は適用済み。003は直接保存のRPC許可条件を更新します。本番では専用の一時ユーザーを使ったトランザクションで登録・訂正・再送・競合・所有者分離・OAuthの操作制限を確認し、全変更をROLLBACK済みです。**作成済みDBへ001を再実行しないでください。**
- 本番環境変数はVercelに設定済み。`.env.local`はローカル確認用のままです。
- GitHub: [Keitaro-F/mealweave](https://github.com/Keitaro-F/mealweave)（private）。ローカルの`origin`を接続し、コミット履歴を保持して`main`と`codex/mealweave-production`をpush済み。既定ブランチは`main`です。
- Vercelは上記GitHubリポジトリに接続済み。本番ブランチは`main`で、以後そのブランチへのpushが本番デプロイの対象です。既存の会社関連リポジトリや他のクラウドプロジェクトは変更していません。

以下は新しい環境を再構築する際の手順です。

1. Supabase Freeプロジェクトを作成し、`001_nutrilog.sql`をSQL Editorで実行します。個人用メールアドレスとパスワードのユーザーを作成し、一般の新規登録は無効化します。パスワードはユーザー本人が設定します。
2. VercelのHobbyプロジェクトでNext.js・Node 24系を選び、Production環境に`NEXT_PUBLIC_SUPABASE_URL`と`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`をビルド前に設定します。これらはブラウザ用コードに埋め込まれるため、変更後は再デプロイが必要です。service_roleキーは使用しません。CLI公開では`.vercelignore`でアプリとビルド設定だけをアップロードし、Git経由では`.gitignore`によるDB・環境変数の除外を維持します。
3. `NUTRILOG_LOCAL_MODE=false`、`APP_URL=https://アプリのホスト名`を設定します。Supabase AuthのSite URLも同じ値にします。まずWebログインと保存・再読込・別端末同期・所有者分離を確認します。
4. 個人の食事データを入れる前に、テスト記録でmigration/RLS・競合制御を検証します。本番JWTによる操作検証は本人の初回ログイン後に実施します。

## ChatGPT連携の利用と設定

Supabase OAuth 2.1 Serverを利用します。公式案内では現在全プランの無料ベータです。モデルAPIは利用しません。ChatGPTの契約上の利用枠・クラウド無料枠は適用され、今後有料への変更が必要になった場合は本人確認まで停止します。

[ChatGPTのMealWeave接続ページ](https://chatgpt.com/plugins/plugin_asdk_app_6ade918ccaa48191a2259f9c5e2e1aba)で接続済みです。追加の有料APIは使用していません。

1. MealWeaveホームの「ChatGPTで食事を入力」で、記録用の文章が入った入力欄を直接開きます。ホームで選択している日付も文章に入ります。
2. 食事区分・食品と分量を続けて入力し、送信します。
3. ChatGPTの登録成功の返答で完了。食事履歴と日別集計に反映されます。アプリを開いて保存ボタンを押す必要はありません。
4. ツールが呼ばれない場合は、入力欄で`@MealWeave`を候補から選んで再度依頼します。追加の権限確認がChatGPTに表示された場合はその案内に従います。

`register_meal` / `update_meal`は操作ごとのUUID requestIdを必須とし、通信再送では同じキーと内容を使います。異なる食事は同じ内容でも別キーで保存できます。訂正には最新revisionを要求します。直接保存を許すのは、登録済みOAuth client_idとresource、authenticatedのaud/role、openid scopeが一致する呼出だけです。削除や目標・日付状態の変更はOAuthから拒否します。

保存前に内容を見たい場合は「下書きにして」と依頼すると`prepare_meal` / `prepare_correction`を使えます。こちらは従来どおりWeb確認URLから保存するまで食事履歴に入りません。

接続済みの設定情報（秘密情報ではありません）:

- MCP URL: `https://mealweave-keitaro.vercel.app/api/mcp`
- OAuth client ID: `282a5d58-dcf4-45bf-a47b-1ceb85cdb95f`
- Client type: Public、token endpoint auth method: `none`、PKCE S256、scope: `openid`。クライアントシークレットなし。
- 接続時にChatGPTの作成フォームで確認したcallback: `https://chatgpt.com/connector/oauth/5PEoCco15FPF`。接続を作り直す場合は表示される値を再確認し、必要ならSupabase側のこのクライアントを更新します。
- OAuth Serverは有効、Authorization Pathは`/oauth/consent`、動的クライアント登録は無効。ES256の公開署名鍵を確認済み。
- Custom Access Token Hookは`public.nutrilog_access_token_hook`で有効になっていることを管理画面で確認済み。関数単体は本番DBで検証済み（対象clientのみresource/scope追加、通常Web claimsは不変）。本人のOAuth接続後、ChatGPTから認証付きMCPツールを呼び出して食品検索・下書き作成に成功しました。トークンそのものは取得・記載していません。

ChatGPT側でOAuth設定の自動検出に成功し、上記クライアントIDと`openid`スコープを設定しました。追加のプロフィール取得を要求するOIDC連携は無効です。本人の依頼に基づいてMealWeave認可画面で接続を承認し、ChatGPTへの復帰と初期4ツールの一覧表示を確認しました。直接保存版ではregister_meal/update_mealを追加した6ツールになります。通常会話での食品検索・下書き作成・Web確認URL生成と、本人アカウントによるWeb確認画面の表示まで確認済みです。保存済み食事の表示は確認できています。別端末/iPhone実機での利用は未実測です。以下は再設定時の詳細です。

1. SupabaseでOAuth Serverを有効化し、非対称JWT署名（ES256/RS256）を使用。Authorization Pathを `/oauth/consent` にします。
2. ChatGPTのカスタムMCP接続で表示される正確なリダイレクトURIを確認し、Supabaseに専用OAuthクライアントを登録します。MCP URLは `APP_URL/api/mcp`。自動登録の無条件許可は不要です。
3. `002_mcp_resource_hook.sql`を実行し、登録したクライアントIDを管理者として設定します（下記の値は実際の登録値に置き換える）。

```sql
insert into public.nutrilog_mcp_clients (client_id, resource)
values ('登録したクライアントID', 'https://アプリのホスト名/api/mcp');
```

4. SupabaseのCustom Access Token Hookに `public.nutrilog_access_token_hook`を設定します。対象クライアントのJWTだけに署名済みの`resource`と`scope`を追加し、Supabase標準の`aud=authenticated`を維持します。
5. ホスティングに`MCP_OAUTH_CLIENT_IDS=登録したクライアントID`を設定。ChatGPT側にOAuthクライアント情報を設定し、`openid`で認可します。認証情報を会話やGitに貼り付けないでください。
6. `003_mcp_direct_save.sql`を適用し、`/.well-known/oauth-protected-resource/api/mcp`による発見、OAuth認可、食品検索、直接登録・訂正、任意の下書きからのWeb保存を確認します。iPhoneでの利用可否も実アカウントで確認します。

MCPは`search_foods`、`get_day`、`register_meal`、`update_meal`、`prepare_meal`、`prepare_correction`の6ツールを公開し、ChatGPT側の更新後の一覧でも確認済みです。削除ツールはありません。下書きURLは不透明なUUIDで、食事文やトークンを含みません。閲覧には同じユーザーでのログインが必要で、24時間で失効します。通常のWeb APIはOAuthクライアントのトークンを拒否し、DBの書込RPCは登録済みクライアント・resource・aud・role・scopeを検査して登録・訂正だけを許可します。

## データ・設計の一次資料

- [文科省 食品成分データベース](https://fooddb.mext.go.jp/)（各食品の個別URLをカタログに保存）
- [食品成分表の項目・単位・欠損表記](https://fooddb.mext.go.jp/help.html)
- [Supabase OAuth Server](https://supabase.com/docs/guides/auth/oauth-server/getting-started)
- [Supabase MCP認証](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication)
- [Supabase認証メール・SMTP制限](https://supabase.com/docs/guides/auth/auth-smtp)
- [OpenAI MCP認証](https://developers.openai.com/plugins/build/auth)

開発は親エージェントが共通契約・連携・統合を担当し、6.1 Solが画面と栄養計算、6 AstraがDB/APIと認証境界のレビューを担当しました。担当領域を分け、統合時に型チェック・実行テスト・ブラウザ確認を行います。
