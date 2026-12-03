import assert from 'node:assert/strict';
import { test } from 'node:test';

import { CYRILLIC_FONTS, LATIN_FONTS, fontsFor, scriptOf, swapFamily } from './font-script.ts';

test('a language with no file, or a Latin one, keeps Archivo', () => {
  assert.equal(scriptOf(null), 'latin');
  assert.equal(scriptOf({ 'a.b': 'Enregistrer', 'c.d': 'Prêt : %{what}.', 'e.f': 'KILN' }), 'latin');
  assert.equal(fontsFor('latin'), LATIN_FONTS);
});

test('a Cyrillic language switches, even with product names left in Latin letters', () => {
  const bg = { 'a.b': 'Запази', 'c.d': 'Apple Pay / Google Pay', 'e.f': 'KILN', 'g.h': 'Плати със Stripe', 'i.j': 'Готово' };
  assert.equal(scriptOf(bg), 'cyrillic');
  assert.equal(fontsFor('cyrillic'), CYRILLIC_FONTS);
});

test('a few Cyrillic lines in a Latin language do not switch it', () => {
  assert.equal(scriptOf({ a: 'Bonjour', b: 'Merci', c: 'Привет' }), 'latin');
});

test('lines with no letters, and placeholder names, are not counted', () => {
  assert.equal(scriptOf({ a: '', b: '%{hours}', c: 'Готово', d: '%{count} %{name}' }), 'cyrillic');
  assert.equal(scriptOf({ a: '', b: '' }), 'latin');
});

test('swapFamily keeps the weight and leaves other fonts alone', () => {
  assert.equal(swapFamily('Archivo_800ExtraBold', CYRILLIC_FONTS), 'InterTight_800ExtraBold');
  assert.equal(swapFamily('Archivo_500Medium', CYRILLIC_FONTS), 'InterTight_500Medium');
  assert.equal(swapFamily('Archivo_700Bold', LATIN_FONTS), 'Archivo_700Bold');
  assert.equal(swapFamily('System', CYRILLIC_FONTS), 'System');
  assert.equal(swapFamily(undefined, CYRILLIC_FONTS), undefined);
});
