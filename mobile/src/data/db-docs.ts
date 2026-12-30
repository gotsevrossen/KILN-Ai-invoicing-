import * as Device from 'expo-device';
import { Platform } from 'react-native';

import type { LineKind, TaxRule } from '@/lib/money';
import { localDate } from '@/lib/invoice-aging';
import { confirmDecline, type ChangeAnswer } from '@/lib/change-order-decline';

import { allRows, db, ok, one } from './db-client';
import type {
  Assignment, ChangeOrder, DocLine, EstimateDraft, EstimateLine, Invoice, InvoiceBilling, InvoiceSnapshot,
  JobScope, Receipt, ReceiptItem, TimeEntry, Unit, WorkItem,
} from './types';

// Hours, notes, work done, estimates, change orders, receipts, and invoices. Row Level Security on the
// server keeps every query inside the signed-in owner's business, and the server's checks
// refuse edits to sent or signed documents even if the app tried. Signing, sending an invoice,
// and marking it paid are each one server step (migration 20261026120000_lock_records.sql):
// all of it is saved or none of it is.

// ---------------------------------------------------------------- helpers

export { localDate };

/** Recorded with a signature. The server adds the network address and the signed document's fingerprint. */
function deviceInfo(): string {
  return [Platform.OS, Device.osVersion, Device.modelName].filter(Boolean).join(' · ').slice(0, 200);
}

async function audit(businessId: string, action: string, entity: string, entityId: string): Promise<void> {
  const { data } = await db().auth.getSession();
  const actor = data.session?.user.id;
  if (!actor) return;
  ok(await db().from('audit_log').insert({ business_id: businessId, actor, action, entity, entity_id: entityId }));
}

/** Only the known text fields of a saved scope (the database stores it as free-form JSON). */
function scopeFrom(value: unknown): JobScope | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const v = value as Record<string, unknown>;
  const scope: JobScope = {};
  for (const key of ['notes', 'location', 'details', 'exclusions', 'tradeId', 'jobTypeId', 'terms', 'warranty'] as const) {
    if (typeof v[key] === 'string') (scope as Record<string, string>)[key] = v[key] as string;
  }
  return Object.keys(scope).length ? scope : undefined;
}

const taxFrom = (r: { tax_rate_bps: number | null; tax_labor: boolean | null; tax_materials: boolean | null }): TaxRule | undefined =>
  r.tax_rate_bps === null ? undefined : { rateBps: r.tax_rate_bps, labor: !!r.tax_labor, materials: !!r.tax_materials };

function appendToGroup<T>(groups: Map<string, T[]>, key: string, item: T): void {
  const group = groups.get(key);
  if (group) group.push(item);
  else groups.set(key, [item]);
}

// ---------------------------------------------------------------- loading

interface TimeRow { id: string; job_id: string; worked_on: string; hundredths: number; note: string }
interface NoteRow { id: string; job_id: string; body: string; created_at: string }
interface WorkRow {
  id: string; job_id: string; worked_on: string; price_item_ref: string | null; description: string; unit: Unit;
  qty_hundredths: number; unit_cents: number; kind: LineKind;
}
interface EstimateRow {
  id: string; job_id: string; number: string; deposit_on: boolean; deposit_bps: number; sent_at: string | null; signed_at: string | null;
  scope: unknown; tax_rate_bps: number | null; tax_labor: boolean | null; tax_materials: boolean | null;
  declined_at: string | null;
}
interface EstimateLineRow {
  id: string; estimate_id: string; price_item_ref: string | null; description: string; unit: Unit; qty_hundredths: number;
  unit_cents: number | null; from_voice: boolean; kind: LineKind; excluded: boolean;
}
interface ChangeRow {
  id: string; job_id: string; number: number; description: string; amount_cents: number; base_cents: number;
  signed_at: string | null; declined_at: string | null;
}
interface SignatureRow { document_type: 'estimate' | 'change_order'; document_id: string; signer_name: string; signed_at: string }
interface InvoiceRow {
  proof_photo_ids: string[] | null;
  issued_alternative_methods: InvoiceSnapshot['alternativeMethods'] | null;
  id: string; job_id: string; number: string; summary: string; materials_mode: 'items' | 'total'; show_location: boolean;
  sent_at: string | null; paid_at: string | null; labor_description: string;
  labor_basis: 'actual' | 'estimate' | null; materials_basis: 'included' | 'additional' | null; billing_reviewed: boolean | null;
  tax_rate_bps: number | null; tax_labor: boolean | null; tax_materials: boolean | null;
  issued_scope: unknown; excluded_scope: string[]; due_days: number | null; issued_on: string | null;
  issued_address: string | null; issued_work_order: string | null;
}
interface InvoiceLineRow { id: string; invoice_id: string; kind: LineKind; description: string; qty_hundredths: number; unit_cents: number; unit: Unit | null }
interface ReceiptRow { id: string; store: string; receipt_number: string; purchased_on: string | null; tax_cents: number; created_at: string }
interface ReceiptItemRow {
  id: string; receipt_id: string; line: number; name: string; qty_label: string; cost_cents: number; flagged: boolean;
  assignment: 'jobs' | 'personal' | 'overhead' | null; markup_off: boolean; fixed_name: string | null;
}
interface ItemJobRow { receipt_item_id: string; job_id: string; weight: number }

