// Uploads checked language files and the manifest to the public "app-languages" bucket.
//   node scripts/publish-languages.mjs --target local|hosted [--yes]
// Without --yes it only prints what would upload. Keys are never printed.
//   local : http://127.0.0.1:54321, key KILN_SECRET_KEY from supabase/.env
//   hosted: URL from mobile/.env.hosted.local, key from the environment variable KILN_LANG_SERVICE_KEY
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { englishCatalog, keysHash } from '../mobile/src/i18n/catalog.ts';
import { checkPack } from '../mobile/src/i18n/pack-check.ts';
import { parseManifest } from '../mobile/src/i18n/pack-logic.ts';
import { buildManifest, nextFile, readEnvFile, sha256Hex } from './languages-lib.mjs';

export { buildManifest, nextFile };

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BUCKET = 'app-languages';

async function fetchLive(url) {
  try {
    const res = await fetch(`${url}/storage/v1/object/public/${BUCKET}/manifest.json`);
    if (res.status === 404) return { manifest: null, note: 'No manifest is live yet (404). Starting at version 1.' };
    if (!res.ok) return { manifest: null, note: `Could not read the live manifest (status ${res.status}). Treating it as none.` };
    const manifest = parseManifest(await res.json());
    return { manifest, note: manifest ? `Live manifest is version ${manifest.version} with ${manifest.languages.length} language(s).` : 'The live manifest was not readable. Treating it as none.' };
  } catch {
    return { manifest: null, note: 'Could not reach the server to read the live manifest. Treating it as none.' };
  }
}

async function upload(url, key, name, text, upsert) {
  const res = await fetch(`${url}/storage/v1/object/${BUCKET}/${name}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, apikey: key, 'Content-Type': 'application/json', ...(upsert ? { 'x-upsert': 'true' } : {}) },
    body: text,
  });
  if (!res.ok) throw new Error(`Upload of ${name} failed (status ${res.status}).`);
}

async function main() {
  const args = process.argv.slice(2);
  const target = args[args.indexOf('--target') + 1];
  const yes = args.includes('--yes');
  if (!['local', 'hosted'].includes(target)) {
    console.error('Usage: node scripts/publish-languages.mjs --target local|hosted [--yes]');
    process.exit(1);
  }
  let url;
  let key = null;
  if (target === 'local') {
    url = 'http://127.0.0.1:54321';
    key = readEnvFile(join(ROOT, 'supabase/.env')).KILN_SECRET_KEY || null;
  } else {
    url = readEnvFile(join(ROOT, 'mobile/.env.hosted.local')).EXPO_PUBLIC_SUPABASE_URL;
    key = process.env.KILN_LANG_SERVICE_KEY || null;
    if (!url) {
      console.error('EXPO_PUBLIC_SUPABASE_URL is missing in mobile/.env.hosted.local.');
      process.exit(1);
    }
  }
  if (yes && !key) {
    console.error(
      target === 'hosted'
        ? 'KILN_LANG_SERVICE_KEY is not set. Copy the secret (service) key from the Supabase dashboard (Project Settings, API keys), set it in this terminal, and run again.'
        : 'No service key found for the local server. Set KILN_SECRET_KEY in supabase/.env.',
    );
    process.exit(1);
  }

  const english = englishCatalog();
  const hash = keysHash(english);
  const metaPath = join(ROOT, 'languages/meta.json');
  const meta = existsSync(metaPath) ? JSON.parse(readFileSync(metaPath, 'utf8')) : [];
  const { manifest: live, note } = await fetchLive(url);
  console.log(`${yes ? 'PUBLISH' : 'DRY RUN'} to ${target} (${url})`);
  console.log(note);

  const files = {};
  const uploads = [];
  let failed = false;
  for (const m of meta.filter((x) => x.publish === true)) {
    const path = join(ROOT, 'languages', `${m.code}.json`);
    if (!existsSync(path)) {
      console.error(`${m.code}: languages/${m.code}.json is missing.`);
      failed = true;
      continue;
    }
    const text = readFileSync(path, 'utf8');
    const checked = checkPack(JSON.parse(text), english);
    const missing = checked ? Object.keys(english).filter((k) => !(k in checked.strings)) : [];
    if (!checked || checked.dropped.length || missing.length) {
      console.error(`${m.code}: not publishable. ${checked ? `${checked.dropped.length} bad line(s), ${missing.length} missing line(s)` : 'not a JSON object'}.`);
      failed = true;
      continue;
    }
    const file = nextFile(m.code, live);
    files[m.code] = { file, sha256: sha256Hex(text), keys: hash };
    uploads.push({ name: file, text });
    console.log(`${m.code}: ${Object.keys(checked.strings).length} lines -> ${file}`);
  }
  if (failed) process.exit(1);
  const unlisted = (live?.languages ?? []).filter((l) => !files[l.code]);
  if (unlisted.length) console.warn(`Warning: ${unlisted.map((l) => l.code).join(', ')} is live but not marked publish:true, so it will leave the list.`);
  const manifest = buildManifest(meta, files, live);
  uploads.push({ name: 'manifest.json', text: JSON.stringify(manifest, null, 2) + '\n', upsert: true });
  console.log(`manifest.json -> version ${manifest.version}, ${manifest.languages.length} language(s)`);
  if (!yes) {
    console.log('Nothing uploaded. Add --yes to upload.');
    return;
  }
  for (const u of uploads) {
    await upload(url, key, u.name, u.text, u.upsert === true);
    console.log(`uploaded ${u.name}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`Publish stopped: ${e.message}`);
    process.exit(1);
  });
}
