import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { AppLang } from './catalog.ts';
import type { Manifest, ManifestLanguage } from './pack-logic.ts';
import {
  deletePack, downloadPack, fetchManifest, loadCachedManifest, loadCheckedAt, loadPack, phoneStorage, runDailyCheck, saveCheckedAt, savedLanguages,
  saveLanguages, savePack, type PackStore, type SavedPack,
} from './pack-store.ts';
import type { Lang } from './translate.ts';

const GOOD = 'a'.repeat(64);
const BASE = 'https://example.test/storage/v1/object/public/app-languages';

const ptBR: ManifestLanguage = {
  code: 'pt-BR', name: 'Português', english: 'Portuguese', speech: ['pt-BR'], file: 'pt-BR.v1.json', sha256: GOOD, keys: '00000000',
};

function memoryStorage(): PackStore {
  const data = new Map<string, string>();
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => { data.set(key, value); },
    removeItem: (key) => { data.delete(key); },
  };
}

const answer = (body: string): typeof fetch => async () => new Response(body);
const broken: typeof fetch = async () => { throw new Error('offline'); };
const sha256 = async () => GOOD;

describe('downloading a language file', () => {
  it('resolves with the checked strings when the hash matches', async () => {
    const pack = await downloadPack(ptBR, { fetcher: answer(JSON.stringify({ 'home.remind': 'Lembrar' })), sha256, baseUrl: BASE });
    assert.deepEqual(pack, { code: 'pt-BR', file: 'pt-BR.v1.json', name: 'Português', speech: ['pt-BR'], strings: { 'home.remind': 'Lembrar' } });
  });

  it('asks for the file named in the manifest', async () => {
    let asked = '';
    const fetcher: typeof fetch = async (url) => { asked = String(url); return new Response('{}'); };
    await downloadPack(ptBR, { fetcher, sha256, baseUrl: BASE });
    assert.equal(asked, `${BASE}/pt-BR.v1.json`);
  });

  it('rejects a hash mismatch, a failed fetch and a file that is too big, each for its own reason', async () => {
    const body = JSON.stringify({ 'home.remind': 'Lembrar' });
    await assert.rejects(downloadPack({ ...ptBR, sha256: 'b'.repeat(64) }, { fetcher: answer(body), sha256, baseUrl: BASE }), /hash mismatch/);
    await assert.rejects(downloadPack(ptBR, { fetcher: broken, sha256, baseUrl: BASE }), /offline/);
    // valid JSON with the expected hash, so only the size can reject it
    const big = `{"home.remind":"${'x'.repeat(300_001 - '{"home.remind":""}'.length)}"}`;
    assert.equal(big.length, 300_001);
    await assert.rejects(downloadPack(ptBR, { fetcher: answer(big), sha256, baseUrl: BASE }), /too big/);
    // one byte less passes, so the size rule is what rejected it
    const fits = `{"home.remind":"${'x'.repeat(300_000 - '{"home.remind":""}'.length)}"}`;
    assert.equal((await downloadPack(ptBR, { fetcher: answer(fits), sha256, baseUrl: BASE })).code, 'pt-BR');
  });

  it('rejects a server error, a file that is not JSON, and a file that is not an object', async () => {
    await assert.rejects(downloadPack(ptBR, { fetcher: async () => new Response('nope', { status: 404 }), sha256, baseUrl: BASE }));
    await assert.rejects(downloadPack(ptBR, { fetcher: answer('{not json'), sha256, baseUrl: BASE }));
    await assert.rejects(downloadPack(ptBR, { fetcher: answer('[]'), sha256, baseUrl: BASE }));
  });

  it('rejects when there is no server (example mode)', async () => {
    await assert.rejects(downloadPack(ptBR, { fetcher: answer('{}'), sha256, baseUrl: null }));
  });
});

describe('saved language files', () => {
  it('saves, loads and drops lines the app no longer has', () => {
    const storage = memoryStorage();
    savePack({ code: 'pt-BR', file: 'pt-BR.v1.json', name: 'Português', speech: ['pt-BR'], strings: { 'home.remind': 'Lembrar', gone: 'x' } }, storage);
    assert.deepEqual(loadPack('pt-BR', storage)?.strings, { 'home.remind': 'Lembrar' });
  });

  it('returns null for a damaged saved file', () => {
    const storage = memoryStorage();
    storage.setItem('kiln.langPack.pt-BR', '{oops');
    assert.equal(loadPack('pt-BR', storage), null);
  });
});

