// The full list of English texts a downloaded language must translate, flattened to "dot.keys".
import en from './en.ts';
import { en as accountEn, es as accountEs } from '../features/account/text.ts';
import { en as cleanupEn, es as cleanupEs } from '../features/cleanup/text.ts';
import { en as teamEn, es as teamEs } from '../features/team/text.ts';
import { invoicePaymentCopy } from '../lib/invoice-payment.ts';
import { en as assistantEn, es as assistantEs } from './assistant.ts';
import { jobPaymentCopy } from './job-payment-copy.ts';
import { en as tradeToolsEn, es as tradeToolsEs } from './trade-tools.ts';

/** A language code: 'en', 'es', or a downloaded one such as 'pt-BR'. */
export type AppLang = string;

type Side = { en: object; es: object };

/** Texts kept outside the main dictionary, in English and Spanish. */
export const SIDE_TEXTS: {
  team: Side;
  account: Side;
  cleanup: Side;
  jobPayment: Side;
  assistant: Side;
  tradeTools: Side;
  invoicePayment: Side;
} = {
  // read when used: these files import side-text.ts, which imports this file
  team: { get en() { return teamEn; }, get es() { return teamEs; } },
  account: { get en() { return accountEn; }, get es() { return accountEs; } },
  cleanup: { get en() { return cleanupEn; }, get es() { return cleanupEs; } },
  jobPayment: jobPaymentCopy,
  assistant: { en: assistantEn, es: assistantEs },
  tradeTools: { en: tradeToolsEn, es: tradeToolsEs },
  invoicePayment: invoicePaymentCopy,
};

export type SideNs = keyof typeof SIDE_TEXTS;

/** Turns nested text into dot-joined keys. Only text values are kept. */
export function flatten(obj: object, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (typeof value === 'string') out[path] = value;
    else if (value && typeof value === 'object' && !Array.isArray(value)) Object.assign(out, flatten(value, path));
  }
  return out;
}

/** The reverse of flatten. */
export function unflatten(flat: Record<string, string>): Record<string, unknown> {
  const root: Record<string, unknown> = {};
  for (const [path, value] of Object.entries(flat)) {
    const parts = path.split('.');
    let node = root;
    for (const part of parts.slice(0, -1)) {
      const next = node[part];
      if (!next || typeof next !== 'object') node[part] = {};
      node = node[part] as Record<string, unknown>;
    }
    node[parts[parts.length - 1]] = value;
  }
  return root;
}

let cached: Record<string, string> | null = null;

/** Every English text to translate: the main dictionary (without legal pages) plus the side texts under `side.<name>.`. */
export function englishCatalog(): Record<string, string> {
  if (cached) return cached;
  const { legal: _legal, ...main } = en as unknown as Record<string, unknown>;
  const out = flatten(main);
  for (const ns of Object.keys(SIDE_TEXTS) as SideNs[]) Object.assign(out, flatten(SIDE_TEXTS[ns].en, `side.${ns}`));
  cached = out;
  return out;
}

/** A short fingerprint of the key list (FNV-1a, 32 bits), so a file can say which English list it was made from. */
export function keysHash(catalog: Record<string, string>): string {
  const text = Object.keys(catalog).sort().join('\n');
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}
