// Runtime-independent helpers: also used by the authenticated Next.js subscription API.
export type PushSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };
export type PushConfig = { publicKey: string; privateKey: string; subject: string; dispatchToken: string; projectUrl: string; appUrl: string };
export type PushJob = PushSubscription & { id: string; subscriptionId: string; userId: string; date: string };
export type PushOutcome = 'sent' | 'failed' | 'expired';

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid push configuration');
  return value as Record<string, unknown>;
}

export function validatePushEndpoint(value: unknown): string {
  if (typeof value !== 'string' || value.length > 4096 || /[\s\\\u0000-\u001f\u007f]/.test(value)) throw new Error('Invalid push endpoint');
  const url = new URL(value);
  const host = url.hostname;
  const validDns = host.length <= 253 && host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label));
  const allowed = validDns && (host === 'fcm.googleapis.com' || host === 'web.push.apple.com' ||
    host.endsWith('.push.services.mozilla.com') || host.endsWith('.notify.windows.com'));
  if (!allowed || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash) throw new Error('Invalid push endpoint');
  // Subscription paths and queries are opaque capabilities; never reconstruct them.
  return url.href;
}

function base64UrlBytes(value: unknown, length: number): Uint8Array<ArrayBuffer> {
  if (typeof value !== 'string' || value.length !== Math.ceil(length * 8 / 6) || !/^[A-Za-z0-9_-]+$/.test(value)) throw new Error('Invalid push key');
  const decoded = atob(value.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(value.length / 4) * 4, '='));
  if (decoded.length !== length || btoa(decoded).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') !== value) throw new Error('Invalid push key');
  return Uint8Array.from(decoded, (character) => character.charCodeAt(0));
}

export function parsePushSubscription(value: unknown): PushSubscription {
  const subscription = record(value);
  const keys = record(subscription.keys);
  const publicKey = base64UrlBytes(keys.p256dh, 65);
  if (publicKey[0] !== 4) throw new Error('Invalid push key');
  base64UrlBytes(keys.auth, 16);
  return { endpoint: validatePushEndpoint(subscription.endpoint), keys: { p256dh: keys.p256dh as string, auth: keys.auth as string } };
}

async function assertCurvePoint(publicKey: string): Promise<void> {
  await crypto.subtle.importKey('raw', base64UrlBytes(publicKey, 65), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
}

function secureBaseUrl(value: unknown): string {
  if (typeof value !== 'string' || /[\s\\\u0000-\u001f\u007f]/.test(value)) throw new Error('Invalid push configuration');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.search || url.hash || url.pathname !== '/') throw new Error('Invalid push configuration');
  return url.origin;
}

export function parsePushConfig(value: unknown, expectedProjectUrl: string): PushConfig {
  const config = record(value);
  const publicKey = base64UrlBytes(config.publicKey, 65);
  if (publicKey[0] !== 4) throw new Error('Invalid push configuration');
  base64UrlBytes(config.privateKey, 32);
  if (typeof config.dispatchToken !== 'string' || !/^[A-Za-z0-9_-]{32,256}$/.test(config.dispatchToken)) throw new Error('Invalid push configuration');
  if (typeof config.subject !== 'string' || config.subject.length > 512 || /[\s\u0000-\u001f\u007f]/.test(config.subject)) throw new Error('Invalid push configuration');
  const subject = new URL(config.subject);
  if (subject.protocol === 'mailto:') {
    if (!/^[^@?]+@[^@?]+\.[^@?]+$/.test(subject.pathname) || subject.search || subject.hash) throw new Error('Invalid push configuration');
  } else if (subject.protocol !== 'https:' || subject.username || subject.password || subject.hostname === 'localhost') throw new Error('Invalid push configuration');
  const projectUrl = secureBaseUrl(config.projectUrl);
  if (projectUrl !== secureBaseUrl(expectedProjectUrl)) throw new Error('Invalid push configuration');
  return { publicKey: config.publicKey as string, privateKey: config.privateKey as string, dispatchToken: config.dispatchToken,
    subject: config.subject, projectUrl, appUrl: secureBaseUrl(config.appUrl) };
}

// Both inputs are bounded before this fixed-size comparison. No early exit on a matching prefix.
export function constantTimeTokenEquals(candidate: string, expected: string): boolean {
  if (candidate.length > 256 || expected.length > 256) return false;
  let difference = candidate.length ^ expected.length;
  for (let index = 0; index < 256; index++) difference |= (candidate.charCodeAt(index) || 0) ^ (expected.charCodeAt(index) || 0);
  return difference === 0;
}

export function reminderPayload(date: string, appUrl: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) throw new Error('Invalid reminder date');
  const url = new URL('/', secureBaseUrl(appUrl));
  url.searchParams.set('date', date);
  return JSON.stringify({ title: 'Fuelmetry', body: '今日の食事を入力してください。', tag: `fuelmetry-reminder-${date}`, url: url.href });
}

