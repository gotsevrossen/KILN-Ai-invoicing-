// Runs at the start of every Expo cloud build. A store build without its server address would open as
// the example app, and one without RevenueCat's key couldn't sell a subscription: stop it here instead.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

/** What's wrong with a store build's settings, in plain words. Empty: good to go. */
export function storeBuildProblems(env, platform) {
  const problems = [];
  const url = env.EXPO_PUBLIC_SUPABASE_URL ?? '';
  const key = env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '';
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url)) problems.push('EXPO_PUBLIC_SUPABASE_URL must be the hosted server (https://<project>.supabase.co), not empty and not a laptop address.');
  if (!key) problems.push('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY is empty.');
  if (/^sb_secret_/.test(key) || isServiceKey(key)) problems.push('EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY is a secret key. Use the publishable one: everything in the app can be read by anyone.');
  const [name, prefix] = platform === 'android' ? ['EXPO_PUBLIC_REVENUECAT_ANDROID_KEY', 'goog_'] : ['EXPO_PUBLIC_REVENUECAT_IOS_KEY', 'appl_'];
  if (!(env[name] ?? '').startsWith(prefix)) problems.push(`${name} must be RevenueCat's public app key (it starts with ${prefix}).`);
  return problems;
}

function isServiceKey(key) {
  try { return JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString()).role === 'service_role'; } catch { return false; }
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.env.KILN_STORE_BUILD === '1') {
  const file = fileURLToPath(new URL('../.env.local', import.meta.url));
  const env = { ...(existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}), ...process.env };
  const problems = storeBuildProblems(env, process.env.EAS_BUILD_PLATFORM);
  if (problems.length) {
    console.error(`This store build can't go out yet:\n${problems.map((p) => `- ${p}`).join('\n')}\nSee docs/app-store-launch.md.`);
    process.exit(1);
  }
  console.log('Store build settings look right.');
}
