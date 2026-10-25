import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { FOODS } from '@/domain/catalog';
import { buildMealItems, summarizeMeals, todayJst } from '@/domain/nutrition';
import { validateDate, validateMealInput } from '@/domain/validation';
import type { Store } from '@/server/store';
import { snapshot } from '@/server/validation';

const numberOrUnknown = z.number().min(0).nullable();
const customFood = z.object({
  name: z.string().min(1).max(100),
  per100g: z.object({ energyKcal: numberOrUnknown, proteinG: numberOrUnknown, fatG: numberOrUnknown, carbsG: numberOrUnknown, fiberG: numberOrUnknown, saltG: numberOrUnknown }),
  sourceUrl: z.string().url().optional(),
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
const security = { securitySchemes: [{ type: 'oauth2', scopes: ['openid'] }] };

export function createNutriLogMcp(store: Store, appUrl: string) {
  const server = new McpServer({ name: 'MealWeave', version: '0.1.0' }, { instructions: '食事記録を支援します。食品・分量・調理状態を確認し、不明値を創作しないでください。栄養計算はツールが行います。曖昧な日付・分量・訂正対象は質問してください。prepareツールは下書きのみ作成します。返されたreviewUrlを必ずユーザーに示し、保存前にWeb画面で確認してもらってください。「保存済み」と報告しないでください。customFoodの数値はユーザー提示の栄養表示か検証済み出典からのみ入力し、不明はnullにします。値は100g当たりに換算し、換算根拠をnotesに残します。' });
  server.registerTool('search_foods', { title: '食品を探す', description: '公式成分表から採用した食品と100g当たりの栄養、出典を検索。生・調理後を区別。', inputSchema: { query: z.string().max(100).default('') }, annotations: readOnly, _meta: security }, async ({ query }) => {
    const q = query.trim().toLocaleLowerCase('ja');
    return response({ foods: FOODS.filter(f => !q || [f.name, ...f.aliases].some(v => v.toLocaleLowerCase('ja').includes(q))), unit: '可食部100g', note: '未登録の食品はcustomFoodを使用し、根拠のない数値はnullにしてください。' });
  });
  server.registerTool('get_day', { title: 'その日の食事を確認', description: '食事ID・版番号・日別合計を取得。訂正前に対象を特定する。', inputSchema: { date: z.string().optional() }, annotations: readOnly, _meta: security }, async ({ date }) => {
    const selected = date ? validateDate(date) : todayJst();
    const state = await store.getState(selected);
    return response({ ...state, date: selected, todayJst: todayJst(), timezone: 'Asia/Tokyo', summary: summarizeMeals(state.meals) });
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
