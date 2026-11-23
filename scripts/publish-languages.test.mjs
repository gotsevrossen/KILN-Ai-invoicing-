import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildManifest, nextFile } from './publish-languages.mjs';
import {
  parseEnv, batches, packText, sha256Hex, codeProblem, assessPack, manifestProblem, translationPlan, mergeTranslations, readLiveManifest, publishBlocked,
  uploadHeaders,
} from './languages-lib.mjs';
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

test('manifest with the same language marked for publishing twice fails', () => {
  const entry = { code: 'fr', name: 'F', english: 'French', speech: ['fr-FR'], file: 'fr.v1.json', sha256: 'a'.repeat(64), keys: 'x' };
  const problem = manifestProblem({ version: 1, languages: [entry, { ...entry }] });
  assert.ok(problem);
  assert.match(problem, /fr/);
  const meta = [
    { code: 'fr', name: 'F', english: 'French', speech: 'fr-FR', publish: true },
    { code: 'fr', name: 'F2', english: 'French', speech: 'fr-FR', publish: true },
  ];
  assert.ok(manifestProblem(buildManifest(meta, { fr: { file: 'fr.v1.json', sha256: 'a'.repeat(64), keys: 'x' } }, null)));
});

test('translate keeps existing lines and asks only for the missing ones', () => {
  const english = { 'a.b': 'Hi %{name}', 'c.d': 'Bye', 'e.f': 'New' };
  // a hand fix, a line the app no longer has, and a line with a broken placeholder
  const existing = JSON.stringify({ 'a.b': 'Olá %{name}!', gone: 'x', 'c.d': 'Tchau %{oops}' });
  const plan = translationPlan(existing, english, { all: false });
  assert.deepEqual(plan.kept, { 'a.b': 'Olá %{name}!' });
  assert.deepEqual(plan.todo.sort(), ['c.d', 'e.f']);
  // the hand fix wins over anything Claude sends back for the same key
  assert.deepEqual(mergeTranslations(plan.kept, { 'a.b': 'Oi %{name}', 'c.d': 'Tchau', 'e.f': 'Novo' }), { 'a.b': 'Olá %{name}!', 'c.d': 'Tchau', 'e.f': 'Novo' });
});

test('translate --all and a first run redo every line', () => {
  const english = { 'a.b': 'Hi %{name}', 'c.d': 'Bye' };
  const all = translationPlan(JSON.stringify({ 'a.b': 'Olá %{name}' }), english, { all: true });
  assert.deepEqual(all, { kept: {}, todo: ['a.b', 'c.d'] });
  assert.deepEqual(translationPlan(null, english, { all: false }), { kept: {}, todo: ['a.b', 'c.d'] });
});

test('translate refuses to overwrite a damaged existing file unless --all', () => {
  assert.throws(() => translationPlan('{oops', { 'a.b': 'Hi' }, { all: false }), /--all/);
  assert.throws(() => translationPlan('[]', { 'a.b': 'Hi' }, { all: false }), /--all/);
  assert.deepEqual(translationPlan('{oops', { 'a.b': 'Hi' }, { all: true }).todo, ['a.b']);
});

const URL_ = 'https://example.test';
const answer = (status, body) => async () => new Response(body, { status });

test('live manifest: read OK, none yet (404 or Storage not found), or unknown', async () => {
  const good = await readLiveManifest(URL_, answer(200, JSON.stringify(live)));
  assert.equal(good.known, true);
  assert.equal(good.manifest.version, 2);
  for (const missing of [answer(404, ''), answer(400, JSON.stringify({ statusCode: '404', error: 'not_found', message: 'Object not found' }))]) {
    const none = await readLiveManifest(URL_, missing);
    assert.equal(none.known, true);
    assert.equal(none.manifest, null);
  }
  for (const unknown of [answer(500, 'oops'), answer(400, 'bad request'), answer(200, '<html>'), answer(200, '{"nope":1}'), async () => { throw new Error('offline'); }]) {
    const r = await readLiveManifest(URL_, unknown);
    assert.equal(r.known, false);
    assert.equal(r.manifest, null);
  }
});

test('--yes is refused when the live manifest could not be read (numbering would restart at v1)', () => {
  assert.equal(publishBlocked({ known: true, manifest: live }), null);
  assert.equal(publishBlocked({ known: true, manifest: null }), null);
  assert.match(publishBlocked({ known: false, manifest: null }), /live manifest/);
});

test('the manifest is cached briefly; language files are not given that short cache', () => {
  assert.equal(uploadHeaders('k', 'manifest.json')['cache-control'], 'max-age=60');
  assert.equal(uploadHeaders('k', 'pt-BR.v4.json')['cache-control'], undefined);
  assert.equal(uploadHeaders('k', 'manifest.json')['x-upsert'], 'true');
});