export interface LoadedDocs {
  timeEntries: TimeEntry[];
  notes: { id: string; jobId: string; text: string; date: string }[];
  workItems: WorkItem[];
  estimates: Record<string, EstimateDraft>;
  skippedEstimates: string[];
  reopenedJobs: string[];
  changeOrders: ChangeOrder[];
  signed: Record<string, { name: string; at: string }>;
  declinedChanges: string[];
  invoices: Invoice[];
  sentInvoices: string[];
  paidInvoices: string[];
  issuedInvoices: Record<string, InvoiceSnapshot>;
  invoiceDueDays: Record<string, number>;
  invoiceProofPhotos: Record<string, string[]>;
  invoiceBilling: Record<string, InvoiceBilling>;
  materialsMode: Record<string, 'items' | 'total'>;
  showLocation: Record<string, boolean>;
  receipts: Receipt[];
  assignments: Record<string, Assignment>;
  fixedNames: Record<string, string>;
  markupOff: Record<string, boolean>;
}

/** Everything saved on the business's jobs. Job flags (skipped, reopened) come with the jobs. */
export async function loadDocs(): Promise<LoadedDocs> {
  const [times, notes, work, estimates, estLines, changes, signatures, invoices, invLines, receipts, items, itemJobs] = await Promise.all([
    allRows<TimeRow>((from, to) => db().from('time_entries').select('id, job_id, worked_on, hundredths, note').order('created_at').order('id').range(from, to).returns<TimeRow[]>()),
    allRows<NoteRow>((from, to) => db().from('notes').select('id, job_id, body, created_at').order('created_at').order('id').range(from, to).returns<NoteRow[]>()),
    allRows<WorkRow>((from, to) => db().from('work_items').select('id, job_id, worked_on, price_item_ref, description, unit, qty_hundredths, unit_cents, kind').order('created_at').order('id').range(from, to).returns<WorkRow[]>()),
    allRows<EstimateRow>((from, to) => db().from('estimates').select('id, job_id, number, deposit_on, deposit_bps, sent_at, signed_at, declined_at, scope, tax_rate_bps, tax_labor, tax_materials').order('id').range(from, to).returns<EstimateRow[]>()),
    allRows<EstimateLineRow>((from, to) => db().from('estimate_lines').select('id, estimate_id, price_item_ref, description, unit, qty_hundredths, unit_cents, from_voice, kind, excluded').order('position').order('id').range(from, to).returns<EstimateLineRow[]>()),
    allRows<ChangeRow>((from, to) => db().from('change_orders').select('id, job_id, number, description, amount_cents, base_cents, signed_at, declined_at').order('number').order('id').range(from, to).returns<ChangeRow[]>()),
    allRows<SignatureRow>((from, to) => db().from('signatures').select('document_type, document_id, signer_name, signed_at').order('id').range(from, to).returns<SignatureRow[]>()),
    allRows<InvoiceRow>((from, to) => db().from('invoices').select('id, job_id, number, summary, materials_mode, show_location, sent_at, paid_at, labor_description, labor_basis, materials_basis, billing_reviewed, tax_rate_bps, tax_labor, tax_materials, issued_scope, excluded_scope, due_days, issued_on, issued_address, issued_work_order, issued_alternative_methods, proof_photo_ids').order('created_at').order('id').range(from, to).returns<InvoiceRow[]>()),
    allRows<InvoiceLineRow>((from, to) => db().from('invoice_lines').select('id, invoice_id, kind, description, qty_hundredths, unit_cents, unit').order('position').order('id').range(from, to).returns<InvoiceLineRow[]>()),
    allRows<ReceiptRow>((from, to) => db().from('receipts').select('id, store, receipt_number, purchased_on, tax_cents, created_at').order('created_at', { ascending: false }).order('id').range(from, to).returns<ReceiptRow[]>()),
    allRows<ReceiptItemRow>((from, to) => db().from('receipt_items').select('id, receipt_id, line, name, qty_label, cost_cents, flagged, assignment, markup_off, fixed_name').order('line').order('id').range(from, to).returns<ReceiptItemRow[]>()),
    allRows<ItemJobRow>((from, to) => db().from('receipt_item_jobs').select('receipt_item_id, job_id, weight').order('receipt_item_id').order('job_id').range(from, to).returns<ItemJobRow[]>()),
  ]);

  const docs: LoadedDocs = {
    timeEntries: (ok(times) ?? []).map((r) => ({ id: r.id, jobId: r.job_id, date: r.worked_on, hundredths: r.hundredths, note: r.note })),
    notes: (ok(notes) ?? []).map((r) => ({ id: r.id, jobId: r.job_id, text: r.body, date: localDate(r.created_at) })),
    workItems: (ok(work) ?? []).map((r) => ({
      id: r.id, jobId: r.job_id, date: r.worked_on, priceItemId: r.price_item_ref ?? undefined, description: r.description,
      unit: r.unit, qtyHundredths: r.qty_hundredths, unitCents: r.unit_cents, kind: r.kind,
    })),
    estimates: {},
    skippedEstimates: [],
    reopenedJobs: [],
    changeOrders: [],
    signed: {},
    declinedChanges: [],
    invoices: [],
    sentInvoices: [],
    paidInvoices: [],
    issuedInvoices: {},
    invoiceDueDays: {},
    invoiceProofPhotos: {},
    invoiceBilling: {},
    materialsMode: {},
    showLocation: {},
    receipts: [],
    assignments: {},
    fixedNames: {},
    markupOff: {},
  };

  const linesOf = new Map<string, EstimateLine[]>();
  for (const l of ok(estLines) ?? []) {
    appendToGroup(linesOf, l.estimate_id, {
      id: l.id,
      priceItemId: l.price_item_ref ?? undefined,
      description: l.description,
      unit: l.unit,
      qtyHundredths: l.qty_hundredths,
      unitCents: l.unit_cents,
      fromVoice: l.from_voice || undefined,
      kind: l.kind,
      excluded: l.excluded || undefined,
    });
  }
  for (const e of ok(estimates) ?? []) {
    docs.estimates[e.job_id] = {
      number: e.number,
      lines: linesOf.get(e.id) ?? [],
      depositOn: e.deposit_on,
      depositBps: e.deposit_bps,
      sent: !!e.sent_at,
      signed: !!e.signed_at,
      declinedAt: e.declined_at ?? undefined,
      scope: scopeFrom(e.scope),
      tax: taxFrom(e),
    };
  }

  const changeSigner = new Map((ok(signatures) ?? []).filter((s) => s.document_type === 'change_order').map((s) => [s.document_id, s]));
  for (const c of ok(changes) ?? []) {
    docs.changeOrders.push({ id: c.id, jobId: c.job_id, number: c.number, description: c.description, amountCents: c.amount_cents, baseCents: c.base_cents });
    const sig = changeSigner.get(c.id);
    if (c.signed_at) docs.signed[c.id] = { name: sig?.signer_name ?? '', at: sig?.signed_at ?? c.signed_at };
    if (c.declined_at) docs.declinedChanges.push(c.id);
  }

  const invLinesOf = new Map<string, DocLine[]>();
  for (const l of ok(invLines) ?? []) {
    appendToGroup(invLinesOf, l.invoice_id,
      { id: l.id, kind: l.kind, description: l.description, qtyHundredths: l.qty_hundredths, unitCents: l.unit_cents, unit: l.unit ?? undefined });
  }
  for (const i of ok(invoices) ?? []) {
    docs.invoices.push({ id: i.id, number: i.number, jobId: i.job_id, laborDescription: i.labor_description, fees: [], summary: i.summary });
    docs.materialsMode[i.id] = i.materials_mode;
    if (i.show_location) docs.showLocation[i.id] = true;
    if (!i.sent_at && i.due_days !== null) docs.invoiceDueDays[i.id] = i.due_days;
    if (i.proof_photo_ids) docs.invoiceProofPhotos[i.id] = i.proof_photo_ids;
    if (i.labor_basis && i.materials_basis && i.billing_reviewed !== null) {
      docs.invoiceBilling[i.id] = { labor: i.labor_basis, materials: i.materials_basis, reviewed: i.billing_reviewed };
    }
    if (i.sent_at) {
      docs.sentInvoices.push(i.id);
      docs.issuedInvoices[i.id] = {
        proofPhotoIds: i.proof_photo_ids ?? undefined,
        alternativeMethods: i.issued_alternative_methods ?? undefined,
        lines: invLinesOf.get(i.id) ?? [],
        tax: taxFrom(i) ?? { rateBps: 0, labor: false, materials: false },
        summary: i.summary,
        scope: scopeFrom(i.issued_scope),
        excludedScope: i.excluded_scope,
        materialsMode: i.materials_mode,
        dueDays: i.due_days ?? 0,
        issuedOn: i.issued_on ?? localDate(i.sent_at),
        address: i.issued_address ?? '',
        workOrder: i.issued_work_order ?? undefined,
      };
    }
    if (i.paid_at) docs.paidInvoices.push(i.id);
  }

  const jobsOf = new Map<string, ItemJobRow[]>();
  for (const r of ok(itemJobs) ?? []) appendToGroup(jobsOf, r.receipt_item_id, r);
  const itemsOf = new Map<string, ReceiptItem[]>();
  for (const it of ok(items) ?? []) {
    appendToGroup(itemsOf, it.receipt_id,
      { id: it.id, line: it.line, name: it.name, qtyLabel: it.qty_label, costCents: it.cost_cents, flagged: it.flagged || undefined, likelyJobIds: [] });
    if (it.fixed_name) docs.fixedNames[it.id] = it.fixed_name;
    if (it.markup_off) docs.markupOff[it.id] = true;
    if (it.assignment === 'personal' || it.assignment === 'overhead') docs.assignments[it.id] = { type: it.assignment };
    if (it.assignment === 'jobs') {
      const rows = jobsOf.get(it.id) ?? [];
      if (rows.length) {
        const weights = rows.map((r) => r.weight);
        docs.assignments[it.id] = {
          type: 'jobs',
          jobIds: rows.map((r) => r.job_id),
          // equal weights are an even split
          weights: weights.every((w) => w === weights[0]) ? undefined : weights,
        };
      }
    }
  }
  for (const r of ok(receipts) ?? []) {
    docs.receipts.push({ id: r.id, store: r.store, number: r.receipt_number, date: r.purchased_on ?? localDate(r.created_at), taxCents: r.tax_cents, items: itemsOf.get(r.id) ?? [] });
  }
  return docs;
}

