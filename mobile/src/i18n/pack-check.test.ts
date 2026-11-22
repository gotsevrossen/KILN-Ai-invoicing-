import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { checkPack, placeholders } from './pack-check.ts';

describe('language file checker', () => {
  it('keeps known keys', () => {
    assert.deepEqual(checkPack({ 'home.title': 'Início' }, { 'home.title': 'Home' }), { strings: { 'home.title': 'Início' }, dropped: [] });
  });

  it('drops unknown keys, non-strings and long strings', () => {
    const english = { 'home.title': 'Home', a: 'A', b: 'B' };
    assert.deepEqual(checkPack({ nope: 'x' }, english)?.dropped, ['nope']);
    assert.deepEqual(checkPack({ a: 5 }, english)?.dropped, ['a']);
    assert.deepEqual(checkPack({ b: 'x'.repeat(2001) }, english)?.dropped, ['b']);
    assert.equal(checkPack({ b: 'x'.repeat(2000) }, english)?.dropped.length, 0);
  });

  it('drops placeholder mismatches', () => {
    const english = { hi: 'Hi %{name}' };
    assert.deepEqual(checkPack({ hi: 'Olá' }, english)?.dropped, ['hi']);
    assert.deepEqual(checkPack({ hi: 'Olá %{name}' }, english)?.strings, { hi: 'Olá %{name}' });
  });

  it('returns null when the file is not an object', () => {
    assert.equal(checkPack([], {}), null);
    assert.equal(checkPack('x', {}), null);
    assert.equal(checkPack(null, {}), null);
  });

  it('allows extra plural forms when English has other', () => {
    const english = { 'home.upload.one': '1 waiting', 'home.upload.other': '%{count} waiting', 'home.title': 'Home' };
    const out = checkPack({ 'home.upload.few': '%{count} czeka', 'home.title.few': 'x', 'home.upload.many': 'bez licznika' }, english);
    assert.deepEqual(out?.strings, { 'home.upload.few': '%{count} czeka' });
    assert.deepEqual(out?.dropped.sort(), ['home.title.few', 'home.upload.many']);
  });

  it('lists placeholder names sorted and unique', () => {
    assert.deepEqual(placeholders('%{a} and %{b} and %{a}'), ['a', 'b']);
  });
});
