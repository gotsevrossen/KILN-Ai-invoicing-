import { applyMarkup, documentTotals, lineTotal, percentOf, splitByWeights, type Cents, type Totals } from '../lib/money.ts';
import { jobEarnings, type Earnings } from '../lib/profit.ts';
import { composeInvoiceLines, defaultBilling, estimateLines, receiptShares, workLines } from '../lib/billing.ts';
import { businessDate, invoiceDaysPastDue, localDate } from '../lib/invoice-aging.ts';

import * as sample from './sample.ts';
import type { State } from './store';
import type { ChangeOrder, Customer, DocLine, EstimateDraft, Invoice, Job, Receipt, ReceiptItem, WorkItem } from './types';

// Read-only views over the example data plus what the owner changed this session.

export function jobById(id: string): Job {
  const job = sample.jobs.find((j) => j.id === id);
  if (!job) throw new Error(`No job ${id}`);
  return job;
}

export function customerById(id: string): Customer {
  const c = sample.customers.find((x) => x.id === id);
  if (!c) throw new Error(`No customer ${id}`);
  return c;
}

export const customerOf = (job: Job) => customerById(job.customerId);

export function receiptById(id: string): Receipt {
  const r = sample.receipts.find((x) => x.id === id);
  if (!r) throw new Error(`No receipt ${id}`);
  return r;
}

export function receiptItemById(id: string): ReceiptItem {
  for (const r of sample.receipts) {
    const item = r.items.find((i) => i.id === id);
    if (item) return item;
  }
  throw new Error(`No receipt item ${id}`);
}

export const invoiceForJob = (jobId: string): Invoice | undefined => sample.invoices.find((i) => i.jobId === jobId);
export const invoiceById = (id: string): Invoice | undefined => sample.invoices.find((i) => i.id === id);
export const changeOrdersForJob = (jobId: string): ChangeOrder[] => sample.changeOrders.filter((c) => c.jobId === jobId);

/**
 * A job made by accident can be deleted. One with a sent estimate or invoice, or a change order
 * the customer answered, is a business record and stays (the server refuses too).
 */
export function canDeleteJob(state: State, job: Job): boolean {
  if (job.baseStatus !== 'live') return false;
  if (state.estimates[job.id]?.sent || sample.customerEstimates.some((e) => e.jobId === job.id)) return false;
  if (changeOrdersForJob(job.id).some((c) => state.signed[c.id] || state.declinedChanges.includes(c.id))) return false;
  return !sample.invoices.some((i) => i.jobId === job.id && state.sentInvoices.includes(i.id));
}
export const changeOrderById = (id: string): ChangeOrder | undefined => sample.changeOrders.find((c) => c.id === id);

// Is the record in memory yet? A page opened from a link or a browser refresh can arrive
// before the signed-in business has loaded; the page waits instead of crashing.
export const hasJob = (id: string): boolean => sample.jobs.some((j) => j.id === id);
export const hasReceipt = (id: string): boolean => sample.receipts.some((r) => r.id === id);
export const hasInvoice = (id: string): boolean => { const i = invoiceById(id); return !!i && hasJob(i.jobId); };
export const hasChangeOrder = (id: string): boolean => { const c = changeOrderById(id); return !!c && hasJob(c.jobId); };
/** A customer estimate opens by its own id (sent) or by its job's id (draft preview). */
export const hasCustomerEstimate = (id: string): boolean => hasJob(sample.customerEstimates.find((e) => e.id === id)?.jobId ?? id);

export function hoursFor(state: State, jobId: string): number {
  return state.timeEntries.filter((t) => t.jobId === jobId).reduce((a, t) => a + t.hundredths, 0);
}

export const workItemsFor = (state: State, jobId: string): WorkItem[] => state.workItems.filter((w) => w.jobId === jobId);

/** What the work typed in on a job adds up to, before tax. */
export function workTotal(state: State, jobId: string): Cents {
  return documentTotals(workLines(workItemsFor(state, jobId)), { rateBps: 0, labor: false, materials: false }).subtotal;
}

