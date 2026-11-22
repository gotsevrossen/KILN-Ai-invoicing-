import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import type { ManifestLanguage } from './pack-logic.ts';
import {
  deletePack, downloadPack, fetchManifest, loadCachedManifest, loadCheckedAt, loadPack, phoneStorage, saveCheckedAt, savedLanguages, saveLanguages, savePack,
  type PackStore,
} from './pack-store.ts';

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

  it('rejects a hash mismatch, a failed fetch and a file that is too big, and saves nothing', async () => {
    const storage = memoryStorage();
    const body = JSON.stringify({ 'home.remind': 'Lembrar' });
    await assert.rejects(downloadPack({ ...ptBR, sha256: 'b'.repeat(64) }, { fetcher: answer(body), sha256, baseUrl: BASE }));
    assert.equal(loadPack('pt-BR', storage), null);
    await assert.rejects(downloadPack(ptBR, { fetcher: broken, sha256, baseUrl: BASE }));
    assert.equal(loadPack('pt-BR', storage), null);
    // valid JSON, so only the size can reject it
    const big = `{"home.remind":"${'x'.repeat(300_001 - '{"home.remind":""}'.length)}"}`;
    assert.equal(big.length, 300_001);
    await assert.rejects(downloadPack(ptBR, { fetcher: answer(big), sha256, baseUrl: BASE }));
    assert.equal(loadPack('pt-BR', storage), null);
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
