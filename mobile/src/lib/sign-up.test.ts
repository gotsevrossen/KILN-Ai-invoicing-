import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { LEGAL } from '../legal/details.ts';
import { agreement, canAgree, TERMS_VERSION } from './sign-up.ts';

describe('the I agree box', () => {
  it('stays locked until both policies were opened', () => {
    assert.equal(canAgree({ terms: false, privacy: false }), false);
    assert.equal(canAgree({ terms: true, privacy: false }), false);
    assert.equal(canAgree({ terms: false, privacy: true }), false);
    assert.equal(canAgree({ terms: true, privacy: true }), true);
  });
});

describe('policy agreement saved with a new account', () => {
  it('records when they agreed and which policies', () => {
    assert.deepEqual(agreement(new Date('2026-12-03T15:00:00Z')), {
      terms_accepted_at: '2026-12-03T15:00:00.000Z',
      terms_version: LEGAL.updated.en,
    });
  });

  it('the version is the policies’ own date', () => {
    assert.equal(TERMS_VERSION, LEGAL.updated.en);
  });
});