// ---------------------------------------------------------------- jobs

export async function setJobFlags(jobId: string, flags: {
  estimate_skipped?: boolean; reopened?: boolean; document_terms?: string | null; document_warranty?: string | null;
}): Promise<void> {
  ok(await db().from('jobs').update(flags).eq('id', jobId));
}

/** Removes a job and what's on it (the server cascades and refuses jobs with sent or signed documents). */
export async function deleteJob(businessId: string, jobId: string): Promise<void> {
  ok(await db().from('jobs').delete().eq('id', jobId));
  await audit(businessId, 'job.deleted', 'job', jobId);
}

export async function insertTimeEntry(businessId: string, e: TimeEntry): Promise<void> {
  ok(await db().from('time_entries').upsert({ id: e.id, business_id: businessId, job_id: e.jobId, worked_on: e.date, hundredths: e.hundredths, note: e.note.slice(0, 500) }, { onConflict: 'id', ignoreDuplicates: true }));
}

export async function deleteTimeEntry(id: string): Promise<void> {
  ok(await db().from('time_entries').delete().eq('id', id));
}

export async function insertNote(businessId: string, n: { id: string; jobId: string; text: string }): Promise<void> {
  ok(await db().from('notes').upsert({ id: n.id, business_id: businessId, job_id: n.jobId, body: n.text.slice(0, 4000) }, { onConflict: 'id', ignoreDuplicates: true }));
}