/** Work can be added or removed until the job's invoice is sent. */
export function workLocked(state: State, jobId: string): boolean {
  return sample.invoices.some((i) => i.jobId === jobId && state.sentInvoices.includes(i.id));
}

/**
 * Money from the customer for one invoice: paid (Apple Pay, Google Pay, bank that went through, or
 * cash) and a bank payment still on its way. How it was paid is the latest successful payment's.
 */
export function paidOnline(state: State, invoiceId: string) {
  const jobId = sample.invoices.find((invoice) => invoice.id === invoiceId)?.jobId;
  const seen = new Set<string>();
  const mine = state.payments.filter((payment) => {
    const belongs = payment.invoiceId === invoiceId || (!!jobId && payment.jobId === jobId);
    if (!belongs || seen.has(payment.id)) return false;
    seen.add(payment.id);
    return true;
  });
  const paid = mine.filter((p) => p.status === 'succeeded');
  const lastReceipt = paid.findLast((p) => p.amountCents > 0);
  return {
    paid: paid.reduce((a, p) => a + p.amountCents, 0),
    pending: mine.filter((p) => p.status === 'processing').reduce((a, p) => a + p.amountCents, 0),
    method: lastReceipt?.method ?? null,
    alternativeMethod: lastReceipt?.alternativeMethod,
    refunded: -paid.filter((payment) => payment.adjustment === 'refund').reduce((total, payment) => total + payment.amountCents, 0),
    chargedBack: -paid.filter((payment) => payment.adjustment === 'dispute').reduce((total, payment) => total + payment.amountCents, 0),
    disputeOpen: mine.some((payment) => payment.disputeOpen),
    failed: mine.some((p) => p.status === 'failed') && !paid.length,
  };
}

/** Active jobs that can still take hours, notes, photos and receipt items: their invoice isn't sent. */
export function openJobs(state: State): Job[] {
  return sample.jobs.filter((j) => j.group === 'active' && !workLocked(state, j.id));
}

/** What this job pays for an item: its even share if the item was split across jobs. */
/**
 * What an item really cost: its price plus its share of the receipt's tax.
 * The tax is split across the receipt's items by price, to the cent (the shares add
 * back to the receipt's tax exactly). This is the cost that goes on jobs and gets markup.
 */
export function itemCostWithTax(item: ReceiptItem): Cents {
  const receipt = sample.receipts.find((r) => r.items.some((i) => i.id === item.id));
  if (!receipt || receipt.taxCents === 0) return item.costCents;
  // a receipt of free items can still carry tax: split it evenly
  const weights = receipt.items.map((i) => i.costCents);
  const shares = splitByWeights(receipt.taxCents, weights.some((w) => w > 0) ? weights : weights.map(() => 1));
  return item.costCents + shares[receipt.items.findIndex((i) => i.id === item.id)];
}

export function shareOf(state: State, item: ReceiptItem, jobId: string): Cents {
  const a = state.assignments[item.id];
  if (!a || a.type !== 'jobs') return 0;
  const index = a.jobIds.indexOf(jobId);
  if (index === -1) return 0;
  return receiptShares(itemCostWithTax(item), a)[index];
}

export function partsCost(state: State, jobId: string): Cents {
  let sum = 0;
  for (const r of sample.receipts) for (const item of r.items) sum += shareOf(state, item, jobId);
  return sum;
}

/** Receipts with at least one item on this job, and how many. */
export function receiptsOnJob(state: State, jobId: string) {
  return sample.receipts
    .map((r) => {
      const items = r.items.filter((i) => shareOf(state, i, jobId) > 0);
      return { receipt: r, items, cost: items.reduce((a, i) => a + shareOf(state, i, jobId), 0) };
    })
    .filter((x) => x.items.length > 0);
}

export function billedPrice(state: State, item: ReceiptItem, jobId: string): Cents {
  const share = shareOf(state, item, jobId) || itemCostWithTax(item);
  return state.markupOff[item.id] ? share : applyMarkup(share, state.settings.markupBps);
}

