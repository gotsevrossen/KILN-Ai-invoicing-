import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { parseDollars, parseHundredths, parsePositive } from './parse-amount.ts';

describe('typed amounts', () => {
  it('reads a comma or a point before one or two digits as decimals', () => {
    for (const text of ['45.50', '45,50', '$45.5', ' 45,5 ', '$ 45,50']) assert.equal(parseDollars(text), 4550, text);
  });
  it('reads thousands in both styles', () => {
    assert.equal(parseDollars('1,250'), 125_000);
    assert.equal(parseDollars('$1,250.50'), 125_050);
    assert.equal(parseDollars('1.250,50'), 125_050);
    assert.equal(parseDollars('12,345,6'), null);
  });
  it('refuses what is not clearly an amount', () => {
    for (const text of ['', 'abc', '1.250', '45.505', '1,25,0', '-5', '1234567', '.', '5.', '1e3']) assert.equal(parseDollars(text), null, text);
  });
  it('handles zero, credits and exact cents', () => {
    assert.equal(parseDollars('0'), 0);
    assert.equal(parseHundredths('.5'), 50);
    assert.equal(parsePositive('0'), null);
    assert.equal(parseHundredths('-45,50', { negative: true }), -4550);
    assert.equal(parseDollars('1.15'), 115);
    assert.equal(parseDollars('999999.99'), 99_999_999);
  });
});
