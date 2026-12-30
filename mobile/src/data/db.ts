import * as Crypto from 'expo-crypto';
import type { AlternativeMethods } from '@/lib/invoice-payment';

import { allRows, db, ok, one } from './db-client';
import { loadDocs, type LoadedDocs } from './db-docs';
import { loadPhotos } from './db-photos';

import type { PricingSettings, Profile, SetupInput } from './store';
import type { TradeId } from './trades';
import type { Customer, Job, Photo, PriceItem, Unit } from './types';

// Reads and writes for the real database. Row Level Security on the server decides
// what each signed-in user can see, so these queries never filter by user themselves.

/** Ids are made on the phone so a new record can be used right away, even offline. */
export const newUuid = (): string => Crypto.randomUUID();


interface BusinessRow {
  alternative_methods?: AlternativeMethods;
  id: string;
  name: string;
  phone: string;
  email: string | null;
  address: string;
  document_terms: string;
  document_warranty: string;
  trades: string[];
  pricing: 'hourly' | 'flat';
  rate_cents: number;
  markup_bps: number;
  tax_rate_bps: number;
  tax_labor: boolean;
  tax_materials: boolean;
  deposit_bps: number;
  due_days: number;
  card_fee: boolean;
  ai_write_scope: boolean;
}

interface PriceRow {
  id: string;
  catalog_id: string | null;
  name: string;
  unit: Unit;
  unit_cents: number | null;
}

interface CustomerRow {
  id: string;
  name: string;
  phone: string;
  email: string;
  lang: 'en' | 'es';
}

interface JobRow {
  id: string;
  customer_id: string;
  estimate_skipped: boolean;
  reopened: boolean;
  title: string;
  address: string;
  pricing: 'hourly' | 'flat';
  rate_cents: number | null;
  work_order: string | null;
  private_note: string | null;
  document_terms: string | null;
  document_warranty: string | null;
}

export interface Loaded {
  businessId: string;
  profile: Profile;
  settings: PricingSettings;
  cardFee: boolean;
  /** KILN writes the customer's job description (Settings switch). */
  aiScope: boolean;
  priceList: PriceItem[];
  customers: Customer[];
  jobs: Job[];
  /** Hours, notes, estimates, change orders, receipts, and invoices. */
  docs: LoadedDocs;
  photos: Photo[];
}

const toPriceItem = (r: PriceRow): PriceItem => ({ id: r.catalog_id ?? r.id, dbId: r.id, name: r.name, unit: r.unit, unitCents: r.unit_cents });

const toCustomer = (r: CustomerRow): Customer => ({ id: r.id, name: r.name, firstName: r.name.split(' ')[0], phone: r.phone, email: r.email || undefined, lang: r.lang });

const toJob = (r: JobRow): Job => ({
  id: r.id,
  title: r.title,
  customerId: r.customer_id,
  address: r.address,
  pricing: r.pricing,
  rateCents: r.rate_cents ?? undefined,
  group: 'active',
  baseStatus: 'live',
  workOrder: r.work_order ?? undefined,
  privateNote: r.private_note ?? undefined,
  documentTerms: { terms: r.document_terms ?? undefined, warranty: r.document_warranty ?? undefined },
});

/** Everything the app needs at start, or null when this account has no business yet (setup next). */
export async function loadAll(): Promise<Loaded | null> {
  const b = ok(await db().from('businesses').select('*').maybeSingle<BusinessRow>());
  if (!b) return null;
  const [items, customers, jobs, photos, docs] = await Promise.all([
    allRows<PriceRow>((from, to) => db().from('price_list_items').select('id, catalog_id, name, unit, unit_cents').order('created_at').order('id').range(from, to).returns<PriceRow[]>()),
    allRows<CustomerRow>((from, to) => db().from('customers').select('id, name, phone, email, lang').order('created_at').order('id').range(from, to).returns<CustomerRow[]>()),
    allRows<JobRow>((from, to) => db().from('jobs').select('id, customer_id, title, address, pricing, rate_cents, work_order, private_note, estimate_skipped, reopened, document_terms, document_warranty').order('created_at', { ascending: false }).order('id').range(from, to).returns<JobRow[]>()),
    loadPhotos(),
    loadDocs(),
  ]);
  return {
    businessId: b.id,
    profile: {
      businessName: b.name,
      phone: b.phone,
      email: b.email ?? '',
      address: b.address ?? '',
      documentTerms: { terms: b.document_terms, warranty: b.document_warranty },
      trades: b.trades as TradeId[],
      pricing: b.pricing,
      rateCents: b.rate_cents,
      onboarded: true,
    },
    settings: {
      alternativeMethods: b.alternative_methods ?? {},
      markupBps: b.markup_bps,
      tax: { rateBps: b.tax_rate_bps, labor: b.tax_labor, materials: b.tax_materials },
      depositBps: b.deposit_bps,
      dueDays: b.due_days,
    },
    cardFee: b.card_fee,
    aiScope: b.ai_write_scope,
    priceList: (ok(items) ?? []).map(toPriceItem),
    customers: (ok(customers) ?? []).map(toCustomer),
    jobs: (ok(jobs) ?? []).map(toJob),
    photos,
    docs: { ...docs,
      skippedEstimates: (ok(jobs) ?? []).filter((j) => j.estimate_skipped).map((j) => j.id),
      reopenedJobs: (ok(jobs) ?? []).filter((j) => j.reopened).map((j) => j.id),
    },
  };
}

