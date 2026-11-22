import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { en as teamEn, es as teamEs, type TeamText } from '../features/team/text.ts';
import en from './en.ts';
import es from './es.ts';
import { localized } from './side-text.ts';
import { registerPack, translate } from './translate.ts';

const pack = (code: string, file: string, strings: Record<string, string>) => ({ code, file, name: code, speech: [code], strings });

describe('downloaded languages', () => {
  it('uses the downloaded text', () => {
    registerPack(pack('pt-BR', 'pt-BR.v1.json', { 'home.title': 'Início' }));
    // home.title is a test-only key: registerPack does not filter, downloadPack and loadPack do.
    assert.equal(translate('pt-BR', 'home.title' as never), 'Início');
  });

  it('shows English for a key the file lacks, never the key', () => {
    registerPack(pack('pt-BR', 'pt-BR.v1.json', { 'home.title': 'Início' }));
    assert.equal(translate('pt-BR', 'home.remind'), en.home.remind);
  });

  it('leaves Spanish alone', () => {
    registerPack(pack('pt-BR', 'pt-BR.v1.json', { 'home.remind': 'Lembrar' }));
    assert.equal(translate('es', 'home.remind'), es.home.remind);
    assert.equal(translate('en', 'home.remind'), en.home.remind);
  });

  it('replaces an older file of the same language', () => {
    registerPack(pack('pt-BR', 'pt-BR.v1.json', { 'home.remind': 'Lembrar', 'home.settings': 'Ajustes' }));
    registerPack(pack('pt-BR', 'pt-BR.v2.json', { 'home.remind': 'Lembrete' }));
    assert.equal(translate('pt-BR', 'home.remind'), 'Lembrete');
    assert.equal(translate('pt-BR', 'home.settings'), en.home.settings);
  });

  const hasPluralRules = typeof Intl !== 'undefined' && typeof Intl.PluralRules === 'function';
  it('picks Polish plural forms', { skip: hasPluralRules ? false : 'this Node has no Intl.PluralRules' }, () => {
    registerPack(pack('pl', 'pl.v1.json', { 'home.upload.one': '1 czeka', 'home.upload.few': '%{count} czekają', 'home.upload.many': '%{count} czeka' }));
    assert.equal(translate('pl', 'home.upload', { count: 3 }), '3 czekają');
    assert.equal(translate('pl', 'home.upload', { count: 5 }), '5 czeka');
    assert.equal(translate('pl', 'home.upload', { count: 1 }), '1 czeka');
  });

  it('uses the English "other" text when a plural form is missing', () => {
    registerPack(pack('pl', 'pl.v2.json', { 'home.upload.one': '1 czeka' }));
    assert.equal(translate('pl', 'home.upload', { count: 5 }), '5 waiting to upload');
  });
});

describe('side texts', () => {
  it('returns the English and Spanish objects as they are', () => {
    assert.equal(localized('team', 'en'), teamEn);
    assert.equal(localized('team', 'es'), teamEs);
  });

  it('falls back to English for lines the file lacks', () => {
    registerPack(pack('pt-BR', 'pt-BR.v3.json', { 'side.team.retry': 'Tentar de novo' }));
    const text = localized<TeamText>('team', 'pt-BR');
    assert.equal(text.retry, 'Tentar de novo');
    assert.equal(text.cancel, teamEn.cancel);
  });

  it('follows a newer file', () => {
    registerPack(pack('pt-BR', 'pt-BR.v4.json', { 'side.team.retry': 'De novo' }));
    assert.equal(localized<TeamText>('team', 'pt-BR').retry, 'De novo');
  });

  it('is English for a language that was never loaded', () => {
    assert.equal(localized('team', 'vi'), teamEn);
  });
});
