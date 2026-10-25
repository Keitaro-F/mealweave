import { HttpError } from './store';

export async function readJson(request: Request): Promise<Record<string, unknown>> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new HttpError(400, 'JSON形式で送信してください。');
  if (Number(request.headers.get('content-length')) > 100_000) throw new HttpError(413, '入力が大きすぎます。');
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, '入力がありません。');
  const chunks: Uint8Array[] = []; let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read(); if (done) break;
      length += value.byteLength; if (length > 100_000) { await reader.cancel(); throw new HttpError(413, '入力が大きすぎます。'); }
      chunks.push(value);
    }
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('object required');
    return value;
  } catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, 'JSONの入力内容を確認してください。'); }
}
export async function respond(action: () => Promise<unknown>): Promise<Response> {
  try { return Response.json(await action(), { headers: { 'Cache-Control': 'no-store' } }); }
  catch (error) {
    const status = error instanceof HttpError ? error.status : 500;
    return Response.json({ error: error instanceof HttpError ? error.message : '処理を完了できませんでした。' }, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}
