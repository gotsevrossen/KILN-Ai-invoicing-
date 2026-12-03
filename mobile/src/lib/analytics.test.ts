import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { addToQueue, errorKind, MAX_MS, MAX_QUEUE, screenEvent, screenName, type AppEvent } from './analytics.ts';

describe('usage analytics', () => {
  it('names pages by their route pattern, never their ids', () => {
    assert.equal(screenName(['(tabs)']), 'home');
    assert.equal(screenName([]), 'home');
    assert.equal(screenName(['(tabs)', 'jobs']), 'jobs');
    assert.equal(screenName(['job', '[id]', 'invoice']), 'job/[id]/invoice');
    assert.equal(screenName(['crew', '(tabs)', 'index']), 'crew/index');
    assert.equal(screenName(['+not-found']), '_not-found');
    assert.equal(screenName(['a'.repeat(100)]).length, 80);
  });

  it('counts a visit only when it lasted long enough, capped at 30 minutes', () => {
    assert.equal(screenEvent('jobs', 1000, 1200), null);
    assert.equal(screenEvent('', 0, 5000), null);
    assert.deepEqual(screenEvent('jobs', 0, 4000), { name: 'screen', screen: 'jobs', ms: 4000, at: new Date(0).toISOString() });
    assert.equal(screenEvent('jobs', 0, 3 * 60 * 60 * 1000)?.ms, MAX_MS);
  });

  it('keeps only the newest events when it can’t send for a while', () => {
    let queue: AppEvent[] = [];
    for (let i = 0; i < MAX_QUEUE + 5; i++) queue = addToQueue(queue, { name: 'app_open', at: String(i) });
    assert.equal(queue.length, MAX_QUEUE);
    assert.equal(queue[0].at, '5');
  });

  it('sends the kind of error only, never its message', () => {
    assert.equal(errorKind(new TypeError('customer Jane Smith')), 'TypeError');
    assert.equal(errorKind('a string'), 'Error');
    const odd = new Error('x');
    odd.name = 'Bad name with spaces';
    assert.equal(errorKind(odd), 'Error');
  });
});
