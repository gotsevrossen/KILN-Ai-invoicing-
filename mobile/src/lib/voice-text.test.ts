import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { joinHeard, voiceLabel, voiceLocale } from './voice-text.ts';

describe('voice notes', () => {
  it('listens in the app language unless the owner picked one', () => {
    assert.deepEqual(voiceLocale('app', 'es', null), { lang: 'es', locale: 'es-US' });
    assert.deepEqual(voiceLocale('app', 'en', null), { lang: 'en', locale: 'en-US' });
    assert.deepEqual(voiceLocale('en', 'es', null), { lang: 'en', locale: 'en-US' });
    assert.deepEqual(voiceLocale('es', 'en', null), { lang: 'es', locale: 'es-US' });
  });

  it('listens in a downloaded language when the voice setting follows the app', () => {
    assert.deepEqual(voiceLocale('app', 'pt-BR', 'pt-BR'), { lang: 'pt-BR', locale: 'pt-BR' });
    assert.equal(voiceLocale('app', 'pt-BR', null).locale, 'en-US');
    assert.equal(voiceLocale('es', 'pt-BR', 'pt-BR').locale, 'es-US');
    assert.equal(voiceLocale('en', 'pt-BR', 'pt-BR').locale, 'en-US');
  });

  it('names the language actually listened in', () => {
    assert.equal(voiceLabel('en-US', null, null), 'English');
    assert.equal(voiceLabel('en-US', 'pt-BR', 'Português'), 'English');
    assert.equal(voiceLabel('es-US', 'pt-BR', 'Português'), 'Español');
    assert.equal(voiceLabel('pt-BR', 'pt-BR', 'Português'), 'Português');
    assert.equal(voiceLabel('fr-CA', 'pt-BR', 'Português'), 'fr-CA');
  });

  it('joins finished pieces and the one still being heard', () => {
    assert.equal(joinHeard(['Two hours on the Smith job.', ' Add a trip fee '], 'and a fau'), 'Two hours on the Smith job. Add a trip fee and a fau');
    assert.equal(joinHeard([], '  '), '');
    assert.equal(joinHeard(['done'], ''), 'done');
  });
});