/** The server refuses work on a job whose invoice was sent. */
export async function insertWorkItem(businessId: string, w: WorkItem): Promise<void> {
  ok(await db().from('work_items').upsert({
    id: w.id, business_id: businessId, job_id: w.jobId, worked_on: w.date, price_item_ref: w.priceItemId ?? null,
    description: w.description.slice(0, 300), unit: w.unit, qty_hundredths: w.qtyHundredths, unit_cents: w.unitCents, kind: w.kind,
  }, { onConflict: 'id', ignoreDuplicates: true }));
}

export async function deleteWorkItem(id: string): Promise<void> {
  ok(await db().from('work_items').delete().eq('id', id));
}

// ---------------------------------------------------------------- estimates

/** Saves a draft (its row and all its lines) and returns its number, which the server decides. Sent estimates are left alone; the server refuses edits anyway. */
export async function saveEstimate(businessId: string, jobId: string, draft: EstimateDraft): Promise<string | void> {
  if (draft.sent) return;
  const est = one(await db().from('estimates')
    .upsert({
      business_id: businessId,
      job_id: jobId,
      number: draft.number ?? 'E-1001',
      deposit_on: draft.depositOn,
      deposit_bps: draft.depositBps,
      scope: draft.scope ?? {},
    }, { onConflict: 'job_id' })
    .select('id, number')
    .single<{ id: string; number: string }>());
  // lines removed in the app are removed here
  const keep = new Set(draft.lines.map((l) => l.id));
  const saved = ok(await db().from('estimate_lines').select('id').eq('estimate_id', est.id).returns<{ id: string }[]>()) ?? [];
  const removed = saved.map((l) => l.id).filter((id) => !keep.has(id));
  // in small groups: the ids travel in the request's address, which has a length limit
  for (let i = 0; i < removed.length; i += 100) ok(await db().from('estimate_lines').delete().in('id', removed.slice(i, i + 100)));
  if (draft.lines.length) {
    ok(await db().from('estimate_lines').upsert(draft.lines.map((l, position) => ({
      id: l.id,
      business_id: businessId,
      estimate_id: est.id,
      price_item_ref: l.priceItemId ?? null,
      description: l.description.slice(0, 300),
      unit: l.unit,
      qty_hundredths: Math.max(0, l.qtyHundredths),
      unit_cents: l.unitCents,
      from_voice: !!l.fromVoice,
      kind: l.kind ?? 'labor',
      excluded: !!l.excluded,
      position,
    }))));
  }
  return est.number;
}

