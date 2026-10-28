import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { FOODS } from '@/domain/catalog';
import { summarizeMeals, todayJst } from '@/domain/nutrition';
import { validateDate, validateMealInput } from '@/domain/validation';
import { myFoodToMealItem, validateMyFoodInput } from '@/domain';
import type { Store } from '@/server/store';
import { snapshot } from '@/server/validation';

const nutritionLookupSummary = '栄養不明なら、食品表示・一致するマイ食品・カタログを確認し、不足時は利用可能なChatGPT自身のWeb検索で先に調べてください。カタログにないことと栄養不明は別です。検索不要・保存待機など本人の指示を優先します。登録依頼があり食品と分量が確定していれば、調査後も不明の栄養素はnullで含め、栄養不明だけで食品を省いたり食事を未登録にしたりしないでください。';
const nutritionLookupInstructions = '不足する栄養情報は最初の保存前にChatGPTのWeb検索機能で調べます。このMCPサーバー自体はWeb検索を実行せず、検索機能を追加するものでもありません。本人が検索不要と指定した場合は検索せず、利用できない・情報が見つからない場合はその事実を伝えてください。指定商品はメーカー、外食は店舗の公式栄養情報、一般食品は文部科学省の食品成分データベースなどの一次資料を優先し、実際に確認した食品・調理状態に合う数値とURLだけを使います。一般食品や材料から算出する場合は「出典に基づく概算」とし、採用した食品・材料・分量・調理状態と換算の根拠をmeal.notesに残してください。納豆は種類やたれの有無、味噌汁は具材・味噌量・出来上がり量を照合し、特定商品の不明値を別商品の確定値として扱わないでください。検索でも解消できず結果を大きく左右する商品・具材・分量だけを確認します。100g当たりへの換算に必要な重量を捏造せず、根拠なくmlをgと同一視しません。調査後も不明の成分はnullにし、食品と分量が確定した登録依頼はその食品も含めて保存し、不明項目を伝えます。検索だけの依頼や保存待機では保存せず、保存前確認の希望はprepareツールに従います。sourceUrlは実際に確認した出典URL、meal.notesは出典名・複数の出典URL・概算の前提・換算根拠・残った不明項目に使います。未知の数値を0で埋めたり、検索したふりや数値・URLの創作をしたりしないでください。一致するカタログ食品は返されたmealItemのまま使い、customFoodを添えません。Web調査で食事登録に補完できるのはcustom食品のper100gの6項目です。本人の表示値や一致するマイ食品の既知値は維持し、不明項目だけ補完してください。元のsourceUrlを維持し、追加の出典はmeal.notesに残します。検索で得た値をマイ食品に保存するのは本人が依頼した場合だけです。送信後の応答が不明な時は再検索値に差し替えず、元の内容・requestIdと履歴で保存結果を確認してください。';
const prewriteRejection = 'INPUT_REJECTED_BEFORE_SAVE';
const inputRecovery = 'この試行は入力検証で拒否され、保存処理を呼んでいません。以前の試行の成否は保証しません。search_foodsのIDまたはmealItemを使うか、未登録食品はfoodId="custom"とcustomFoodを指定してください。同じ操作の以前の試行にも応答不明がない場合に限り、入力を修正して新しいrequestIdを使ってください。以前の試行に応答不明があれば先に履歴を確認し、元の内容・requestIdで結果を確認してください。通信エラー・応答不明やその他の保存エラーを入力拒否とみなさないでください。';
const mealInstructions = '食事のfoodIdはsearch_foodsが返すカタログIDか文字列customだけです。食品名やIDを創作しないでください。未登録食品はfoodId=customとcustomFoodを組で指定し、栄養値は食品表示やWeb調査で確認した出典に基づき、残った不明成分はnullにします。検索結果mealItemのgは1回分の目安なので実際の分量と重量根拠に合わせてください。マイ食品のトップレベルidは編集専用UUIDで食事のfoodIdには使えません。食事にはmealItemを使います。INPUT_REJECTED_BEFORE_SAVEまたはstatus=rejectedかつwriteAttempted=falseは、この試行だけが保存前の入力検証で拒否された意味です。この明示またはSDKのInput validation errorがあり、同じ操作の以前の試行にも応答不明がない場合に限り、入力を修正して新しいrequestIdで登録できます。以前の試行の成否までは保証しません。以前の試行に応答不明があれば先に履歴を確認し、元の内容・requestIdで結果を確認してください。保存処理のエラー・通信エラー・応答不明は入力拒否とみなさず、履歴を確認し、再試行では同じ内容・requestIdを使ってください。';
function inputLabel(value: unknown) {
  const label = typeof value === 'string' ? value : String(value);
  return JSON.stringify(label.length > 120 ? `${label.slice(0, 120)}…` : label);
}
const numberOrUnknown = z.number().min(0).nullable();
const customFood = z.object({
  name: z.string().min(1).max(100).describe('未登録食品の商品名・調理状態を含む名前。'),
  per100g: z.object({ energyKcal: numberOrUnknown, proteinG: numberOrUnknown, fatG: numberOrUnknown, carbsG: numberOrUnknown, fiberG: numberOrUnknown, saltG: numberOrUnknown }).describe('可食部100g当たり。食品表示・一致する保存食品・カタログで不明なら、本人が検索不要と指定していない限り利用可能なChatGPTのWeb検索で先に調査。実際に確認した出典からの換算・概算は根拠をnotesへ。調査できない・調査後も不明の成分だけnull。根拠のない数値を作らない。'),
  sourceUrl: z.string().url().optional().describe('栄養値を確認したhttp/https出典URL。確認できない場合は省略。'),
});
const mealItemSchema = z.object({
  foodId: z.enum(['custom', ...FOODS.map(food => food.id)], {
    error: issue => `${prewriteRejection}: foodId=${inputLabel(issue.input)} はこのカタログのIDではありません。${inputRecovery}`,
  }).describe('search_foodsで返されたidをそのまま使用。食品名・推測ID・一般の成分表コード・マイ食品のUUIDは不可。未登録食品は文字列customを指定しcustomFoodを必ず添える。'),
  grams: z.number().positive().max(5000).describe('実際に食べた可食部のg。検索結果mealItemのgは1回分の目安なので依頼内容に合わせる。不明な分量は確認する。'),
  quantityBasis: z.enum(['weighed', 'estimated']).describe('実測ならweighed、本人が認めた目安・換算ならestimated。'),
  customFood: customFood.optional().describe('foodIdがcustomの時だけ必須。カタログIDでは省略する。マイ食品は検索結果mealItemのcustomFoodを使う。'),
}).superRefine((item, context) => {
  if (item.foodId === 'custom' && item.customFood === undefined) {
    context.addIssue({ code: 'custom', path: ['customFood'], message: `${prewriteRejection}: foodId="custom"にはcustomFoodが必要です。${inputRecovery}` });
  } else if (item.foodId !== 'custom' && item.customFood !== undefined) {
    context.addIssue({ code: 'custom', path: ['customFood'], message: `${prewriteRejection}: カタログ食品foodId=${JSON.stringify(item.foodId)}ではcustomFoodを省略してください。${inputRecovery}` });
  }
});
const myFoodSchema = customFood.extend({
  name: z.string().trim().min(1).max(100).describe('商品名・味などを区別できる食品名。'),
  aliases: z.array(z.string().trim().min(1).max(50)).max(10).describe('本人が指定した呼び名。例: いつものプロテイン。推測で追加しない。'),
  portionGrams: z.number().positive().max(5000).describe('1杯・1個など1回分のg。表示や本人の確認で確定した量。'),
  portionLabel: z.string().trim().min(1).max(30).describe('1回分の呼び名。例: 1杯。'),
  notes: z.string().max(1000).describe('栄養表示の出典・100gへの換算根拠など。'),
});
const mealSchema = z.object({
  date: z.string().describe('食べた日。日本時間 YYYY-MM-DD。相対日付は get_day の todayJst を基準にする。'),
  slot: z.enum(['breakfast', 'lunch', 'dinner', 'snack']),
  title: z.string().min(1).max(100),
  items: z.array(mealItemSchema).min(1).max(50).describe('検索結果のmealItemを基に実際の分量を指定。未登録食品はfoodId=customとcustomFoodの組を使用。'),
  notes: z.string().max(2000).default('').describe('出典名・複数の出典URL・100gへの換算根拠。一般食品や材料から算出した値は「出典に基づく概算」と前提を明記。検索できない理由や残った不明項目も記録。'),
  sourceText: z.string().max(4000).optional().describe('ユーザーの元の食事入力。'),
});
const response = (value: Record<string, unknown>) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }], structuredContent: value });
function validateMealBeforeWrite(raw: unknown) {
  try {
    return { ok: true as const, meal: validateMealInput(raw) };
  } catch (error) {
    const detail = error instanceof Error ? error.message : '食事データの入力形式が正しくありません。';
    const message = `${prewriteRejection}: ${detail} ${inputRecovery}`;
    return { ok: false as const, result: { ...response({ status: 'rejected', code: 'INVALID_MEAL_INPUT', writeAttempted: false, message, recovery: { scope: 'this_attempt_only', changedInput: 'new_request_id_only_if_no_unknown_previous_outcome', unknownPreviousOutcome: 'check_history_and_retry_same_input_and_request_id' } }), isError: true as const } };
  }
}
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const draftOnly = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const directWrite = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const requestIdSchema = z.string().uuid().describe('1回の保存操作ごとに新しいUUIDを生成。同じ操作の通信エラー・応答不明時の再試行では内容とともに必ず同じUUIDを再利用。別の保存や変更した内容には新しいUUIDを使う。処理済みで結果の保存期間が終了した場合は新UUIDで自動再実行せず、最新の履歴やマイ食品を確認する。');
const security = { securitySchemes: [{ type: 'oauth2', scopes: ['openid'] }] };

