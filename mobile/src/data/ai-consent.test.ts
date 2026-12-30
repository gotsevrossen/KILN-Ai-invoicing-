import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';

import { aiConsent, saveAiConsent, setAiConsentUser } from './ai-consent.ts';

const saved = new Map<string, string>();
Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
  getItem: (k: string) => saved.get(k) ?? null,
  setItem: (k: string, v: string) => { saved.set(k, v); },
} });

describe('permission for the AI helpers', () => {
  beforeEach(() => { saved.clear(); setAiConsentUser(null); });

  it('is unanswered until the person is asked', () => {
    setAiConsentUser('a');
    assert.equal(aiConsent(), null);
  });

  it('remembers yes and no after the app restarts', () => {
    for (const answer of ['yes', 'no'] as const) {
      setAiConsentUser('a');
      saveAiConsent(answer);
      setAiConsentUser(null);
      setAiConsentUser('a');
      assert.equal(aiConsent(), answer);
    }
  });

  it('never carries over to the next person on the phone', () => {
    setAiConsentUser('a');
    saveAiConsent('yes');
    setAiConsentUser('b');
    assert.equal(aiConsent(), null);
  });

  it('saves nothing while signed out, and ignores a damaged saved answer', () => {
    saveAiConsent('yes');
    assert.equal(aiConsent(), null);
    assert.equal(saved.size, 0);
    saved.set('kiln.aiConsent:a', 'true');
    setAiConsentUser('a');
    assert.equal(aiConsent(), null);
  });
});