/** A sent estimate the customer declined (or hasn't answered) goes back to a draft; its old links stop working. */
export async function reviseEstimate(jobId: string): Promise<void> {
  ok(await db().rpc('revise_estimate', { p_job: jobId }));
}

/** The customer said no on the owner's phone. */
export async function declineEstimate(jobId: string): Promise<void> {
  ok(await db().rpc('decline_estimate', { p_job: jobId }));
}

/** Sends it: the server checks every included line is priced and freezes it from here on. */
export async function sendEstimate(businessId: string, jobId: string, tax: TaxRule, scope?: JobScope): Promise<void> {
  const existing = one(await db().from('estimates').select('id,sent_at').eq('job_id', jobId).single<{ id: string; sent_at: string | null }>());
  if (existing.sent_at) return;
  const est = one(await db().from('estimates')
    .update({ sent_at: new Date().toISOString(), tax_rate_bps: tax.rateBps, tax_labor: tax.labor, tax_materials: tax.materials,
      ...(scope ? { scope } : {}) })
    .eq('job_id', jobId).select('id').single<{ id: string }>());
  await audit(businessId, 'estimate.sent', 'estimate', est.id);
}

/** Signed, with the signature and its fingerprint of the saved estimate, in one step. */
export async function signEstimate(jobId: string, signer: string, ink: [number, number][][]): Promise<void> {
  ok(await db().rpc('sign_estimate', { p_job_id: jobId, p_signer: signer.slice(0, 120), p_device: deviceInfo(), p_ink: ink }));
}

