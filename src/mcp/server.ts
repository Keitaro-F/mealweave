import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { FOODS } from '@/domain/catalog';
import { summarizeMeals, todayJst } from '@/domain/nutrition';
import { validateDate, validateMealInput } from '@/domain/validation';
import { myFoodToMealItem, validateMyFoodInput } from '@/domain';
import type { Store } from '@/server/store';
import { snapshot } from '@/server/validation';

const numberOrUnknown = z.number().min(0).nullable();
const customFood = z.object({
  name: z.string().min(1).max(100),
  per100g: z.object({ energyKcal: numberOrUnknown, proteinG: numberOrUnknown, fatG: numberOrUnknown, carbsG: numberOrUnknown, fiberG: numberOrUnknown, saltG: numberOrUnknown }),
  sourceUrl: z.string().url().optional(),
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
  items: z.array(z.object({ foodId: z.string(), grams: z.number().positive().max(5000), quantityBasis: z.enum(['weighed', 'estimated']), customFood: customFood.optional() })).min(1).max(50),
  notes: z.string().max(2000).default(''),
  sourceText: z.string().max(4000).optional().describe('ユーザーの元の食事入力。'),
});
const response = (value: Record<string, unknown>) => ({ content: [{ type: 'text' as const, text: JSON.stringify(value) }], structuredContent: value });
const readOnly = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const draftOnly = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const directWrite = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const requestIdSchema = z.string().uuid().describe('1回の保存操作ごとに新しいUUIDを生成。同じ操作の通信エラー・応答不明時の再試行では内容とともに必ず同じUUIDを再利用。別の保存や変更した内容には新しいUUIDを使う。処理済みで結果の保存期間が終了した場合は新UUIDで自動再実行せず、最新の履歴やマイ食品を確認する。');
const security = { securitySchemes: [{ type: 'oauth2', scopes: ['openid'] }] };

