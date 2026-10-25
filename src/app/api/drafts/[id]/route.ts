import { createHash } from 'node:crypto';
import { getRequestContext } from '@/server/context';
import { HttpError, type MealDraft, type Store } from '@/server/store';
import { readJson, respond } from '@/server/http';
import { summarizeMeals } from '@/domain/nutrition';
import { snapshot } from '@/server/validation';

export const runtime = 'nodejs';
type RouteContext = { params: Promise<{ id: string }> };
async function preview(draft: MealDraft, store: Store) {
  const previous = draft.targetMealId ? await store.getMeal(draft.targetMealId) : undefined;
  if (draft.targetMealId && !previous) throw new HttpError(409, '訂正する食事が見つかりません。下書きを作り直してください。');
  const items = snapshot(draft.meal, `draft:${draft.id}`, previous ?? undefined).items;
  const reviewHash = createHash('sha256').update(JSON.stringify({ draft, items })).digest('hex');
  return { ...draft, items, summary: summarizeMeals([{ items }]), reviewHash };
}
async function load(request: Request, context: RouteContext) {
  const { id } = await context.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, '下書きが見つかりません。');
  const { store } = await getRequestContext(request);
  const draft = await store.getDraft(id);
  if (!draft) throw new HttpError(404, '下書きが見つからないか、有効期限が切れています。ChatGPTで作り直してください。');
  return { store, draft };
}
export async function GET(request: Request, context: RouteContext) { return respond(async () => {
  const { draft, store } = await load(request, context); return preview(draft, store);
}); }
export async function POST(request: Request, context: RouteContext) { return respond(async () => {
  const { store, draft } = await load(request, context);
  const body = await readJson(request);
  if (body.confirmed !== true || typeof body.reviewHash !== 'string') throw new HttpError(400, '内容を確認してから保存してください。');
  if (body.reviewHash !== (await preview(draft, store)).reviewHash) throw new HttpError(409, '確認内容が更新されています。画面を読み込み直してください。');
  return draft.targetMealId
    ? store.updateMeal(draft.targetMealId, draft.meal, draft.revision!, `draft:${draft.id}`)
    : store.createMeal(draft.meal, `draft:${draft.id}`);
}); }
