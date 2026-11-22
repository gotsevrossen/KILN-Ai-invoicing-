import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { checkGuess } from '../lib/ai-check.ts';
import { guessInputFor } from './ai-input.ts';
import { assistantInput, crewAssistantInput } from './assistant-context.ts';
import * as sample from './sample.ts';
import { customerOf } from './selectors.ts';
import type { State } from './store';
import type { Job } from './types';

const job: Job = {
  id: 'carpet-job', title: 'Carpet reapir', customerId: 'customer', address: '',
  pricing: 'hourly', group: 'active', baseStatus: 'live', privateNote: 'Repair the carpet seam.',
};
const state = {
  profile: { trades: ['plumbing'] },
  priceList: [
    { id: 'labor', name: 'Hourly labor', unit: 'hour' as const, unitCents: 91327 },
    { id: 'trip', name: 'Trip fee', unit: 'flat' as const, unitCents: 4500 },
  ],
  estimates: { 'carpet-job': { lines: [], depositOn: false, scope: { notes: 'Patch torn carpet in the hallway.' } } },
  captures: [
    { id: 'note', jobId: 'carpet-job', kind: 'note' as const, date: '2026-11-16', text: 'There are two damaged patches.' },
    { id: 'other-note', jobId: 'other-job', kind: 'note' as const, date: '2026-11-16', text: 'Unrelated job details.' },
  ],
};
const t = (key: string) => key;

describe('estimate job recognition', () => {
  it('includes carpet repair for a plumber and reads the job description and its notes', () => {
    const input = guessInputFor(state, job, t);
    assert.equal(input.title, 'Carpet reapir');
    assert.equal(input.note, 'Repair the carpet seam.');
    assert.deepEqual(input.notes, ['Patch torn carpet in the hallway.', 'There are two damaged patches.']);
    assert.ok(input.trades.find((trade) => trade.id === 'flooring')?.jobTypes.some((type) => type.id === 'carpetRepair'));
    assert.deepEqual(state.profile.trades, ['plumbing']);
    assert.equal(JSON.stringify(input).includes('91327'), false);
  });

  it('accepts the suggested work type while keeping quantities on the existing price list', () => {
    const input = guessInputFor(state, job, t);
    const checked = checkGuess({
      tradeId: 'flooring', jobTypeId: 'carpetRepair',
      quantities: [{ itemId: 'carpet-repair', qtyHundredths: 200 }, { itemId: 'trip', qtyHundredths: 100 }],
    }, input.trades.map((trade) => trade.id), input.items.map((item) => item.id));
    assert.deepEqual(checked, {
      tradeId: 'flooring', jobTypeId: 'carpetRepair', quantities: [{ itemId: 'trip', qtyHundredths: 100 }],
    });
  });
});

/** An empty signed-out business: the chat reads the example jobs. */
function emptyState(): State {
  return {
    payments: [], opened: {}, online: { connected: false, walletReady: false, bankReady: false },
    mode: 'example', sentInvoices: [], paidInvoices: [], issuedInvoices: {},
    settings: { markupBps: 2000, tax: { rateBps: 0, labor: false, materials: false }, dueDays: 15, depositBps: 3000 },
    estimates: {}, invoiceBilling: {}, reopenedJobs: [], signed: {}, declinedChanges: [],
    timeEntries: [], workItems: [], assignments: {}, acceptedSuggestions: [], fixedNames: {}, markupOff: {},
    skippedEstimates: [], dismissedSuggestions: [], materialsMode: {}, showLocation: {}, invoiceSummaries: {},
    voiceConfirmed: false, captures: [], photos: [], cardFee: false, aiScope: false,
    businessId: null, version: 0, syncError: null, priceList: [], localSave: 'confirmed', pendingSaves: 0,
    profile: { businessName: 'Test repair', phone: '', trades: ['handyman'], pricing: 'flat', rateCents: 8500, onboarded: true },
  };
}

describe('KILN chat languages', () => {
  const said = [{ role: 'owner' as const, text: 'How many hours?' }];

  it('puts each job’s customer language on it, and the owner’s language only when given', () => {
    const input = assistantInput(emptyState(), 'en', said, null);
    assert.ok(input.jobs.length > 0);
    for (const j of input.jobs) assert.equal(j.lang, customerOf(sample.jobs.find((x) => x.id === j.id)!).lang);
    assert.ok(input.jobs.some((j) => j.lang === 'es') && input.jobs.some((j) => j.lang === 'en'));
    assert.equal('ownerLang' in input, false);
    assert.equal(assistantInput(emptyState(), 'en', said, null, 'pt-BR').ownerLang, 'pt-BR');
  });

  it('gives crew jobs their customer language too', () => {
    const jobs = [{ id: 'j', title: 'Deck', address: '1 Main', customer_name: 'Ana', customer_lang: 'es' as const, is_open: true }];
    const input = crewAssistantInput('en', said, null, jobs, [], 'pt-BR');
    assert.equal(input.jobs[0].lang, 'es');
    assert.equal(input.ownerLang, 'pt-BR');
  });
});