// ---------------------------------------------------------------- change orders

/** Returns its number: another phone may have used the one this phone picked. */
export async function insertChangeOrder(businessId: string, co: ChangeOrder): Promise<number> {
  ok(await db().from('change_orders').upsert({
    id: co.id, business_id: businessId, job_id: co.jobId, number: co.number, description: co.description,
    amount_cents: co.amountCents, base_cents: co.baseCents, sent_at: new Date().toISOString(),
  }, { onConflict: 'id', ignoreDuplicates: true }));
  const saved = one(await db().from('change_orders').select('number').eq('id', co.id).single<{ number: number }>());
  await audit(businessId, 'change_order.created', 'change_order', co.id);
  return saved.number;
}

export async function signChangeOrder(changeOrderId: string, signer: string, ink: [number, number][][]): Promise<void> {
  ok(await db().rpc('sign_change_order', { p_id: changeOrderId, p_signer: signer.slice(0, 120), p_device: deviceInfo(), p_ink: ink }));
}

export async function declineChangeOrder(businessId: string, changeOrderId: string): Promise<void> {
  await confirmDecline(async () => {
    const row = ok(await db().from('change_orders')
      .update({ declined_at: new Date().toISOString() }).eq('id', changeOrderId)
      .is('signed_at', null).is('declined_at', null).select('id').maybeSingle<{ id: string }>());
    return row !== null;
  }, async () => ok(await db().from('change_orders').select('signed_at,declined_at')
    .eq('id', changeOrderId).maybeSingle<ChangeAnswer>()));
  await audit(businessId, 'change_order.declined', 'change_order', changeOrderId);
}

// ---------------------------------------------------------------- invoices

/** Returns the invoice's number: the server gives another one when the phone's is already used. */
export async function insertInvoice(businessId: string, invoice: Invoice): Promise<string> {
  ok(await db().from('invoices').upsert({
    id: invoice.id, business_id: businessId, job_id: invoice.jobId, number: invoice.number,
    summary: invoice.summary.slice(0, 4000), labor_description: invoice.laborDescription.slice(0, 300),
  }, { onConflict: 'id', ignoreDuplicates: true }));
  const saved = one(await db().from('invoices').select('number').eq('id', invoice.id).single<{ number: string }>());
  await audit(businessId, 'invoice.created', 'invoice', invoice.id);
  return saved.number;
}

/** Draft changes to billing, materials display, due date, summary or proof photos. */
export async function updateInvoice(invoiceId: string, patch: {
  billing?: InvoiceBilling; materialsMode?: 'items' | 'total'; summary?: string; dueDays?: number | null; proofPhotoIds?: string[];
}): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.billing) {
    row.labor_basis = patch.billing.labor;
    row.materials_basis = patch.billing.materials;
    row.billing_reviewed = patch.billing.reviewed;
  }
  if (patch.dueDays !== undefined) row.due_days = patch.dueDays;
  if (patch.proofPhotoIds !== undefined) row.proof_photo_ids = patch.proofPhotoIds;
  if (patch.materialsMode) row.materials_mode = patch.materialsMode;
  if (patch.summary !== undefined) row.summary = patch.summary.slice(0, 4000);
  // Older builds may have left a location-only edit in the offline queue.
  if (!Object.keys(row).length) return;
  ok(await db().from('invoices').update(row).eq('id', invoiceId));
}

