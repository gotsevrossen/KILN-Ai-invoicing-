import assert from 'node:assert/strict';
import { test } from 'node:test';

// @ts-expect-error a plain script without types
import { storeBuildProblems } from '../../scripts/check-store-build.mjs';

const good = { EXPO_PUBLIC_SUPABASE_URL: 'https://abc123.supabase.co', EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_x', EXPO_PUBLIC_REVENUECAT_IOS_KEY: 'appl_x' };
test('a store build needs the hosted server and the store key', () => {
  assert.deepEqual(storeBuildProblems(good, 'ios'), []);
  assert.equal(storeBuildProblems({}, 'ios').length, 3);
  assert.equal(storeBuildProblems({ ...good, EXPO_PUBLIC_SUPABASE_URL: 'https://laptop.tail1.ts.net' }, 'ios').length, 1);
  assert.equal(storeBuildProblems(good, 'android').length, 1);
});
test('a secret key never goes in the app', () => {
  const service = `a.${Buffer.from('{"role":"service_role"}').toString('base64url')}.c`;
  for (const key of ['sb_secret_x', service]) assert.equal(storeBuildProblems({ ...good, EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key }, 'ios').length, 1);
});