describe('the list of languages', () => {
  const manifest = { version: 1, languages: [ptBR] };

  it('returns null when the fetch throws or the answer is not JSON', async () => {
    const storage = memoryStorage();
    assert.equal(await fetchManifest({ fetcher: broken, storage, baseUrl: BASE }), null);
    assert.equal(await fetchManifest({ fetcher: answer('<html>'), storage, baseUrl: BASE }), null);
    assert.equal(loadCachedManifest(storage), null);
  });

  it('returns null when the server has trouble', async () => {
    assert.equal(await fetchManifest({ fetcher: async () => new Response('oops', { status: 500 }), storage: memoryStorage(), baseUrl: BASE }), null);
    assert.equal(await fetchManifest({ fetcher: async () => new Response('bad request', { status: 400 }), storage: memoryStorage(), baseUrl: BASE }), null);
  });

  it('is an empty list when nothing is published yet (404, or the 400 "not found" Storage answers)', async () => {
    const empty = { version: 0, languages: [] };
    const storage = memoryStorage();
    assert.deepEqual(await fetchManifest({ fetcher: async () => new Response('', { status: 404 }), storage, baseUrl: BASE }), empty);
    assert.deepEqual(loadCachedManifest(storage), empty);
    const missing = JSON.stringify({ statusCode: '404', error: 'not_found', message: 'Object not found' });
    assert.deepEqual(await fetchManifest({ fetcher: async () => new Response(missing, { status: 400 }), storage: memoryStorage(), baseUrl: BASE }), empty);
  });

  it('returns null with no server', async () => {
    assert.equal(await fetchManifest({ fetcher: answer(JSON.stringify(manifest)), storage: memoryStorage(), baseUrl: null }), null);
  });

  it('saves a good list for later', async () => {
    const storage = memoryStorage();
    assert.deepEqual(await fetchManifest({ fetcher: answer(JSON.stringify(manifest)), storage, baseUrl: BASE }), manifest);
    assert.deepEqual(loadCachedManifest(storage), manifest);
  });
});

describe('languages on start', () => {
  it('first launch follows the phone', () => {
    assert.deepEqual(savedLanguages(memoryStorage(), 'es'), { appLang: 'es', docLang: 'es', pack: null });
  });

  it('English or Spanish keeps documents in the same language', () => {
    const storage = memoryStorage();
    storage.setItem('kiln.appLang', 'en');
    storage.setItem('kiln.docLang', 'es');
    assert.deepEqual(savedLanguages(storage, 'es'), { appLang: 'en', docLang: 'en', pack: null });
  });

  it('loads a downloaded language with its saved file', () => {
    const storage = memoryStorage();
    const pack = { code: 'pt-BR', file: 'pt-BR.v1.json', name: 'Português', speech: ['pt-BR'], strings: { 'home.remind': 'Lembrar' } };
    savePack(pack, storage);
    storage.setItem('kiln.appLang', 'pt-BR');
    storage.setItem('kiln.docLang', 'es');
    assert.deepEqual(savedLanguages(storage, 'en'), { appLang: 'pt-BR', docLang: 'es', pack });
  });

  it('falls back to the document language when the saved file is gone', () => {
    const storage = memoryStorage();
    storage.setItem('kiln.appLang', 'pt-BR');
    storage.setItem('kiln.docLang', 'es');
    assert.deepEqual(savedLanguages(storage, 'en'), { appLang: 'es', docLang: 'es', pack: null });
  });

  it('works with no storage at all', () => {
    assert.deepEqual(savedLanguages(null, 'en'), { appLang: 'en', docLang: 'en', pack: null });
  });
});

describe('blocked or full phone storage', () => {
  const blocked: PackStore = {
    getItem: () => { throw new Error('SecurityError'); },
    setItem: () => { throw new Error('QuotaExceededError'); },
    removeItem: () => { throw new Error('SecurityError'); },
  };

  it('reads as nothing saved', () => {
    assert.deepEqual(savedLanguages(blocked, 'es'), { appLang: 'es', docLang: 'es', pack: null });
    assert.equal(loadPack('pt-BR', blocked), null);
    assert.equal(loadCachedManifest(blocked), null);
    assert.equal(loadCheckedAt(blocked), null);
  });

  it('writes and removes without throwing', () => {
    assert.doesNotThrow(() => saveLanguages(blocked, 'pt-BR', 'en'));
    assert.doesNotThrow(() => saveCheckedAt(blocked, 1));
    assert.doesNotThrow(() => deletePack('pt-BR', blocked));
  });

  it('still returns a fresh list it could not keep', async () => {
    const manifest = { version: 1, languages: [ptBR] };
    assert.deepEqual(await fetchManifest({ fetcher: answer(JSON.stringify(manifest)), storage: blocked, baseUrl: BASE }), manifest);
  });

  it('saving a language file fails loudly, so the switch does not happen', () => {
    assert.throws(() => savePack({ code: 'pt-BR', file: 'pt-BR.v1.json', name: 'Português', speech: ['pt-BR'], strings: {} }, blocked));
  });

  it('is null when even looking at localStorage throws (site data blocked in a browser)', () => {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('SecurityError'); } });
    try {
      assert.equal(phoneStorage(), null);
    } finally {
      if (before) Object.defineProperty(globalThis, 'localStorage', before);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it('is the browser storage when there is one', () => {
    const fake = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: fake });
    try {
      assert.equal(phoneStorage(), fake);
    } finally {
      if (before) Object.defineProperty(globalThis, 'localStorage', before);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });
});

