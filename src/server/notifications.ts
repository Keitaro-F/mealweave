import { parsePushSubscription } from '../../supabase/functions/_shared/push-reminders';
import { HttpError } from './store';
import { validId } from './validation';

export const LOCAL_NOTIFICATION_SETTINGS = {
  configured: false, enabled: false, time: '21:00', timezone: 'Asia/Tokyo',
  publicKey: null, subscriptions: [],
};

export function notificationInput(body: Record<string, unknown>) {
  if (!['enable', 'time', 'disable', 'remove-device'].includes(String(body.action))) {
    throw new HttpError(400, '通知の操作を確認してください。');
  }
  const action = body.action as string;
  let time: string | null = null;
  if (action === 'enable' || action === 'time') {
    if (typeof body.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(body.time)) {
      throw new HttpError(400, '通知時刻を00:00〜23:59で指定してください。');
    }
    time = body.time;
  }
  let subscription = null;
  if (action === 'enable') {
    try { subscription = parsePushSubscription(body.subscription); }
    catch { throw new HttpError(400, 'この端末の通知情報を確認できませんでした。通知を設定し直してください。'); }
  }
  return {
    p_action: action, p_time: time, p_subscription: subscription,
    p_id: action === 'remove-device' ? validId(body.id) : null,
  };
}

export function notificationRpcError(error: { code?: string; message?: string }): never {
  if (error.code === '42501') throw new HttpError(403, '通知設定はログインしたWeb画面から変更してください。');
  if (error.message?.startsWith('LIMIT:')) throw new HttpError(409, '通知を受け取れる端末は5台までです。不要な端末の通知を解除してください。');
  if (error.message?.startsWith('NOT_CONFIGURED:')) throw new HttpError(503, '通知の送信準備がまだ完了していません。');
  if (error.message?.startsWith('NOT_FOUND:')) throw new HttpError(404, 'この端末の通知設定が見つかりません。画面を再読み込みしてください。');
  if (error.message?.startsWith('INVALID:')) throw new HttpError(400, '通知設定の入力を確認してください。');
  throw new HttpError(503, '通知設定を保存・取得できませんでした。少し待ってから再度お試しください。');
}
