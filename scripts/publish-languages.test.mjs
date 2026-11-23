import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildManifest, nextFile } from './publish-languages.mjs';
import { parseEnv, batches, packText, sha256Hex, codeProblem, assessPack, manifestProblem } from './languages-lib.mjs';
import { spanishCatalog, buildPrompt } from './translate-language.mjs';
import { englishCatalog } from '../mobile/src/i18n/catalog.ts';
import { parseManifest } from '../mobile/src/i18n/pack-logic.ts';

const live = { version: 2, languages: [{ code: 'pt-BR', name: 'Português', english: 'Portuguese', speech: ['pt-BR'], file: 'pt-BR.v3.json', sha256: 'a'.repeat(64), keys: 'abcd1234' }] };

test('nextFile starts at v1 and bumps the live version', () => {
  assert.equal(nextFile('pt-BR', null), 'pt-BR.v1.json');
  assert.equal(nextFile('pt-BR', live), 'pt-BR.v4.json');
  assert.equal(nextFile('fr', live), 'fr.v1.json');
});

test('buildManifest skips unpublished and keeps given sha256 and keys', () => {
  const meta = [
    { code: 'pt-BR', name: 'Português', english: 'Portuguese', speech: 'pt-BR', publish: true },
    { code: 'fr', name: 'Français', english: 'French', speech: 'fr-FR', publish: false },
  ];
  const files = { 'pt-BR': { file: 'pt-BR.v4.json', sha256: 'b'.repeat(64), keys: 'deadbeef' } };
  const m = buildManifest(meta, files, live);
  assert.equal(m.version, 3);
  assert.deepEqual(m.languages.map((l) => l.code), ['pt-BR']);
  assert.equal(m.languages[0].sha256, 'b'.repeat(64));
  assert.equal(m.languages[0].keys, 'deadbeef');
  assert.deepEqual(m.languages[0].speech, ['pt-BR']);
  const parsed = parseManifest(m);
  assert.equal(parsed.languages.length, 1);
  assert.equal(buildManifest(meta, files, null).version, 1);
});

test('helpers: env parser and batching', () => {
  assert.deepEqual(parseEnv('A=1\n# c\nB="two"\n\nC=\n'), { A: '1', B: 'two', C: '' });
  assert.deepEqual(batches([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
});

test('pack text is sorted, newline-ended, and hashed over its exact bytes', () => {
  const t = packText({ b: 'é', a: 'x' });
  assert.equal(t, '{\n  "a": "x",\n  "b": "é"\n}\n');
  assert.equal(sha256Hex(t).length, 64);
});

test('translate side: Spanish reference covers the English keys; prompt keeps KILN rules', () => {
  const en = Object.keys(englishCatalog());
  const es = spanishCatalog();
  assert.ok(en.filter((k) => !(k in es)).length < en.length * 0.02);
  assert.match(buildPrompt('Portuguese', 'Português'), /%\{name\}/);
});

const eng = { 'a.b': 'Hi %{name}', 'c.d': 'Bye' };

test('stale file warns, bad line fails, big file fails', () => {
  const stale = assessPack('fr', JSON.stringify({ 'a.b': 'Salut %{name}' }), eng);
  assert.equal(stale.errors.length, 0);
  assert.equal(stale.warnings.length, 1);
  assert.match(stale.warnings[0], /gained 1 line/);
  assert.equal(assessPack('fr', JSON.stringify({ 'a.b': 'Salut', 'c.d': 'Au revoir' }), eng).errors.length, 1);
  const big = JSON.stringify({ 'a.b': 'x%{name}'.padEnd(300_100, 'x'), 'c.d': 'ok' });
  assert.ok(assessPack('fr', big, eng).errors.some((e) => /byte limit/.test(e)));
});

test('codes: bad, en and es fail', () => {
  assert.equal(codeProblem('pt-BR'), null);
  for (const c of ['PT-br', 'en', 'es', '../x']) assert.ok(codeProblem(c));
});

test('manifest the app would shrink fails', () => {
  const good = { version: 1, languages: [{ code: 'fr', name: 'F', english: 'French', speech: ['fr-FR'], file: 'fr.v1.json', sha256: 'a'.repeat(64), keys: 'x' }] };
  assert.equal(manifestProblem(good), null);
  assert.ok(manifestProblem({ ...good, languages: [{ ...good.languages[0], code: 'PT-br' }] }));
});
