import { getRequestContext } from '@/server/context';
import { readJson, respond } from '@/server/http';
import { HttpError } from '@/server/store';
import { myFoodInput, validRequestId } from '@/server/validation';

export const runtime = 'nodejs';

export async function GET(request: Request) {
  return respond(async () => {
    const { store } = await getRequestContext(request);
    const query = new URL(request.url).searchParams.get('query') ?? '';
    if (query.length > 100) throw new HttpError(400, '検索語は100文字以内で入力してください。');
    return { foods: await store.listMyFoods(query) };
  });
}

export async function POST(request: Request) {
  return respond(async () => {
    const { store } = await getRequestContext(request);
    const body = await readJson(request);
    return store.saveMyFood(myFoodInput(body.food), validRequestId(body.requestId));
  });
}
