# Fuelmetry

iPhone・PCで使う食事・栄養管理アプリ。本人と身内15〜20人での利用を想定し、ユーザーごとに記録を分離します。Web版をVercel Hobby＋Supabase Freeで公開しています。

**本番URL:** [https://fuelmetry.vercel.app](https://fuelmetry.vercel.app)

表示名はMealWeaveからFuelmetryへ変更しました。2026年10月26日、本番URLもFuelmetry名に揃えるため、既存のVercelプロジェクトに無料ドメイン `fuelmetry.vercel.app` を追加し、所有確認が成功しました。GitHubリポジトリ名・Vercel内部プロジェクト名 `mealweave-keitaro`・Supabaseプロジェクト名は維持しています。作業フォルダ名、`NUTRILOG_`環境変数、DBの`nutrilog_`識別子も互換性のため維持しています。

**URL移行について:** 2026年10月27日、新URLでの本人ログイン・ChatGPT再接続・読取を確認し、旧ドメイン `mealweave-keitaro.vercel.app` を既存Vercelプロジェクトから削除しました。Project Domainsは `fuelmetry.vercel.app` のみで、新URLのHTTP 200と旧URLのHTTP 404（`DEPLOYMENT_NOT_FOUND`）を確認済みです。食事データとアカウントは引き続き同じSupabaseプロジェクトに保存します。他の利用者も新URLでは同じFuelmetryアカウントで再ログインし、既存のChatGPT接続を新しいMCP URL `https://fuelmetry.vercel.app/api/mcp` で作り直して接続を承認してください。本人の旧プラグイン「Fuelmetry（旧URL）」は、本人の許可を受けてアンインストール済みです。新しい「Fuelmetry」を選んで利用してください。以下の実機確認済みの記録は、特記のない限り旧URLでの移行前の確認です。

## 実装済み

- 食事の登録・編集・削除。手入力は確認画面を経由し、ChatGPTでは本人の変更方針に基づき直接登録・訂正。
- 日付・朝食／昼食／夕食／間食ごとの表示。白・黒・グレーを基調とし、栄養素のラベルと進捗バーを項目別に色分けしています。
- エネルギー、PFC、食物繊維、食塩相当量の日別集計と手動目標。目標の初期値は未設定。
- 文科省の公式データに基づく12食品、食品表示からの任意食品入力。
- ユーザー別のマイ食品。商品名・別名・1回量・栄養値・出典をWeb／ChatGPTから登録・編集でき、食事に呼び出せます。
- 日別・指定期間（最大366日）のDB取得。全履歴取得は明示的なJSON書き出し時のみ。
- 下書きは失効7日後、操作結果の食品コピーは処理7日後に自動整理。食事履歴とマイ食品は保持。
- 栄養値の不明（null）、食品・重量の推定、出典を保持。取得した追加のビタミン・ミネラルは記録に保存。
- 未記録・記録中・記録完了・食事なしを区別。過去の記録を変更すると完了状態を解除。
- SQLite永続化、JSONエクスポート、Supabase保存アダプタとSQL/RLS。
- ChatGPT用MCP（食品検索・日別読取・直接登録／訂正・任意の確認用下書き）、OAuth認可画面。

**公開状況（2026年10月27日 JST）:** Web版・Supabase DBは本番配置済み。移行前の旧URLで、本人が指定した新しいメールアドレスのアカウントとパスワードを管理画面から作成しました。新URLでも本人ログインとChatGPTの接続承認・読取を確認済みです。一般新規登録・匿名ログインは無効。旧招待先の未使用アカウントは残っており、停止は本人承認待ちです。

**メール送信の設定:** Supabaseのcustom SMTP設定を保存・有効化済みです。送信元は`Fuelmetry <fuelmetry1@gmail.com>`、SMTPは`smtp.gmail.com:587`、ユーザー名は`fuelmetry1@gmail.com`です。2026年10月26日、本番のパスワード再設定APIで受付成功し、送信元Gmailの送信済み一覧で再設定メール1通を確認、宛先での受信も本人が確認済みです。新規招待も本人が許可したテスト用アドレスへ1通送信し、受信と招待リンクから対象アカウントのパスワード設定画面への遷移を確認済みです。本人からパスワード設定完了の報告を受け、一般ユーザーとして食事画面へ進めることを実機確認しました。パスワードは本人が管理し、会話やGitには保存しません。

**ChatGPT連携の確認状況:** 移行前の旧URLでOAuth接続、食品検索、下書き作成、Web確認画面は実機確認済み。本人が保存した食事をWeb画面とChatGPTの読取で確認できています。公式ページで使われる`?prompt=`形式で、食事記録用の文章が入った通常Chatの入力欄を直接開けます。プラグインを明示選択しない新規会話からもFuelmetryの読取が呼ばれることを移行前に確認しました。個々の会話でツールが選ばれない場合は`@Fuelmetry`を選ぶ案内を残しています。2026年10月27日、新しいMCP URLでOAuth再接続に成功し、最新OAuthセッションが本人のアカウントに紐づくことをDBで確認しました。Chromeの新規会話で新しい「Fuelmetry」を選択し、`get_day(2026-10-26)`で食事4件を読み取れています。

**保存方針（2026年10月26日変更）:** 本人の依頼により、ChatGPTからの通常の食事入力はWeb確認なしの直接保存へ変更。曖昧な分量・日付・訂正対象は会話で確認し、任意の下書きツールも維持します。ChatGPT側の権限確認は独立しています。

**残作業:** 他の利用者の新URLへの再接続、新URLでの無料ChatGPTアカウント・書込操作の検証、別端末・iPhone実機での同期とE2E確認。本人の「Fuelmetry（旧URL）」プラグインのアンインストールは完了しています。

週・月集計、写真、音声、在庫・レシピ、目標の自動提案は今回の実装範囲外です。

## 食事記録の通知

ホームの「通知設定」から、ユーザーごとに毎日の通知時刻を設定できます。**初期状態は全ユーザーOFF**で、画面を開くだけでは通知の許可を求めません。時刻は日本時間で、初期表示は21:00です。「この端末で通知をオンにする」を本人が押して許可すると、次に迎える指定時刻から通知します。時刻変更だけではOFFからONになりません。

- iPhone・iPadはiOS/iPadOS 16.4以降で、Safariの共有→「ホーム画面に追加」→追加したアイコンから開き、ログインして通知をオンにします。
- AndroidのChrome、MacのChrome・Safari、WindowsのChrome・Edgeなどでも設定できます。受け取る端末ごとに許可が必要です。1人5端末まで登録でき、全端末のOFFと個別の登録解除ができます。
- 文面は「今日の食事を入力してください。」です。タップするとFuelmetryの対象日を開きます。個別の食事内容・栄養値は通知に含みません。「記録完了」「食事なし」の日は送信しません。
- ログアウト時はそのブラウザの購読を解除します。再ログイン後は再度ONにしてください。他アカウントへログインする前にも古いブラウザ購読を解除します。
- OSの通知制限・省電力・通信状況で遅延や未達があり得ます。過去日をまとめて送信しません。重複を避けるため、送信結果が不明な場合の自動再送はしません。

構成は標準Web Push（VAPID）＋Service Worker＋Supabase Cron/pg_net/Edge Functionsです。Firebaseのプロジェクト・SDKや有料通知サービスは追加していません。Chromeの内部配送はGoogleのPushサービスを使います。Vercel HobbyのCronは1日1回・時刻精度に制限があるため、毎分の対象確認はSupabase側で行い、対象がある時だけEdge Functionを呼びます。20人が毎日使う規模は既存の無料枠内を想定しています。DB容量・通信量などはアプリ全体の利用枠と共有です。

通知のDB定義は`20261026130549_push_reminders.sql`、送信関数は`fuelmetry-push-dispatch`です。VAPID秘密鍵とスケジューラー専用トークンはSupabase Vaultの`fuelmetry_push_config`に保存し、Webには公開鍵だけを返します。設定JSONのキーは`publicKey/privateKey/subject/dispatchToken/projectUrl/appUrl`です。秘密値はGitや公開環境変数に保存しません。Edgeの`verify_jwt=false`は専用Bearerトークンで関数内認証を行うためで、未認証の送信は拒否します。Web用の設定RPCは本人の通常ログインのみ許可し、ChatGPTのOAuthトークンからの変更を拒否します。

送信履歴は端末のハッシュ・日付・結果だけを保持し、7日超で削除します。食事のコピーは作りません。通知用Cronの実行ログも7日超で整理します。privateテーブルはRLS有効・直接権限なし、設定RPCは本人確認・所有者絞り込み付きのSECURITY DEFINERです。Supabase Advisorの[SECURITY DEFINER警告](https://supabase.com/docs/guides/database/database-linter?lint=0029_authenticated_security_definer_function_executable)と[RLSポリシーなしの情報](https://supabase.com/docs/guides/database/database-linter?lint=0008_rls_enabled_no_policy)は、この限定RPC経由の構成を確認済みです。

検証は`npm test`、型チェック、本番ビルド、DenoでのEdge関数の型確認、ネットワークを禁止した実暗号化＋モック送信で行っています。SQL回帰テストは使い捨てのPGliteで`node tests/run-push-reminders-sql.mjs <PGliteのindex.js>`を実行します。Vault・pg_net・Cronはそのテスト内のみスタブです。本番への実通知や本人のON操作は代行せず、端末への到達確認は本人の手動試験で行います。

手動試験は、当日が未記録または記録中の状態で、数分後の時刻を選んでONにしてください。必要なら試験後に希望時刻へ戻すかOFFにします。今日すでに通知を受け取った端末は、時刻を変更しても同日には再送しません。

**2026年10月26日:** 本番の通知画面・DB・送信関数を配置し、ユーザーの通知は全員OFF、購読端末・送信履歴は0件で引き渡します。自動テスト120件、SQL回帰、型チェック、ビルド成功。Windows Edgeの配送先は追加マイグレーション`20261026132336_push_reminders_wns.sql`で対応しています。スマートフォン幅320px・390pxの表示と本番ログイン済み画面のOFF表示を確認しました。端末での実受信試験は未実施です。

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

`tests/storage-rpc.sql`も使い捨てDB専用です。新migrationのCron設定直前までをPGliteで実行し、マイ食品のRLS、範囲取得、入力検証、7日の境界、済印保持を検証します。新機能はAPI・MCP・SQLite・Supabaseアダプタの自動テストも対象です。2026年10月26日の変更では73件と本番ビルドが成功。320px・390px幅でマイ食品の作成・編集・食事への追加と、既存の食事スナップショットの保持をブラウザ確認しました。iPhone実機の検証は含みません。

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

マイ食品は`nutrilog_my_foods`にユーザー別で保存します。Webは1回量当たりの栄養値を入力し、内部では100g当たりへ換算します。ChatGPTの`save_my_food`は100g当たりの栄養値と1回量を受け付けます。不明はnullです。保存済み食品を編集・削除しても、過去の食事のスナップショットは変わりません。標準食品カタログは引き続きコード内の共有データです。

日表示は`nutrilog_get_range`で当日の行だけを取得します。Web APIは`/api/state?date=YYYY-MM-DD`または`?start=YYYY-MM-DD&end=YYYY-MM-DD`を受け付け、両端を含む最大366日です。週・月の表示画面そのものは未実装です。

補助データの整理はSupabaseのpg_cronで毎日04:00 JSTに実行します。下書きは24時間で失効し、その7日後に削除。処理結果のJSONは成功から7日経過後にnullにします。古い操作の再送で二重登録されないよう、ユーザー・操作ID・内容のハッシュ・時刻の小さな済印は保持します。7日後の再送には「処理済み、履歴で確認」を返し、新しいIDで自動実行しません。既存処理記録には移行日から7日間の猶予を付けます。自分のCronジョブのログも7日で整理し、食事履歴・目標・マイ食品は自動削除しません。SQLiteではアクセス時に1日間隔で同じ整理をします。容量不足時の有料化や履歴削除は別途判断します。

## 本番環境と再設定手順

Supabase Free＋Vercel Hobbyを利用しています。有料プラン・追加オプションは契約していません。

- Vercel: `keitaro-fs-projects/mealweave-keitaro`、Node 24、Next.js、関数リージョン`hnd1`。公開URLは `https://fuelmetry.vercel.app`。内部プロジェクト名は維持し、旧Project Domain `mealweave-keitaro.vercel.app` は2026年10月27日に削除済みです。
- Supabase: 組織`Keitaro Fujita`、プロジェクト`MealWeave`（`sskfaeoyoymavwgydxym`）、東京リージョン。
- `001_nutrilog.sql`〜`003_mcp_direct_save.sql`は適用済み。003は直接保存のRPC許可条件を更新します。本番では専用の一時ユーザーを使ったトランザクションで登録・訂正・再送・競合・所有者分離・OAuthの操作制限を確認し、全変更をROLLBACK済みです。**作成済みDBへ001を再実行しないでください。**
- 追加migration `20261026035053_my_foods_retention_and_date_range.sql`も本番適用済み。マイ食品・範囲取得・補助データの整理を追加しました。pg_cron 1.6.4と有効な日次ジョブを確認し、整理関数の手動実行も成功。既存食事5件・処理記録9件・下書き2件は維持されています。時刻による初回の自動実行はこれからです。
- 本番環境変数はVercelに設定済み。`.env.local`はローカル確認用のままです。
- GitHub: [Keitaro-F/mealweave](https://github.com/Keitaro-F/mealweave)（private）。ローカルの`origin`を接続し、コミット履歴を保持して`main`と`codex/mealweave-production`をpush済み。既定ブランチは`main`です。
- Vercelは上記GitHubリポジトリに接続済み。本番ブランチは`main`で、以後そのブランチへのpushが本番デプロイの対象です。既存の会社関連リポジトリや他のクラウドプロジェクトは変更していません。

以下は新しい環境を再構築する際の手順です。

1. Supabase Freeプロジェクトを作成し、`001_nutrilog.sql`をSQL Editorで実行します。個人用メールアドレスとパスワードのユーザーを作成し、一般の新規登録は無効化します。パスワードはユーザー本人が設定します。
2. VercelのHobbyプロジェクトでNext.js・Node 24系を選び、Production環境に`NEXT_PUBLIC_SUPABASE_URL`と`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`をビルド前に設定します。これらはブラウザ用コードに埋め込まれるため、変更後は再デプロイが必要です。Vercelやブラウザにはservice_roleキーを設定しません。公開時は`.vercelignore`でアプリ・ビルド設定・招待機能の共通処理を含め、`.gitignore`でもDB・環境変数の除外を維持します。
3. `NUTRILOG_LOCAL_MODE=false`、`APP_URL=https://アプリのホスト名`を設定します。Supabase AuthのSite URLも同じ値にします。まずWebログインと保存・再読込・別端末同期・所有者分離を確認します。
4. 個人の食事データを入れる前に、テスト記録でmigration/RLS・競合制御を検証します。本番JWTによる操作検証は本人の初回ログイン後に実施します。

## 身内を招待する

管理者でログインし、画面上部の「ユーザー招待」から `/admin/invitations` を開きます。相手のメールアドレスを入力して送信すると、相手は招待メールのリンクから12文字以上のパスワードを設定できます。招待画面の一覧はメールの確認状況を示し、パスワード設定完了を示すものではありません。ChatGPTとの接続は各ユーザーで別途設定が必要です。

- 管理者は `supabase/functions/_shared/admin-invitations.ts` の固定ユーザーIDで限定しています。通常ユーザー、匿名ユーザー、ChatGPTのOAuthトークン、ローカルモードでは招待できません。
- Next.jsの管理者APIとSupabase Edge Function `fuelmetry-admin-invitations` の両方で本人と権限を検証します。Edge Functionの標準サーバー資格情報で招待するため、Vercelやブラウザへの管理用秘密鍵の追加は不要です。
- 入力はメールアドレスのみ受け付け、権限や戻り先は指定できません。招待リンクの戻り先は `https://fuelmetry.vercel.app/auth/password` に固定しています。
- 未確認を含め、既存アカウントへの招待は再送しません。画面の多重クリックと同一実行環境内の並列送信を防止しますが、別の実行環境からの完全同時送信をまたぐ排他制御はありません。送信結果が不明な場合は一覧と受信メールを確認し、自動再送しません。
- パスワード更新は操作ごとの独立セッションを使用し、別タブでアカウントが切り替わっても別のユーザーのパスワードを変更しません。

Edge Functionのデプロイ対象は `supabase/functions/fuelmetry-admin-invitations/index.ts` と、その相対依存である `supabase/functions/_shared/admin-invitations.ts` です。`verify_jwt=true` を有効にし、関数内でも検証を行います。Supabaseの無料枠内で利用し、新たな有料サービスは使用しません。

2026年10月26日、URL移行前に招待機能のWeb版とEdge Functionを本番へ配置しました。自動テスト102件と本番ビルドが成功し、未ログインでの管理用APIの読取・招待操作、およびEdge Functionの直接呼出が401で拒否されることを旧URLの本番で確認済みです。管理者で一覧取得・招待送信、メール受信、招待先本人のパスワード設定画面への遷移、一般ユーザーへの切替時に管理者メニュー・ユーザー一覧が消えてアクセス拒否になることを実機確認しました。375px幅でも招待フォームを表示確認済みです。本人がパスワードを設定し、一般ユーザーとして食事画面へ進めることも確認しました。新しいパスワードでのログアウト後の再ログインと、新URLでの招待先本人による操作は未検証です。

## ChatGPT連携の利用と設定

Supabase OAuth 2.1 Serverを利用します。公式案内では現在全プランの無料ベータです。モデルAPIは利用しません。ChatGPTの契約上の利用枠・クラウド無料枠は適用され、今後有料への変更が必要になった場合は本人確認まで停止します。

[Fuelmetryの初回接続ガイド](https://fuelmetry.vercel.app/connect)から、各ユーザーが自分のChatGPTアカウントに接続を作成します。名前・MCP URL・公開OAuth client ID・読取テスト文は個別にコピーでき、コピーできないブラウザーでは手動で選択できます。パスワード設定後の画面と、食事画面の「ChatGPTの使い方」から開けます。作者専用の非公開プラグインURLは共有用の導線に使用しません。

初回は[ChatGPTのプラグイン](https://chatgpt.com/plugins)で「追加」→「カスタム MCP サーバーを追加」を開き、ガイドの設定を入力します。OAuthはユーザー定義のクライアントを使い、公開client ID、クライアントシークレット空欄、token endpoint auth `none`、既定scope `openid`、OIDC無効に設定します。作成後に自分のFuelmetryアカウントで接続を承認し、新しい会話で`@Fuelmetry`を候補から選び、読取テスト文を送ります。文字列を入力するだけではプラグインの選択にはなりません。Fuelmetry側のサーバー設定だけで、各人のChatGPTが接続済みとは表示しません。

2026年10月26日、URL移行前に別の無料ChatGPTアカウントでカスタムMCP追加・OAuth接続・食事の読取に成功しました。その時点では同じFuelmetryアカウントへの従来のChatGPT接続でも読取できることを確認しました。2026年10月27日には、新しい `https://fuelmetry.vercel.app/api/mcp` で本人の接続承認とChromeの新規会話からの読取に成功しました。別の無料ChatGPTアカウントでの新URL接続・読取、無料アカウントでの書込操作、iPhone実機での接続作成は未検証で、メニューの提供状況や利用上限はChatGPT側のプラン・アカウントに依存します。追加の有料APIは使用していません。

1. Fuelmetryホームの「ChatGPTで食事を入力」で、記録用の文章が入った入力欄を直接開きます。ホームで選択している日付も文章に入ります。
2. 食事区分・食品と分量を続けて入力し、送信します。
3. ChatGPTの登録成功の返答で完了。食事履歴と日別集計に反映されます。アプリを開いて保存ボタンを押す必要はありません。
4. ツールが呼ばれない場合は、入力欄で`@Fuelmetry`を候補から選んで再度依頼します。追加の権限確認がChatGPTに表示された場合はその案内に従います。

マイ食品は「このプロテインを『いつものプロテイン』として保存して。1杯30g、栄養表示は…」のように依頼します。その後「いつものプロテイン1杯」で`search_my_foods`から本人の登録食品を探して使えます。複数候補・未登録・分量不明の場合は会話で確認します。「食べた」という入力だけでマイ食品の基準を勝手に更新しません。

`register_meal` / `update_meal`は操作ごとのUUID requestIdを必須とし、通信再送では同じキーと内容を使います。異なる食事は同じ内容でも別キーで保存できます。訂正には最新revisionを要求します。直接保存を許すのは、登録済みOAuth client_idとresource、authenticatedのaud/role、openid scopeが一致する呼出だけです。削除や目標・日付状態の変更はOAuthから拒否します。

保存前に内容を見たい場合は「下書きにして」と依頼すると`prepare_meal` / `prepare_correction`を使えます。こちらは従来どおりWeb確認URLから保存するまで食事履歴に入りません。

現行の接続設定情報（秘密情報ではありません。2026年10月27日に新URLでの本人の接続・読取を確認済み）:

- MCP URL: `https://fuelmetry.vercel.app/api/mcp`
- OAuth client ID: `282a5d58-dcf4-45bf-a47b-1ceb85cdb95f`
- Client type: Public、token endpoint auth method: `none`、PKCE S256、scope: `openid`。クライアントシークレットなし。
- 新URL用の「Fuelmetry」作成時に確認したcallback: `https://chatgpt.com/connector/oauth/vE4vdV15wf-M`。既存のPublic client IDへ追加済みです。旧接続用の `https://chatgpt.com/connector/oauth/5PEoCco15FPF` も登録には残していますが、旧MCP URLは利用できません。接続を作り直す場合は表示される値を再確認し、必要ならSupabase側のこのクライアントを更新します。
- OAuth Serverは有効、Authorization Pathは`/oauth/consent`、動的クライアント登録は無効。ES256の公開署名鍵を確認済み。
- Custom Access Token Hookは`public.nutrilog_access_token_hook`で有効になっていることを管理画面で確認済み。関数単体は本番DBで検証済み（対象clientのみresource/scope追加、通常Web claimsは不変）。本人のOAuth接続後、ChatGPTから認証付きMCPツールを呼び出して食品検索・下書き作成に成功しました。トークンそのものは取得・記載していません。

初回ガイドは、HTTPSの`APP_URL`・Supabase URLが設定され、上記の公開client IDが`MCP_OAUTH_CLIENT_IDS`に含まれる環境で接続情報を表示します。別環境へ移す場合は`src/lib/chatgpt.ts`の公開client IDと、サーバー・DB側の許可設定を揃えてください。許可リスト全体や秘密鍵をブラウザーへ渡すことはありません。

ガイドの検証では、4項目のコピー内容、コピー禁止時のエラー表示と対象文字列の自動選択、320px・375px幅での折返し、未設定環境で接続情報を出さない動作をブラウザーで確認しました。既存テスト102件と本番ビルドも成功しています。スマホ幅の検証はブラウザー上で行い、iPhone実機での操作確認とは区別しています。

以下はURL移行前の接続確認の記録です。ChatGPT側でOAuth設定の自動検出に成功し、上記クライアントIDと`openid`スコープを設定しました。追加のプロフィール取得を要求するOIDC連携は無効です。本人の依頼に基づいてFuelmetry認可画面で接続を承認し、ChatGPTへの復帰と初期4ツールの一覧表示を確認しました。直接保存版ではregister_meal/update_mealを追加した6ツールになります。通常会話での食品検索・下書き作成・Web確認URL生成と、本人アカウントによるWeb確認画面の表示まで確認済みです。保存済み食事の表示は確認できています。別端末/iPhone実機での利用は未実測です。以下は再設定時の詳細です。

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

MCPは`search_foods`、`search_my_foods`、`save_my_food`、`get_day`、`register_meal`、`update_meal`、`prepare_meal`、`prepare_correction`の8ツールを公開します。削除ツールはありません。下書きURLは不透明なUUIDで、食事文やトークンを含みません。閲覧には同じユーザーでのログインが必要で、24時間で失効します。通常のWeb APIはOAuthクライアントのトークンを拒否し、DBの書込RPCは登録済みクライアント・resource・aud・role・scopeを検査して食事の登録・訂正とマイ食品保存を許可します。

### 食品検索から登録する場合

`search_foods`の各候補には、そのまま登録用に使える`mealItem`を含めます。食品名と生・調理後の状態を照合し、実際に食べた重量と実測・推定の区分を確認してから使います。候補の重量は目安で、実際の摂取量を確定するものではありません。

食事の`foodId`には検索で確認したカタログID、または`custom`だけを指定します。カタログにない食品は`foodId: "custom"`と`customFood`をセットで送り、栄養値を100g当たりに換算します。Webで確認した出典や本人の栄養表示を使い、不明な成分は`null`のままにします。`search_foods`は未登録食品用のテンプレートも返します。マイ食品のUUIDは食品そのものを訂正するときに使い、食事登録には`search_my_foods`が返した`mealItem`を使います。

栄養値が足りない場合は、本人が検索不要と指定していなければ、ChatGPT自身のWeb検索が使える環境で保存前に調べるよう案内します。メーカー・飲食店の公式情報や文部科学省の食品成分データベースを優先し、一般食品・材料からの算出は「出典に基づく概算」として前提と換算根拠を`meal.notes`に残します。実際に確認した出典URLは`sourceUrl`に保存します。検索結果の`nutritionLookupInstructions`にもこの方針を含め、テンプレートの全項目`null`をそのまま確定しないよう案内します。

この変更はChatGPTへの検索手順の指示であり、MCPサーバーからWeb検索を実行したり、ChatGPTにない検索機能を追加したりはしません。検索できない・見つからない場合はその旨を伝え、不明の栄養素だけ`null`にします。食事の登録依頼があり食品と重量が確定していれば、その食品も食事に含めて保存します。重量は必須なので、根拠のある換算ができなければ確認が必要です。検索だけの依頼・保存待機・保存前確認は本人の指示を優先します。マイ食品の基準は明示的な依頼なしに更新せず、応答不明後の再試行では再検索値に差し替えず元の内容と`requestId`を維持します。

入力検証で止まった場合は、エラー内の項目位置・食品ID・修正案内を確認します。`INPUT_REJECTED_BEFORE_SAVE`または`writeAttempted: false`は、その呼び出しでは保存処理を実行していないことを示します。以前の試行にも保存結果不明がなければ、入力を修正し、新しい`requestId`で再送できます。以前の通信エラーや応答不明がある場合、この情報だけで過去の未保存を判断してはいけません。履歴を確認し、必要な再試行は元の内容と`requestId`で行います。

ツールの説明や入力仕様を変更した後は、サーバーを本番反映し、ChatGPTのFuelmetry接続画面で「Refresh」を実行してから新しい会話で確認します。これはOAuth接続の解除・再作成ではありません。[公式の更新手順](https://developers.openai.com/plugins/deploy/connect-chatgpt#refresh-metadata)

## データ・設計の一次資料

- [文科省 食品成分データベース](https://fooddb.mext.go.jp/)（各食品の個別URLをカタログに保存）
- [食品成分表の項目・単位・欠損表記](https://fooddb.mext.go.jp/help.html)
- [Supabase OAuth Server](https://supabase.com/docs/guides/auth/oauth-server/getting-started)
- [Supabase MCP認証](https://supabase.com/docs/guides/auth/oauth-server/mcp-authentication)
- [Supabase認証メール・SMTP制限](https://supabase.com/docs/guides/auth/auth-smtp)
- [OpenAI MCP認証](https://developers.openai.com/plugins/build/auth)

開発は親エージェントが共通契約・連携・統合を担当し、6.1 Solが画面と栄養計算、6 AstraがDB/APIと認証境界のレビューを担当しました。担当領域を分け、統合時に型チェック・実行テスト・ブラウザ確認を行います。