/**
 * An invoice's lines, built from the job right now: the signed estimate, signed
 * change orders, logged hours (hourly jobs), fees, and receipt items with markup.
 */
export function invoiceLines(state: State, invoice: Invoice): DocLine[] {
  const issued = state.issuedInvoices[invoice.id];
  if (issued) return issued.lines;
  const job = jobById(invoice.jobId);
  const draft = state.estimates[job.id];
  const changes = changeLines(state, job.id);
  const materialIds = invoice.materialItemIds
    ? [...invoice.materialItemIds]
    : receiptsOnJob(state, job.id).flatMap((r) => r.items.map((i) => i.id));
  if (invoice.suggestion && state.acceptedSuggestions.includes(invoice.suggestion.id)) {
    materialIds.push(invoice.suggestion.receiptItemId);
  }
  return composeInvoiceLines({ job, estimate: draft, billing: invoiceBilling(state, invoice),
    hours: hoursFor(state, job.id), laborDescription: invoice.laborDescription, fees: invoice.fees, changes,
    work: workLines(workItemsFor(state, job.id)), materials: materialLines(state, job.id, materialIds) });
}

/** Signed change orders as invoice lines. */
function changeLines(state: State, jobId: string): DocLine[] {
  return changeOrdersForJob(jobId).filter((co) => state.signed[co.id])
    .map((co) => ({ id: co.id, kind: 'labor', description: co.description, qtyHundredths: 100, unitCents: co.amountCents }));
}

/** Receipt items as invoice lines, at cost plus markup. */
function materialLines(state: State, jobId: string, itemIds: string[]): DocLine[] {
  const materials: DocLine[] = [];
  for (const id of new Set(itemIds)) {
    const item = receiptItemById(id);
    const name = item.qtyLabel && item.qtyLabel !== '× 1' ? `${item.name} ${item.qtyLabel}` : item.name;
    materials.push({ id, kind: 'material', description: state.fixedNames[id] ?? name, qtyHundredths: 100, unitCents: billedPrice(state, item, jobId) });
  }
  return materials;
}

/**
 * Job profitability from data KILN already has: the invoice's lines once there is one; before
 * that, the same lines the invoice would get (logged hours x the job's rate, the signed estimate,
 * signed changes, work done, receipts with markup). Costs are the receipts sorted to the job.
 */
export function jobProfit(state: State, jobId: string): Earnings & { fromInvoice: boolean } {
  const job = jobById(jobId);
  const invoice = invoiceForJob(jobId);
  const lines = invoice ? invoiceLines(state, invoice) : draftLines(state, job);
  const changeIds = new Set(changeOrdersForJob(jobId).map((co) => co.id));
  const sum = (pick: (line: DocLine) => boolean) => lines.filter(pick).reduce((a, l) => a + lineTotal(l.qtyHundredths, l.unitCents), 0);
  // Issued invoice lines get new IDs in the database. A negative labor line is a credit.
  const isWork = (l: DocLine) => l.unitCents < 0 || l.id.startsWith('work-') || changeIds.has(l.id);
  return {
    ...jobEarnings({
      laborCents: sum((l) => l.kind !== 'material' && !isWork(l)),
      workCents: sum((l) => l.kind !== 'material' && isWork(l)),
      materialCostCents: partsCost(state, jobId),
      materialBilledCents: sum((l) => l.kind === 'material'),
    }),
    fromInvoice: !!invoice,
  };
}

export function invoiceBilling(state: State, invoice: Invoice) {
  const saved = state.invoiceBilling[invoice.id];
  if (saved) return saved;
  const estimate = state.estimates[invoice.jobId];
  const billing = defaultBilling(!!estimate?.signed);
  // nothing to decide without receipt items or hourly labor: don't send the owner to a page with no question on it
  const hourly = jobById(invoice.jobId)?.pricing === 'hourly' && (hoursFor(state, invoice.jobId) > 0 || !!estimate?.lines.some((line) =>
    !line.excluded && (line.kind ?? 'labor') === 'labor' && line.unit === 'hour'));
  return hourly || partsCost(state, invoice.jobId) > 0 ? billing : { ...billing, reviewed: true };
}

