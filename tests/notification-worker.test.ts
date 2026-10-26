import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

function worker() {
  const events = new Map<string, (event: any) => void>();
  const shown: { title: string; options: any }[] = [];
  const opened: string[] = [];
  runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), { URL, self: {
    location: { origin: 'https://fuelmetry.example' },
    addEventListener: (name: string, callback: (event: any) => void) => events.set(name, callback),
    registration: { showNotification: async (title: string, options: any) => { shown.push({ title, options }); } },
    clients: { matchAll: async () => [], openWindow: async (url: string) => opened.push(url) },
  } });
  const emit = async (name: string, fields: object) => {
    let finished: Promise<unknown> | undefined;
    events.get(name)!({ ...fields, waitUntil: (promise: Promise<unknown>) => { finished = promise; } });
    await finished;
  };
  return { events, shown, opened, emit };
}

test('push displays only generic meal reminder and a safe same-origin link', async () => {
  const { events, shown, emit } = worker();
  assert.equal(events.has('fetch'), false, 'no authenticated page or food-data caching');
  await emit('push', { data: { json: () => ({ title: 'private meal name', body: 'private contents', url: 'https://fuelmetry.example/?date=2026-10-26&token=private' }) } });
  assert.equal(shown[0].title, 'Fuelmetry');
  assert.equal(shown[0].options.body, '今日の食事を入力してください。');
  assert.equal(shown[0].options.data.url, 'https://fuelmetry.example/?date=2026-10-26');
  assert.equal(shown[0].options.tag, 'fuelmetry-reminder-2026-10-26');
  await emit('push', { data: { json: () => { throw new Error('bad JSON'); } } });
  assert.equal(shown[1].options.data.url, 'https://fuelmetry.example/');
});

test('notification clicks cannot navigate to another origin or an auth callback', async () => {
  const { opened, emit } = worker();
  for (const url of ['https://evil.test/steal', '//evil.test/', 'javascript:alert(1)', '/auth/password?token=bad', '/?date=2026-10-26']) {
    let closed = false;
    await emit('notificationclick', { notification: { data: { url }, close: () => { closed = true; } } });
    assert.ok(closed);
  }
  assert.deepEqual(opened, ['https://fuelmetry.example/', 'https://fuelmetry.example/', 'https://fuelmetry.example/', 'https://fuelmetry.example/', 'https://fuelmetry.example/?date=2026-10-26']);
});