export function createNutriLogMcp(store: Store, appUrl: string) {
  const server = new McpServer({ name: 'Fuelmetry', version: '0.2.2' }, { instructions: nutritionLookupSummary + mealInstructions + nutritionLookupInstructions + '食事記録を支援します。『いつもの』食品はsearch_my_foodsで本人の保存食品を検索し、名前・味・別名と分量が一致する候補のmealItemを使ってください。候補が複数ある・見つからない・分量が不足する場合は質問し、勝手に選ばないでください。マイ食品の保存・訂正は本人が基準として保存するよう依頼した時だけsave_my_foodを使います。単に飲んだ・食べたという入力では保存済みの基準を書き換えません。マイ食品の保存は食事記録を増やしません。ユーザーが食事の登録・訂正を依頼したらregister_meal・update_mealで直接保存できます。アプリ内での追加確認は不要です。食品・分量・調理状態を確認し、不明値を創作しないでください。食べたgへの栄養計算はツールが行います。曖昧な日付・分量・訂正対象は質問してください。訂正前にget_dayで対象IDと最新revisionを取得してください。保存操作ごとに新しいUUIDのrequestIdを使い、通信エラーや応答不明の再試行は同じ内容・requestIdを再利用してください。同じ内容でも別の食事には別のrequestIdが必要です。成功結果のstatus=savedを受け取った場合だけ保存済みと報告し、エラーや応答不明時に保存成功を推測しないでください。再試行の成功結果は元の保存時点の結果です。現在の状態はget_dayまたはsearch_my_foodsで確認してください。処理済みで結果の保存期間（7日）が終了したエラーでは、新しいUUIDで自動再実行しないでください。保存食品はsearch_my_foods、食事はget_dayで現在の状態を確認し、結果が再取得できないことを説明してください。成功時のrecordUrlは「記録を見る」ための任意リンクで、追加確認・Web保存は不要です。版番号の競合時はget_dayまたはsearch_my_foodsで最新情報を読み直し、意図を再確認してから新しいrequestIdで訂正してください。ユーザーが保存前の確認を希望する場合はprepareツールを使います。prepareツールは下書きのみ作成するため、返されたreviewUrlを示し、Web画面で保存するまでは「保存済み」と報告しないでください。customFoodの数値はユーザー提示の栄養表示か実際に確認した出典から入力し、不足時は上記のWeb調査方針に従います。値は100g当たりに換算し、換算根拠をnotesに残します。マイ食品は食品名・味・本人指定の別名・1回分のgと呼び名・根拠のある栄養値と出典を保存し、不明栄養値はnullにします。食事への登録はmealItemのcustomFoodをその時点の値として保存するため、後でマイ食品を更新しても過去の食事は変わりません。過去の食事から再登録する時はget_dayで取得した食品・分量・customFoodを使えますが、過去のmealIdやrequestIdは使い回さず、日時と分量を確認してください。' });
  server.registerTool('search_foods', { title: '食品を探す', description: 'アプリ内の食品カタログを検索し、100g当たりの栄養・出典・登録用mealItemを返す。Web検索ではなく成分表全件でもない。該当なし・栄養不足なら返却するnutritionLookupInstructionsに従い、利用可能なChatGPTのWeb検索で先に調査する。食品IDは推測せず未登録食品にはcustomのひな形を使う。', inputSchema: { query: z.string().max(100).default('') }, annotations: readOnly, _meta: security }, async ({ query }) => {
    const q = query.trim().toLocaleLowerCase('ja');
    return response({
      foods: FOODS.filter(f => !q || [f.name, ...f.aliases].some(v => v.toLocaleLowerCase('ja').includes(q))).map(food => ({
        ...food,
        mealItem: { foodId: food.id, grams: food.portionGrams ?? 100, quantityBasis: 'estimated' },
      })),
      unit: '可食部100g',
      nutritionLookupInstructions: nutritionLookupSummary + nutritionLookupInstructions,
      customMealItemTemplate: {
        foodId: 'custom', grams: 100, quantityBasis: 'estimated',
        customFood: { name: '実際の食品名に置き換える', per100g: { energyKcal: null, proteinG: null, fatG: null, carbsG: null, fiberG: null, saltG: null } },
      },
      note: 'mealItemのgramsはカタログの1回分（なければ100g）の目安、quantityBasisはestimatedです。実際に食べた可食部gに変更し、実測ならweighedにしてください。分量が不明なら確認してください。未登録食品はcustomMealItemTemplateの食品名・g・重量根拠を実際の内容に置き換え、必ずfoodId="custom"とcustomFoodを組で指定します。カタログIDや食品名をfoodIdとして創作しないでください。ひな形のnullは初期値です。そのまま不明と確定せずnutritionLookupInstructionsに従って先に調査し、確認できた数値を100g当たりで埋め、残った不明項目だけnullにします。根拠URLがあればsourceUrl、100gへの換算根拠はmeal.notesに残します。検索だけでは何も保存しません。',
    });
  });
  server.registerTool('search_my_foods', { title: 'マイ食品を探す', description: '本人が保存した食品を名前・別名で検索。いつもの食品を記録する前やマイ食品の訂正前に使う。省略時は全件。各食品の最新revisionと1回分のmealItemを返す。複数候補や不明な分量は質問し、検索だけでは何も保存しない。', inputSchema: { query: z.string().max(100).optional() }, annotations: readOnly, _meta: security }, async ({ query }) => {
    const foods = await store.listMyFoods(query);
    return response({ foods: foods.map(food => ({ ...food, mealItem: myFoodToMealItem(food) })), nutritionLookupInstructions: nutritionLookupSummary + nutritionLookupInstructions, note: 'トップレベルidはマイ食品を編集するためのUUIDです。食事のfoodIdには指定できません。食事登録にはmealItem（foodId="custom"とcustomFood）を使ってください。mealItemは保存済みの1回分です。名前・味・別名と依頼された分量を確認し、実際のgと重量根拠に合わせてください。候補が複数ある、該当しない、分量が不明な場合は質問してください。食品を特定できた後も栄養が不足する場合はnutritionLookupInstructionsに従い調査できます。補完値は今回の食事のcustomFoodにだけ適用します。食べた記録の追加にはregister_mealを使い、マイ食品の基準は変更しません。' });
  });
  server.registerTool('save_my_food', { title: 'マイ食品を保存する', description: '本人が今後使う基準として保存・訂正を依頼した食品だけを保存。食べた・飲んだという記録だけでは使わない。新規はfoodId/revisionを両方省略し、訂正はsearch_my_foodsで特定したIDと最新revisionを両方指定。食事履歴は増えない。栄養値は表示や検証済み出典から100g当たりに換算し、不明はnull。', inputSchema: { requestId: requestIdSchema, food: myFoodSchema, foodId: z.string().uuid().optional(), revision: z.number().int().positive().optional() }, annotations: { ...directWrite, destructiveHint: true }, _meta: security }, async ({ requestId, food, foodId, revision }) => {
    if ((foodId === undefined) !== (revision === undefined)) throw new Error('マイ食品の訂正にはfoodIdと最新revisionを両方指定してください。新規保存では両方省略してください。');
    const saved = await store.saveMyFood(validateMyFoodInput(food), requestId, foodId, revision);
    return response({ status: 'saved', operation: foodId ? 'update_my_food' : 'create_my_food', requestId, food: saved, mealItem: myFoodToMealItem(saved), message: 'マイ食品を保存しました。食事履歴には追加していません。この結果は指定したrequestIdの保存時点の内容です。現在の食品はsearch_my_foodsで確認できます。' });
  });
  server.registerTool('get_day', { title: 'その日の食事を確認', description: '食事ID・版番号・日別合計を取得。訂正前に対象を特定する。', inputSchema: { date: z.string().optional() }, annotations: readOnly, _meta: security }, async ({ date }) => {
    const selected = date ? validateDate(date) : todayJst();
    const state = await store.getState(selected);
    return response({ ...state, date: selected, todayJst: todayJst(), timezone: 'Asia/Tokyo', summary: summarizeMeals(state.meals) });
  });
  server.registerTool('register_meal', { title: '食事を登録する', description: 'ユーザーが依頼した新規食事を履歴に直接保存。アプリ内の確認画面は不要。食品はsearch_foodsのmealItemまたはfoodId=customとcustomFoodを使う。栄養不明なら利用可能なChatGPTのWeb検索で先に調査し、調査後も不明の成分はnullで含める。本人が検索不要・保存待機を指定した場合は従う。明示的なINPUT_REJECTED_BEFORE_SAVE・SDKのInput validation error・writeAttempted=falseはこの試行だけ保存前の入力拒否。同じ操作の以前の試行にも応答不明がない場合に限り、入力を修正して新しいrequestIdを使う。以前の試行に応答不明があれば先に履歴と元の内容・requestIdで結果を確認する。保存エラー・通信エラー・応答不明では履歴を確認し、同じ内容とrequestIdで再試行する。成功時だけstatus=saved。', inputSchema: { requestId: requestIdSchema, meal: mealSchema }, annotations: directWrite, _meta: security }, async ({ requestId, meal }) => {
    const validation = validateMealBeforeWrite(meal);
    if (!validation.ok) return validation.result;
    const saved = await store.createMeal(validation.meal, requestId);
    return response({ status: 'saved', operation: 'create', requestId, recordUrl: `${appUrl}/?date=${saved.date}`, meal: saved, summary: summarizeMeals([saved]), message: '食事を保存しました。recordUrlは任意の閲覧用リンクです。Web画面での追加保存は不要です。この結果は指定したrequestIdの保存時点の内容です。' });
  });
  server.registerTool('update_meal', { title: '食事を訂正する', description: 'get_dayで特定したmealIdと最新revisionを指定し、変更後の食事全体で直接更新。アプリ内の確認画面は不要。再試行は同じrequestIdと内容を使用。版番号の競合時は保存されないためget_dayで再取得する。', inputSchema: { requestId: requestIdSchema, mealId: z.string().uuid(), revision: z.number().int().positive(), meal: mealSchema }, annotations: { ...directWrite, destructiveHint: true }, _meta: security }, async ({ requestId, mealId, revision, meal }) => {
    const validation = validateMealBeforeWrite(meal);
    if (!validation.ok) return validation.result;
    const saved = await store.updateMeal(mealId, validation.meal, revision, requestId);
    return response({ status: 'saved', operation: 'update', requestId, recordUrl: `${appUrl}/?date=${saved.date}`, meal: saved, summary: summarizeMeals([saved]), message: '食事を更新しました。recordUrlは任意の閲覧用リンクです。Web画面での追加保存は不要です。この結果は指定したrequestIdの保存時点の内容です。' });
  });
  async function prepare(raw: unknown, targetMealId?: string, revision?: number) {
    const validation = validateMealBeforeWrite(raw);
    if (!validation.ok) return validation.result;
    const meal = validation.meal;
    const draft = await store.createDraft(meal, targetMealId, revision);
    const previous = targetMealId ? await store.getMeal(targetMealId) : undefined;
    const items = snapshot(meal, `draft:${draft.id}`, previous ?? undefined).items;
    return response({ status: 'awaiting_user_confirmation', draftId: draft.id, expiresAt: draft.expiresAt, reviewUrl: `${appUrl}/review/${draft.id}`, meal: { ...meal, items }, summary: summarizeMeals([{ items }]), message: 'まだ食事履歴には保存されていません。リンクを開いて内容を確認し、保存ボタンを押してください。' });
  }
  server.registerTool('prepare_meal', { title: '食事の確認用下書きを作る', description: '新規食事の下書きを作成。Web確認URLを返す。食事履歴への確定保存は行わない。', inputSchema: { meal: mealSchema }, annotations: draftOnly, _meta: security }, ({ meal }) => prepare(meal));
  server.registerTool('prepare_correction', { title: '食事の訂正案を作る', description: 'get_dayで取得したmealIdとrevisionを指定。変更後の食事全体を渡す。Webで確認するまでは元の記録を変更しない。', inputSchema: { mealId: z.string().uuid(), revision: z.number().int().positive(), meal: mealSchema }, annotations: draftOnly, _meta: security }, ({ mealId, revision, meal }) => prepare(meal, mealId, revision));
  return server;
}