describe('the daily check', () => {
  const DAY = 24 * 3600_000;
  const NOW = Date.UTC(2026, 10, 22, 12);
  const v1: SavedPack = { code: 'pt-BR', file: 'pt-BR.v1.json', name: 'Português', speech: ['pt-BR'], strings: { 'home.remind': 'Lembrar' } };
  const v2: SavedPack = { ...v1, file: 'pt-BR.v2.json', strings: { 'home.remind': 'Lembrar!' } };
  const listed: Manifest = { version: 2, languages: [{ ...ptBR, file: 'pt-BR.v2.json' }] };

  type Now = { appLang: AppLang; docLang: Lang; pack: SavedPack | null };
  type Options = { current?: Now; checkedAt?: number; manifest?: Manifest | null; download?: (lang: ManifestLanguage) => Promise<SavedPack> };

  function setup(opts: Options = {}) {
    const storage = memoryStorage();
    savePack(v1, storage);
    if (opts.checkedAt !== undefined) saveCheckedAt(storage, opts.checkedAt);
    let current: Now = opts.current ?? { appLang: 'pt-BR', docLang: 'es', pack: v1 };
    const calls = { manifest: 0, download: 0 };
    const deps = {
      now: () => NOW,
      storage,
      current: () => current,
      fetchManifest: async () => {
        calls.manifest += 1;
        return opts.manifest === undefined ? listed : opts.manifest;
      },
      downloadPack: async (lang: ManifestLanguage) => {
        calls.download += 1;
        return opts.download ? opts.download(lang) : v2;
      },
    };
    return { storage, deps, calls, switchTo: (next: Now) => { current = next; } };
  }

  it('asks nothing when the last check was less than a day ago', async () => {
    const { deps, calls, storage } = setup({ checkedAt: NOW - DAY / 2 });
    assert.deepEqual(await runDailyCheck(deps), { action: 'none' });
    assert.equal(calls.manifest, 0);
    assert.equal(loadPack('pt-BR', storage)?.file, 'pt-BR.v1.json');
  });

  it('asks nothing in English or Spanish (built in, so there is nothing to update)', async () => {
    for (const appLang of ['en', 'es'] as const) {
      const { deps, calls } = setup({ current: { appLang, docLang: appLang, pack: null } });
      assert.deepEqual(await runDailyCheck(deps), { action: 'none' });
      assert.equal(calls.manifest, 0);
    }
  });

  it('offline: no switch, and the check is not marked done so it runs again', async () => {
    const { deps, storage } = setup({ manifest: null });
    assert.deepEqual(await runDailyCheck(deps), { action: 'none' });
    assert.equal(loadCheckedAt(storage), null);
    assert.equal(loadPack('pt-BR', storage)?.file, 'pt-BR.v1.json');
  });

  it('a language taken off the list: deletes its file, switches to the document language and says so', async () => {
    const { deps, storage } = setup({ manifest: { version: 3, languages: [] } });
    assert.deepEqual(await runDailyCheck(deps), {
      action: 'removed', docLang: 'es', notice: 'Português no está disponible por ahora. KILN vuelve a estar en español.',
    });
    assert.equal(loadPack('pt-BR', storage), null);
    assert.equal(loadCheckedAt(storage), NOW);
  });

  it('a newer file: saved for next launch, while the screens keep the one in use', async () => {
    const { deps, storage } = setup();
    const before = deps.current();
    assert.deepEqual(await runDailyCheck(deps), { action: 'saved', file: 'pt-BR.v2.json' });
    assert.equal(loadPack('pt-BR', storage)?.file, 'pt-BR.v2.json');
    // the result is not a switch: the language and the file in use stay as they were
    assert.equal(deps.current(), before);
    assert.equal(before.pack?.file, 'pt-BR.v1.json');
    assert.equal(loadCheckedAt(storage), NOW);
  });

  it('the same file as saved: nothing to download', async () => {
    const { deps, calls } = setup({ manifest: { version: 1, languages: [ptBR] } });
    assert.deepEqual(await runDailyCheck(deps), { action: 'none' });
    assert.equal(calls.download, 0);
  });

  it('a failed download keeps the file in use', async () => {
    const { deps, storage } = setup({ download: async () => { throw new Error('offline'); } });
    assert.deepEqual(await runDailyCheck(deps), { action: 'none' });
    assert.equal(loadPack('pt-BR', storage)?.file, 'pt-BR.v1.json');
  });

  it('the person switched away while it downloaded: the old language is not saved again', async () => {
    const t: { s?: ReturnType<typeof setup> } = {};
    t.s = setup({
      download: async () => {
        // what switching does: the old language's file is deleted
        deletePack('pt-BR', t.s!.storage);
        t.s!.switchTo({ appLang: 'en', docLang: 'en', pack: null });
        return v2;
      },
    });
    assert.deepEqual(await runDailyCheck(t.s.deps), { action: 'none' });
    assert.equal(loadPack('pt-BR', t.s.storage), null);
  });
});
