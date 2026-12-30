import type { RefusedKind } from '@/components/refused-saves';

import * as database from './db';
import * as documents from './db-docs';
import * as photos from './db-photos';

// Explicit allowlist: authentication, public links, and payment-provider requests never persist.
const writes = {
  insertCustomer: database.insertCustomer, updateCustomerEmail: database.updateCustomerEmail, insertJob: database.insertJob,
  saveSettings: database.saveSettings, saveBusinessDetails: database.saveBusinessDetails, saveTrades: database.saveTrades, savePrice: database.savePrice,
  saveAlternativeMethods: database.saveAlternativeMethods,
  assignReceiptItem: documents.assignReceiptItem, updateReceiptItem: documents.updateReceiptItem,
  insertTimeEntry: documents.insertTimeEntry, deleteTimeEntry: documents.deleteTimeEntry, insertNote: documents.insertNote,
  insertWorkItem: documents.insertWorkItem, deleteWorkItem: documents.deleteWorkItem,
  insertReceipt: documents.insertReceipt, deleteReceipt: documents.deleteReceipt,
  saveEstimate: documents.saveEstimate, updateInvoice: documents.updateInvoice,
  setJobFlags: documents.setJobFlags, insertInvoice: documents.insertInvoice,
  insertChangeOrder: documents.insertChangeOrder, declineChangeOrder: documents.declineChangeOrder,
  deleteJob: documents.deleteJob, deletePhoto: photos.deletePhoto,
  updatePhotoTag: photos.updatePhotoTag, deletePhotoFiles: photos.deletePhotoFiles,
};

export type WriteName = keyof typeof writes;
export type OfflineCommand = { [K in WriteName]: { name: K; args: Parameters<typeof writes[K]> } }[WriteName];
export function command<K extends WriteName>(name: K, ...args: Parameters<typeof writes[K]>): Extract<OfflineCommand, { name: K }> {
  return { name, args } as Extract<OfflineCommand, { name: K }>;
}

/** Typed at construction; the journal stores only commands made by this allowlist. Answers with a document's saved number, if it has one. */
export async function executeCommand(c: OfflineCommand): Promise<unknown> {
  const fn = writes[c.name] as (...args: never[]) => Promise<unknown>;
  if (!fn) throw new Error('offline_command_invalid');
  return fn(...c.args as unknown as never[]);
}

const text = (v: unknown) => (typeof v === 'string' ? v : '');

/** Saves that carry the whole value: a newer one with the same target makes an older one pointless. */
export function commandTarget(c: OfflineCommand): string | null {
  const args = c.args as unknown[];
  const keys = (v: unknown) => Object.keys(v as object).sort().join(',');
  switch (c.name) {
    case 'saveEstimate': return `${c.name}:${text(args[1])}`;
    case 'savePrice': return `${c.name}:${text((args[1] as { id?: unknown }).id)}`;
    case 'updateInvoice': case 'setJobFlags': case 'updateReceiptItem': return `${c.name}:${text(args[0])}:${keys(args[1])}`;
    case 'updatePhotoTag': return `${c.name}:${text(args[0])}`;
    case 'updateCustomerEmail': case 'assignReceiptItem': return `${c.name}:${text(args[1])}`;
    case 'saveSettings': case 'saveBusinessDetails': case 'saveTrades': case 'saveAlternativeMethods': return c.name;
    default: return null;
  }
}

/** A later change to something whose own save was refused: on its own it would change nothing, so it waits with it. */
export function commandFollows(c: OfflineCommand, earlier: OfflineCommand): boolean {
  if (!earlier.name.startsWith('insert')) return false;
  const id = text(((earlier.args as unknown[])[1] as { id?: unknown } | undefined)?.id);
  return !!id && JSON.stringify(c.args).includes(id);
}

/** What a change was, in the person's own words where there are any. Never shown to customers. */
export function describeCommand(c: OfflineCommand, jobTitle: (id: string) => string): { kind: RefusedKind; detail: string } {
  const args = c.args as unknown[];
  const row = (args[1] ?? {}) as Record<string, unknown>;
  const job = (id: unknown) => jobTitle(text(id));
  const short = (v: string) => (v.length > 140 ? `${v.slice(0, 140)}…` : v);
  switch (c.name) {
    case 'insertCustomer': return { kind: 'Customer', detail: text(row.name) };
    case 'updateCustomerEmail': return { kind: 'Customer', detail: text(args[2]) };
    case 'insertJob': return { kind: 'Job', detail: text(row.title) };
    case 'deleteJob': return { kind: 'Job', detail: job(args[1]) };
    case 'setJobFlags': return { kind: 'Job', detail: job(args[0]) };
    case 'insertNote': return { kind: 'Note', detail: short(text(row.text)) };
    case 'insertTimeEntry': return { kind: 'Hours', detail: [String(Number(row.hundredths) / 100), job(row.jobId)].filter(Boolean).join(' · ') };
    case 'deleteTimeEntry': return { kind: 'Hours', detail: '' };
    case 'insertWorkItem': return { kind: 'Work', detail: short([text(row.description), job(row.jobId)].filter(Boolean).join(' · ')) };
    case 'deleteWorkItem': return { kind: 'Work', detail: '' };
    case 'insertReceipt': return { kind: 'Receipt', detail: text(row.store) };
    case 'deleteReceipt': case 'assignReceiptItem': case 'updateReceiptItem': return { kind: 'Receipt', detail: '' };
    case 'saveEstimate': return { kind: 'Estimate', detail: job(args[1]) };
    case 'insertInvoice': return { kind: 'Invoice', detail: job(row.jobId) };
    case 'updateInvoice': return { kind: 'Invoice', detail: '' };
    case 'insertChangeOrder': return { kind: 'Change', detail: short(text(row.description)) };
    case 'declineChangeOrder': return { kind: 'Change', detail: '' };
    case 'deletePhoto': case 'updatePhotoTag': case 'deletePhotoFiles': return { kind: 'Photo', detail: '' };
    case 'savePrice': return { kind: 'Price', detail: text(row.name) };
    case 'saveTrades': return { kind: 'Price', detail: '' };
    default: return { kind: 'Settings', detail: '' };
  }
}
