import assert from 'node:assert/strict';
import { test } from 'node:test';

import { clearPhoneData } from './phone-data.ts';

function memory(start: Record<string, string>) {
  const map = new Map(Object.entries(start));
  return { map, get length() { return map.size; }, key: (i: number) => [...map.keys()][i] ?? null,
    getItem: (k: string) => map.get(k) ?? null, removeItem: (k: string) => { map.delete(k); } };
}

test('signing out removes only this person\'s saved views', () => {
  const s = memory({
    'kiln.offline.v1:u1:b1': '{"entries":[],"snapshot":{}}', 'kiln.crew-cache:u1:b1:jobs': '[]', 'kiln.membership:u1': '{}',
    'kiln.offline.v1:u2:b2': '{"entries":[]}', 'kiln.membership:u10': '{}', 'kiln.appLang': 'en',
  });
  assert.equal(clearPhoneData(s, 'u1'), false);
  assert.deepEqual([...s.map.keys()], ['kiln.offline.v1:u2:b2', 'kiln.membership:u10', 'kiln.appLang']);
});

test('work the server doesn\'t have yet is never thrown away', () => {
  const s = memory({ 'kiln.offline.v1:u1:b1': '{"entries":[{"id":"1"}]}', 'kiln.crew-outbox:u1:b1': '{"entries":[],"refused":[{"id":"2"}]}', 'kiln.offline.v1:u1': 'not json' });
  assert.equal(clearPhoneData(s, 'u1'), true);
  assert.equal(s.map.size, 3);
});