export function invoiceSummary(state: State, invoice: Invoice): string {
  return state.issuedInvoices[invoice.id]?.summary ?? state.invoiceSummaries[invoice.id] ?? invoice.summary;
}

export function documentScope(state: State, job: Job) {
  const estimate = state.estimates[job.id];
  if (estimate?.sent && !estimate.declinedAt) return estimate.scope;
  const defaults = state.profile.documentTerms;
  return {
    ...estimate?.scope,
    terms: job.documentTerms?.terms?.trim() ?? defaults?.terms?.trim() ?? '',
    warranty: job.documentTerms?.warranty?.trim() ?? defaults?.warranty?.trim() ?? '',
  };
}

export function invoiceTax(state: State, invoice: Invoice) {
  return state.issuedInvoices[invoice.id]?.tax ?? state.estimates[invoice.jobId]?.tax ?? state.settings.tax;
}

/** What KILN built the invoice from, for the "built from" line. */
export function invoiceSources(state: State, invoice: Invoice) {
  if (invoice.sources) return invoice.sources;
  const jobId = invoice.jobId;
  const photos =
    sample.timeline.reduce((a, x) => (x.jobId === jobId && x.kind === 'photos' ? a + x.tags.length : a), 0) +
    state.captures.filter((c) => c.jobId === jobId && c.kind === 'photo').length +
    state.photos.filter((p) => p.jobId === jobId).length;
  const voice =
    sample.timeline.filter((x) => x.jobId === jobId && x.kind === 'voice').length +
    state.captures.filter((c) => c.jobId === jobId && c.kind === 'voice').length;
  return { photos, voice, receipts: receiptsOnJob(state, jobId).length };
}

export function invoiceTotals(state: State, invoice: Invoice): Totals {
  const totals = documentTotals(invoiceLines(state, invoice), invoiceTax(state, invoice));
  const paid = Math.max(paidOnline(state, invoice.id).paid, state.paidInvoices.includes(invoice.id) ? totals.total : 0);
  return { ...totals, paid, due: Math.max(0, totals.total - paid) };
}

export function suggestionOpen(state: State, invoice: Invoice): boolean {
  const s = invoice.suggestion;
  return !!s && !state.acceptedSuggestions.includes(s.id) && !state.dismissedSuggestions.includes(s.id);
}

export function changeOrderTotal(co: ChangeOrder): Cents {
  return co.baseCents + co.amountCents;
}

/** Change-order approval shows the pre-tax base; tax stays in document totals. */
export function changeOrderBase(state: State, job: Job): Cents {
  const invoice = invoiceForJob(job.id);
  if (invoice) return documentTotals(invoiceLines(state, invoice), { rateBps: 0, labor: false, materials: false }).subtotal;
  const saved = state.estimates[job.id] ? undefined : sample.customerEstimates.find((estimate) => estimate.jobId === job.id);
  if (saved) {
    const approved = changeOrdersForJob(job.id).filter((co) => state.signed[co.id]).reduce((sum, co) => sum + co.amountCents, 0);
    return documentTotals(saved.lines, { rateBps: 0, labor: false, materials: false }).subtotal + approved;
  }
  // the signed estimate plus approved changes and extra work; without one, what the job comes to so far
  return Math.max(job.amountCents ?? 0, soFar(state, job));
}

/** What the invoice would come to right now, before tax. */
function soFar(state: State, job: Job): Cents {
  return documentTotals(draftLines(state, job), { rateBps: 0, labor: false, materials: false }).subtotal;
}

/** The lines the job's invoice would get if it were made now. */
function draftLines(state: State, job: Job): DocLine[] {
  return composeInvoiceLines({
    job, estimate: state.estimates[job.id], billing: defaultBilling(!!state.estimates[job.id]?.signed),
    hours: hoursFor(state, job.id), laborDescription: '', fees: [], changes: changeLines(state, job.id),
    work: workLines(workItemsFor(state, job.id)),
    materials: materialLines(state, job.id, receiptsOnJob(state, job.id).flatMap((r) => r.items.map((i) => i.id))),
  });
}