/** Sends it in one step: the lines exactly as sent, and the frozen copy of tax, scope, and due date. */
export async function sendInvoice(invoiceId: string, s: InvoiceSnapshot): Promise<void> {
  ok(await db().rpc('send_invoice', {
    p_invoice_id: invoiceId,
    p_lines: s.lines.map((l) => ({
      kind: l.kind, description: l.description, qty_hundredths: l.qtyHundredths, unit_cents: l.unitCents, unit: l.unit ?? null,
    })),
    p_issued: {
      summary: s.summary.slice(0, 4000),
      materials_mode: s.materialsMode,
      show_location: false,
      tax_rate_bps: s.tax.rateBps,
      tax_labor: s.tax.labor,
      tax_materials: s.tax.materials,
      issued_scope: s.scope ?? null,
      excluded_scope: s.excludedScope ?? [],
      due_days: s.dueDays,
      issued_on: s.issuedOn,
      issued_address: s.address.slice(0, 300),
      issued_work_order: s.workOrder?.slice(0, 60) ?? null,
    },
  }));
}

/** Paid in cash, marked by the owner, with its payment. Apple Pay, Google Pay, and bank payments are saved by the server. */
export async function markInvoicePaid(invoiceId: string, amountCents: number, method: import('@/lib/invoice-payment').AlternativeMethod): Promise<void> {
  ok(await db().rpc('mark_invoice_alternative_paid', { p_invoice: invoiceId, p_amount_cents: amountCents, p_method: method }));
}

export async function recordAlternativePayment(invoiceId: string, amountCents: number, method: import('@/lib/invoice-payment').AlternativeMethod, paymentId: string): Promise<void> {
  ok(await db().rpc('record_invoice_alternative_payment', { p_invoice: invoiceId, p_amount_cents: amountCents, p_method: method, p_payment_id: paymentId }));
}

// ---------------------------------------------------------------- receipts

/** A receipt the owner typed in: the receipt, its items, and the job each item went to (if one). */
export async function insertReceipt(businessId: string, r: Receipt, jobId: string | null): Promise<void> {
  ok(await db().from('receipts').upsert({
    id: r.id, business_id: businessId, store: r.store.slice(0, 120), receipt_number: r.number.slice(0, 60), purchased_on: r.date,
    tax_cents: r.taxCents, total_cents: r.items.reduce((a, i) => a + i.costCents, 0) + r.taxCents, status: 'ready',
  }, { onConflict: 'id', ignoreDuplicates: true }));
  ok(await db().from('receipt_items').upsert(r.items.map((i) => ({
    id: i.id, business_id: businessId, receipt_id: r.id, line: i.line, name: i.name.slice(0, 160), qty_label: i.qtyLabel,
    cost_cents: i.costCents, assignment: jobId ? 'jobs' : null,
  })), { onConflict: 'id', ignoreDuplicates: true }));
  if (jobId) {
    ok(await db().from('receipt_item_jobs').upsert(r.items.map((i) => ({ receipt_item_id: i.id, job_id: jobId, business_id: businessId })), { onConflict: 'receipt_item_id,job_id', ignoreDuplicates: true }));
  }
}

/** Removes a receipt and its items (they cascade). */
export async function deleteReceipt(receiptId: string): Promise<void> {
  ok(await db().from('receipts').delete().eq('id', receiptId));
}

/** Which job(s) an item went to, or personal/overhead, or back to the inbox (null). */
export async function assignReceiptItem(businessId: string, itemId: string, a: Assignment | null): Promise<void> {
  ok(await db().from('receipt_items').update({ assignment: a?.type ?? null }).eq('id', itemId));
  ok(await db().from('receipt_item_jobs').delete().eq('receipt_item_id', itemId));
  if (a?.type === 'jobs') {
    ok(await db().from('receipt_item_jobs').insert(a.jobIds.map((jobId, i) => ({
      receipt_item_id: itemId, job_id: jobId, business_id: businessId, weight: Math.max(1, a.weights?.[i] ?? 1),
    }))));
  }
}

export async function updateReceiptItem(itemId: string, patch: { fixedName?: string | null; markupOff?: boolean }): Promise<void> {
  const row: Record<string, unknown> = {};
  if (patch.fixedName !== undefined) row.fixed_name = patch.fixedName?.slice(0, 160) || null;
  if (patch.markupOff !== undefined) row.markup_off = patch.markupOff;
  ok(await db().from('receipt_items').update(row).eq('id', itemId));
}