export type PushRequestDetails = { endpoint: string; method: string; headers: Record<string, string | number>; body: Uint8Array | null };
export type GeneratePushRequest = (subscription: PushSubscription, payload: string, options: {
  vapidDetails: { subject: string; publicKey: string; privateKey: string }; TTL: number; urgency: 'normal'; contentEncoding: 'aes128gcm';
}) => PushRequestDetails;

export function reminderTtl(now: number = Date.now()): number {
  // A queued 'today' reminder must expire before the next JST calendar day.
  const jstSeconds = Math.floor(now / 1000) + 9 * 60 * 60;
  return Math.max(1, Math.min(600, 86_400 - ((jstSeconds % 86_400) + 86_400) % 86_400));
}

export function createPushSender(generate: GeneratePushRequest, fetcher: typeof fetch = fetch, now: () => number = Date.now) {
  return async (subscription: PushSubscription, payload: string, config: PushConfig): Promise<number> => {
    const validated = parsePushSubscription(subscription);
    await assertCurvePoint(validated.keys.p256dh);
    const details = generate(validated, payload, { vapidDetails: { subject: config.subject, publicKey: config.publicKey, privateKey: config.privateKey }, TTL: reminderTtl(now()), urgency: 'normal', contentEncoding: 'aes128gcm' });
    // The encryption library cannot choose a different destination or a redirect policy.
    if (details.method !== 'POST' || validatePushEndpoint(details.endpoint) !== validated.endpoint) throw new Error('Invalid push request');
    const headers = Object.fromEntries(Object.entries(details.headers).map(([name, value]) => [name, String(value)]));
    const response = await fetcher(validated.endpoint, { method: 'POST', headers, body: details.body ? new Uint8Array(details.body) : null, redirect: 'error', signal: AbortSignal.timeout(10_000) });
    // Do not retain vendor response bodies, which can contain endpoint details.
    await response.body?.cancel().catch(() => {});
    return response.status;
  };
}

export type PushDependencies = {
  expectedProjectUrl: string;
  getConfig: () => Promise<unknown>;
  claim: (limit: number) => Promise<unknown>;
  isCurrent: (id: string) => Promise<boolean>;
  finish: (id: string, outcome: PushOutcome) => Promise<void>;
  send: (subscription: PushSubscription, payload: string, config: PushConfig) => Promise<number>;
};

export function createPushDispatchHandler(dependencies: PushDependencies) {
  return async (request: Request): Promise<Response> => {
    const headers = { 'Cache-Control': 'no-store', 'Content-Type': 'application/json' };
    const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers });
    if (request.method !== 'POST') return new Response(null, { status: 405, headers: { ...headers, Allow: 'POST' } });
    const bearer = request.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{32,256})$/)?.[1];
    if (!bearer) return reply(401, { error: 'Unauthorized' });
    try {
      const config = parsePushConfig(await dependencies.getConfig(), dependencies.expectedProjectUrl);
      if (!constantTimeTokenEquals(bearer, config.dispatchToken)) return reply(401, { error: 'Unauthorized' });
      // Request bodies are deliberately ignored: only database claims supply recipients and dates.
      const claimed = await dependencies.claim(100);
      if (!Array.isArray(claimed) || claimed.length > 100) throw new Error('Invalid reminder claims');
      const counts = { claimed: claimed.length, sent: 0, failed: 0, expired: 0, skipped: 0, finishFailed: 0 };
      let cursor = 0;
      await Promise.all(Array.from({ length: Math.min(5, claimed.length) }, async () => {
        while (cursor < claimed.length) {
          const raw = claimed[cursor++];
          let id: string | undefined;
          let outcome: PushOutcome = 'failed';
          let skipped = false;
          try {
            const job = record(raw);
            if (typeof job.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(job.id)) throw new Error('Invalid reminder claim');
            id = job.id;
            const subscription = parsePushSubscription(job);
            if (typeof job.date !== 'string') throw new Error('Invalid reminder date');
            const payload = reminderPayload(job.date, config.appUrl);
            // Revocation/ownership is checked again after the atomic claim and immediately before sending.
            if (!await dependencies.isCurrent(id)) skipped = true;
            else {
              const status = await dependencies.send(subscription, payload, config);
              outcome = status === 404 || status === 410 ? 'expired' : status >= 200 && status < 300 ? 'sent' : 'failed';
            }
          } catch { /* Unknown network outcomes remain claimed: never retry automatically. */ }
          if (skipped) counts.skipped++; else counts[outcome]++;
          if (id) {
            try { await dependencies.finish(id, outcome); }
            catch { counts.finishFailed++; }
          }
        }
      }));
      return reply(200, counts);
    } catch {
      return reply(503, { error: 'Push dispatch unavailable' });
    }
  };
}