export function estimateDraft(state: State, jobId: string): EstimateDraft {
  return state.estimates[jobId] ?? { lines: [], depositOn: true, depositBps: state.settings.depositBps, sent: false, signed: false };
}

/** Included priced lines for totals; estimateReady separately blocks unresolved issue/signing. */
export function estimateDocLines(draft: EstimateDraft): DocLine[] {
  return estimateLines(draft);
}

export function estimateTotals(state: State, jobId: string) {
  const draft = estimateDraft(state, jobId);
  const totals = documentTotals(estimateDocLines(draft), draft.tax ?? state.settings.tax);
  return { ...totals, deposit: draft.depositOn ? percentOf(totals.total, draft.depositBps) : 0 };
}

export type JobStatus =
  | 'invoiceReady'
  | 'sent'
  | 'needsSignature'
  | 'inProgress'
  | 'estimateSent'
  | 'overdue'
  | 'repeat'
  | 'viewed'
  | 'paid'
  | 'needsEstimate';

/** The steps every job moves through. */
export type Stage = 'estimate' | 'work' | 'invoice' | 'paid';
export type StageDetail = 'estimateDraft' | 'estimateWaiting' | 'working' | 'invoiceDraft' | 'invoiceSent' | 'paid';

export function jobStage(state: State, job: Job): { stage: Stage; detail: StageDetail } {
  if (job.baseStatus === 'paid') return { stage: 'paid', detail: 'paid' };
  const invoice = invoiceForJob(job.id);
  if (invoice) {
    if (state.paidInvoices.includes(invoice.id)) return { stage: 'paid', detail: 'paid' };
    const sent = state.sentInvoices.includes(invoice.id);
    // taken back to work from an unsent draft; once sent, there's no going back
    if (!sent && state.reopenedJobs.includes(job.id)) return { stage: 'work', detail: 'working' };
    return { stage: 'invoice', detail: sent ? 'invoiceSent' : 'invoiceDraft' };
  }
  if (job.baseStatus === 'overdue' || job.baseStatus === 'viewed') return { stage: 'invoice', detail: 'invoiceSent' };
  if (job.baseStatus === 'repeat') return { stage: 'work', detail: 'working' };
  if (job.baseStatus === 'estimateSent') return { stage: 'estimate', detail: 'estimateWaiting' };
  const draft = state.estimates[job.id];
  if (draft?.signed || state.skippedEstimates.includes(job.id) || changeOrdersForJob(job.id).length > 0) {
    return { stage: 'work', detail: 'working' };
  }
  return { stage: 'estimate', detail: draft?.sent ? 'estimateWaiting' : 'estimateDraft' };
}

/** Saved invoice dates/terms drive aging; example-only jobs retain their fixed status. */
export function jobOverdueDays(state: State, job: Job, today = businessDate(state.mode, sample.TODAY)): number {
  if (job.baseStatus === 'paid') return 0;
  const invoice = invoiceForJob(job.id);
  if (!invoice) return job.baseStatus === 'overdue' ? job.overdueDays ?? 0 : 0;
  return invoiceDaysPastDue({ issued: state.issuedInvoices[invoice.id],
    sent: state.sentInvoices.includes(invoice.id), paid: state.paidInvoices.includes(invoice.id),
    dueCents: invoiceTotals(state, invoice).due }, today);
}

export function jobStatus(state: State, job: Job): JobStatus {
  if (job.baseStatus !== 'live') return job.baseStatus;
  const invoice = invoiceForJob(job.id);
  if (invoice) {
    if (state.paidInvoices.includes(invoice.id)) return 'paid';
    if (state.sentInvoices.includes(invoice.id)) return jobOverdueDays(state, job) > 0 ? 'overdue' : 'sent';
    if (!state.reopenedJobs.includes(job.id)) return 'invoiceReady';
  }
  if (changeOrdersForJob(job.id).some((co) => !state.signed[co.id] && !state.declinedChanges.includes(co.id))) return 'needsSignature';
  const { detail } = jobStage(state, job);
  if (detail === 'estimateDraft') return 'needsEstimate';
  if (detail === 'estimateWaiting') return 'estimateSent';
  return 'inProgress';
}

