import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { englishCatalog, keysHash } from './catalog.ts';
import { afterCheck, dueForCheck, hearable, parseManifest, type Manifest, type ManifestLanguage } from './pack-logic.ts';

const sha = 'a'.repeat(64);
const ptBR: ManifestLanguage = { code: 'pt-BR', name: 'Português', english: 'Portuguese', speech: ['pt-BR'], file: 'pt-BR.v3.json', sha256: sha, keys: 'abc' };
const HOUR = 3600_000;

describe('manifest', () => {
  it('keeps valid entries and drops bad ones', () => {
    const raw = {
      version: 1,
      languages: [
        ptBR,
        { ...ptBR, code: 'en' },
        { ...ptBR, code: 'es' },
        { ...ptBR, code: 'PT-br' },
        { ...ptBR, file: '../x.json' },
        { ...ptBR, sha256: 'a'.repeat(63) },
        { ...ptBR, speech: [] },
      ],
    };
    assert.deepEqual(parseManifest(raw), { version: 1, languages: [ptBR] });
    assert.equal(parseManifest(null), null);
  });

  it('filters by what the phone can hear', () => {
    assert.deepEqual(hearable([ptBR], ['pt_BR']), [ptBR]);
    assert.deepEqual(hearable([ptBR], ['pt-br']), [ptBR]);
    assert.deepEqual(hearable([ptBR], ['fr-FR']), []);
    assert.deepEqual(hearable([ptBR], null), [ptBR]);
  });

  it('checks once a day', () => {
    const now = 1_000_000_000_000;
    assert.equal(dueForCheck(null, now), true);
    assert.equal(dueForCheck(now - 23 * HOUR, now), false);
    assert.equal(dueForCheck(now - 25 * HOUR, now), true);
  });

  it('decides what to do after a check', () => {
    const manifest: Manifest = { version: 1, languages: [ptBR] };
    assert.deepEqual(afterCheck('pt-BR', 'pt-BR.v2.json', manifest), { action: 'update', lang: ptBR });
    assert.deepEqual(afterCheck('pt-BR', 'pt-BR.v3.json', manifest), { action: 'keep' });
    assert.deepEqual(afterCheck('pt-BR', 'pt-BR.v3.json', { version: 1, languages: [] }), { action: 'removed' });
    assert.deepEqual(afterCheck('pt-BR', 'pt-BR.v2.json', null), { action: 'keep' });
    assert.deepEqual(afterCheck('en', null, manifest), { action: 'keep' });
    assert.deepEqual(afterCheck('es', null, manifest), { action: 'keep' });
  });
});

describe('catalog', () => {
  it('hashes keys regardless of order', () => {
    assert.equal(keysHash({ a: '1', b: '2' }), keysHash({ b: 'x', a: 'y' }));
    assert.notEqual(keysHash({ a: '1' }), keysHash({ a: '1', b: '2' }));
    assert.match(keysHash({ a: '1' }), /^[0-9a-f]{8}$/);
  });

  it('has side texts and no legal text', () => {
    const cat = englishCatalog();
    assert.ok('side.team.waitingTitle' in cat);
    assert.ok(Object.keys(cat).every((k) => !k.startsWith('legal.')));
    assert.equal(englishCatalog(), cat);
  });
});