/** Setup: makes the business (and you its owner) and saves the starter price list. */
export async function createBusiness(input: SetupInput): Promise<void> {
  const businessId = ok(
    await db().rpc('create_business', {
      p_name: input.businessName.trim(),
      p_phone: input.phone.trim(),
      p_trades: input.trades,
      p_pricing: input.pricing,
      p_rate_cents: input.rateCents,
    }),
  ) as string;
  await insertPrices(businessId, input);
}

/** The owner's first price list. Also finishes a setup whose connection dropped right after the business was saved. */
export async function insertPrices(businessId: string, input: SetupInput): Promise<void> {
  if (input.priceList.length) {
    ok(
      await db()
        .from('price_list_items')
        .insert(
          input.priceList.map((p) => ({
            business_id: businessId,
            // starter items keep their id (e.g. 'dw-patch') so trades can find them
            catalog_id: p.id,
            name: p.name,
            unit: p.unit,
            unit_cents: p.unitCents,
          })),
        ),
    );
  }
}

/** Owner only: the business's name and contact details. The server refuses anyone else. */
export async function saveBusinessDetails(businessId: string, d: { name: string; phone: string; email: string; address: string; terms?: string; warranty?: string }): Promise<void> {
  const rows = ok(await db().from('businesses')
    .update({ name: d.name.trim(), phone: d.phone.trim(), email: d.email.trim() || null, address: d.address.trim(),
      ...(d.terms !== undefined ? { document_terms: d.terms.trim() } : {}),
      ...(d.warranty !== undefined ? { document_warranty: d.warranty.trim() } : {}) })
    .eq('id', businessId).select('id'));
  if (!rows?.length) throw Object.assign(new Error('Owner only'), { code: 'owner_only' });
}

export async function saveSettings(businessId: string, s: PricingSettings, cardFee: boolean, aiScope: boolean): Promise<void> {
  ok(
    await db()
      .from('businesses')
      .update({
        markup_bps: s.markupBps,
        tax_rate_bps: s.tax.rateBps,
        tax_labor: s.tax.labor,
        tax_materials: s.tax.materials,
        deposit_bps: s.depositBps,
        due_days: s.dueDays,
        card_fee: cardFee,
        ai_write_scope: aiScope,
      })
      .eq('id', businessId),
  );
}

/**
 * Saves the owner's trades, adds the starter items new trades bring (skipping any already there),
 * and deletes the starter items of a trade turned off. Estimate lines keep their own copy of
 * name and price, so deleting an item never changes an estimate.
 */
export async function saveTrades(businessId: string, trades: TradeId[], newItems: PriceItem[], removedItemIds: string[]): Promise<void> {
  ok(await db().from('businesses').update({ trades }).eq('id', businessId));
  if (removedItemIds.length) {
    ok(await db().from('price_list_items').delete().eq('business_id', businessId).in('catalog_id', removedItemIds));
    // items with no catalog id (added by crew) are known by their database id
    const rowIds = removedItemIds.filter((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
    if (rowIds.length) ok(await db().from('price_list_items').delete().eq('business_id', businessId).is('catalog_id', null).in('id', rowIds));
  }
  if (newItems.length) {
    ok(
      await db()
        .from('price_list_items')
        .upsert(
          newItems.map((p) => ({ business_id: businessId, catalog_id: p.id, name: p.name, unit: p.unit, unit_cents: p.unitCents })),
          { onConflict: 'business_id,catalog_id', ignoreDuplicates: true },
        ),
    );
  }
}

/** Saves a price. Items not in the database yet (an owner-added starter item) are added. */
export async function savePrice(businessId: string, item: PriceItem): Promise<void> {
  if (item.dbId) {
    ok(await db().from('price_list_items').update({ unit_cents: item.unitCents }).eq('id', item.dbId));
  } else {
    ok(
      await db().from('price_list_items').upsert(
        { business_id: businessId, catalog_id: item.id, name: item.name, unit: item.unit, unit_cents: item.unitCents },
        { onConflict: 'business_id,catalog_id' },
      ),
    );
  }
}

export async function insertCustomer(businessId: string, c: Customer): Promise<void> {
  ok(await db().from('customers').upsert({ id: c.id, business_id: businessId, name: c.name, phone: c.phone, email: c.email ?? '', lang: c.lang }, { onConflict: 'id', ignoreDuplicates: true }));
}

export async function updateCustomerEmail(businessId: string, id: string, email: string): Promise<void> {
  one(await db().from('customers').update({ email }).eq('business_id', businessId).eq('id', id).select('id').single());
}

export async function saveAlternativeMethods(businessId: string, methods: AlternativeMethods): Promise<void> {
  one(await db().from('businesses').update({ alternative_methods: methods }).eq('id', businessId).select('id').single());
}

export async function insertJob(businessId: string, j: Job): Promise<void> {
  ok(
    await db().from('jobs').upsert({
      id: j.id,
      business_id: businessId,
      customer_id: j.customerId,
      title: j.title,
      address: j.address,
      pricing: j.pricing,
      rate_cents: j.rateCents ?? null,
      work_order: j.workOrder ?? null,
      private_note: j.privateNote ?? null,
    }, { onConflict: 'id', ignoreDuplicates: true }),
  );
}