/** Which Jobs tab a job shows under, now. */
export function jobGroup(state: State, job: Job): Job['group'] {
  const { stage, detail } = jobStage(state, job);
  if (stage === 'paid') return 'paid';
  if (detail === 'invoiceSent') return 'done';
  return job.group;
}

export function jobAmount(state: State, job: Job): Cents {
  const invoice = invoiceForJob(job.id);
  if (invoice) return invoiceTotals(state, invoice).total;
  const draft = state.estimates[job.id];
  const cos = changeOrdersForJob(job.id);
  if (!draft && cos.length) return cos.reduce((a, co) => a + (state.signed[co.id] ? co.amountCents : 0), cos[0].baseCents);
  const est = sample.customerEstimates.find((e) => e.jobId === job.id);
  if (est) return documentTotals(est.lines, { rateBps: 0, labor: false, materials: false }).total;
  // an unsigned estimate shows its own price until work starts
  if (draft?.lines.length && !draft.signed && jobStage(state, job).stage === 'estimate') return estimateTotals(state, job.id).total;
  return Math.max(job.amountCents ?? 0, documentTotals(draftLines(state, job), draft?.tax ?? state.settings.tax).total);
}

/**
 * A receipt typed in with a mistake can be deleted, unless an item on it went to a job whose
 * invoice was sent, or an invoice draft points at one of its items.
 */
export function canDeleteReceipt(state: State, receipt: Receipt): boolean {
  const ids = new Set(receipt.items.map((i) => i.id));
  if (sample.invoices.some((i) => i.materialItemIds?.some((id) => ids.has(id)) || (i.suggestion && ids.has(i.suggestion.receiptItemId)))) return false;
  return !receipt.items.some((item) => {
    const a = state.assignments[item.id];
    return a?.type === 'jobs' && a.jobIds.some((jobId) => workLocked(state, jobId));
  });
}

export function unsortedItems(state: State, receipt: Receipt): ReceiptItem[] {
  return receipt.items.filter((i) => !state.assignments[i.id]);
}

/** What the customer still owes on this job. */
export function owedOn(state: State, job: Job): Cents {
  const invoice = invoiceForJob(job.id);
  return invoice ? invoiceTotals(state, invoice).due : jobAmount(state, job);
}

export function homeSummary(state: State) {
  let owed = 0;
  let overdueCount = 0;
  let overdueCents = 0;
  let paidCents = 0;
  for (const job of sample.jobs) {
    const status = jobStatus(state, job);
    const remaining = owedOn(state, job);
    if (status === 'overdue') {
      overdueCount += 1;
      overdueCents += remaining;
    }
    if (status === 'overdue' || status === 'viewed' || status === 'sent') owed += remaining;
    if (state.mode === 'example' && status === 'paid') paidCents += jobAmount(state, job);
  }
  // "Paid in December" is what came in this month, deposits and part payments included
  if (state.mode === 'connected') {
    const month = businessDate(state.mode, sample.TODAY).slice(0, 7);
    for (const p of state.payments) if (p.status === 'succeeded' && localDate(p.paidAt).slice(0, 7) === month) paidCents += p.amountCents;
  }
  return { owed, overdueCount, overdueCents, paidCents };
}

/** Which tax label to show: on everything, labor only, or materials only. Null when nothing is taxed. */
export function taxScope(state: State, invoice?: Invoice): 'all' | 'labor' | 'materials' | null {
  const tax = invoice ? invoiceTax(state, invoice) : state.settings.tax;
  if (tax.rateBps === 0 || (!tax.labor && !tax.materials)) return null;
  if (tax.labor && tax.materials) return 'all';
  return tax.labor ? 'labor' : 'materials';
}