export function createNutriLogMcp(store: Store, appUrl: string) {
  const server = new McpServer({ name: 'MealWeave', version: '0.2.0' }, { instructions: '食事記録を支援します。『いつもの』食品はsearch_my_foodsで本人の保存食品を検索し、名前・味・別名と分量が一致する候補のmealItemを使ってください。候補が複数ある・見つからない・分量が不足する場合は質問し、勝手に選ばないでください。マイ食品の保存・訂正は本人が基準として保存するよう依頼した時だけsave_my_foodを使います。単に飲んだ・食べたという入力では保存済みの基準を書き換えません。マイ食品の保存は食事記録を増やしません。ユーザーが食事の登録・訂正を依頼したらregister_meal・update_mealで直接保存できます。アプリ内での追加確認は不要です。食品・分量・調理状態を確認し、不明値を創作しないでください。栄養計算はツールが行います。曖昧な日付・分量・訂正対象は質問してください。訂正前にget_dayで対象IDと最新revisionを取得してください。保存操作ごとに新しいUUIDのrequestIdを使い、通信エラーや応答不明の再試行は同じ内容・requestIdを再利用してください。同じ内容でも別の食事には別のrequestIdが必要です。成功結果のstatus=savedを受け取った場合だけ保存済みと報告し、エラーや応答不明時に保存成功を推測しないでください。再試行の成功結果は元の保存時点の結果です。現在の状態はget_dayまたはsearch_my_foodsで確認してください。処理済みで結果の保存期間（7日）が終了したエラーでは、新しいUUIDで自動再実行しないでください。保存食品はsearch_my_foods、食事はget_dayで現在の状態を確認し、結果が再取得できないことを説明してください。成功時のrecordUrlは「記録を見る」ための任意リンクで、追加確認・Web保存は不要です。版番号の競合時はget_dayまたはsearch_my_foodsで最新情報を読み直し、意図を再確認してから新しいrequestIdで訂正してください。ユーザーが保存前の確認を希望する場合はprepareツールを使います。prepareツールは下書きのみ作成するため、返されたreviewUrlを示し、Web画面で保存するまでは「保存済み」と報告しないでください。customFoodの数値はユーザー提示の栄養表示か検証済み出典からのみ入力し、不明はnullにします。値は100g当たりに換算し、換算根拠をnotesに残します。マイ食品は食品名・味・本人指定の別名・1回分のgと呼び名・根拠のある栄養値と出典を保存し、不明栄養値はnullにします。食事への登録はmealItemのcustomFoodをその時点の値として保存するため、後でマイ食品を更新しても過去の食事は変わりません。過去の食事から再登録する時はget_dayで取得した食品・分量・customFoodを使えますが、過去のmealIdやrequestIdは使い回さず、日時と分量を確認してください。' });
  server.registerTool('search_foods', { title: '食品を探す', description: '公式成分表から採用した食品と100g当たりの栄養、出典を検索。生・調理後を区別。', inputSchema: { query: z.string().max(100).default('') }, annotations: readOnly, _meta: security }, async ({ query }) => {
    const q = query.trim().toLocaleLowerCase('ja');
    return response({ foods: FOODS.filter(f => !q || [f.name, ...f.aliases].some(v => v.toLocaleLowerCase('ja').includes(q))), unit: '可食部100g', note: '未登録の食品はcustomFoodを使用し、根拠のない数値はnullにしてください。' });
  });
  server.registerTool('search_my_foods', { title: 'マイ食品を探す', description: '本人が保存した食品を名前・別名で検索。いつもの食品を記録する前やマイ食品の訂正前に使う。省略時は全件。各食品の最新revisionと1回分のmealItemを返す。複数候補や不明な分量は質問し、検索だけでは何も保存しない。', inputSchema: { query: z.string().max(100).optional() }, annotations: readOnly, _meta: security }, async ({ query }) => {
    const foods = await store.listMyFoods(query);
    return response({ foods: foods.map(food => ({ ...food, mealItem: myFoodToMealItem(food) })), note: 'mealItemは保存済みの1回分です。名前・味・別名と依頼された分量を確認してから食事登録に使ってください。候補が複数ある、該当しない、分量が不明な場合は質問してください。食べた記録の追加にはregister_mealを使い、マイ食品の基準は変更しません。' });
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
  server.registerTool('register_meal', { title: '食事を登録する', description: 'ユーザーが依頼した新規食事を履歴に直接保存。アプリ内の確認画面は不要。requestIdは操作ごとのUUIDで、同じ操作の再試行では必ず再利用する。成功時だけstatus=savedを返す。', inputSchema: { requestId: requestIdSchema, meal: mealSchema }, annotations: directWrite, _meta: security }, async ({ requestId, meal }) => {
    const saved = await store.createMeal(validateMealInput(meal), requestId);
    return response({ status: 'saved', operation: 'create', requestId, recordUrl: `${appUrl}/?date=${saved.date}`, meal: saved, summary: summarizeMeals([saved]), message: '食事を保存しました。recordUrlは任意の閲覧用リンクです。Web画面での追加保存は不要です。この結果は指定したrequestIdの保存時点の内容です。' });
  });
  server.registerTool('update_meal', { title: '食事を訂正する', description: 'get_dayで特定したmealIdと最新revisionを指定し、変更後の食事全体で直接更新。アプリ内の確認画面は不要。再試行は同じrequestIdと内容を使用。版番号の競合時は保存されないためget_dayで再取得する。', inputSchema: { requestId: requestIdSchema, mealId: z.string().uuid(), revision: z.number().int().positive(), meal: mealSchema }, annotations: { ...directWrite, destructiveHint: true }, _meta: security }, async ({ requestId, mealId, revision, meal }) => {
    const saved = await store.updateMeal(mealId, validateMealInput(meal), revision, requestId);
    return response({ status: 'saved', operation: 'update', requestId, recordUrl: `${appUrl}/?date=${saved.date}`, meal: saved, summary: summarizeMeals([saved]), message: '食事を更新しました。recordUrlは任意の閲覧用リンクです。Web画面での追加保存は不要です。この結果は指定したrequestIdの保存時点の内容です。' });
  });
  async function prepare(raw: unknown, targetMealId?: string, revision?: number) {
    const meal = validateMealInput(raw);
    const draft = await store.createDraft(meal, targetMealId, revision);
    const previous = targetMealId ? await store.getMeal(targetMealId) : undefined;
    const items = snapshot(meal, `draft:${draft.id}`, previous ?? undefined).items;
    return response({ status: 'awaiting_user_confirmation', draftId: draft.id, expiresAt: draft.expiresAt, reviewUrl: `${appUrl}/review/${draft.id}`, meal: { ...meal, items }, summary: summarizeMeals([{ items }]), message: 'まだ食事履歴には保存されていません。リンクを開いて内容を確認し、保存ボタンを押してください。' });
  }
  server.registerTool('prepare_meal', { title: '食事の確認用下書きを作る', description: '新規食事の下書きを作成。Web確認URLを返す。食事履歴への確定保存は行わない。', inputSchema: { meal: mealSchema }, annotations: draftOnly, _meta: security }, ({ meal }) => prepare(meal));
  server.registerTool('prepare_correction', { title: '食事の訂正案を作る', description: 'get_dayで取得したmealIdとrevisionを指定。変更後の食事全体を渡す。Webで確認するまでは元の記録を変更しない。', inputSchema: { mealId: z.string().uuid(), revision: z.number().int().positive(), meal: mealSchema }, annotations: draftOnly, _meta: security }, ({ mealId, revision, meal }) => prepare(meal, mealId, revision));
  return server;
}
