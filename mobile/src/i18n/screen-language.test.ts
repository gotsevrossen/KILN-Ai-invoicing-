import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it } from 'node:test';

// Screens follow the app language (appLang, any code); documents follow docLang or the customer's language.
const src = join(import.meta.dirname, '..');

function sourceFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (path !== join(src, 'i18n')) out.push(...sourceFiles(path));
    } else if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) {
      out.push(path);
    }
  }
  return out;
}

const files = sourceFiles(src).map((path) => ({ name: relative(src, path), text: readFileSync(path, 'utf8') }));

describe('screen language', () => {
  it('reads some files', () => {
    assert.ok(files.length > 50);
  });

  it('never compares appLang to English or Spanish (it can be a downloaded language)', () => {
    const bad = files.filter((f) => /appLang\s*[!=]==?\s*['"](en|es)['"]/.test(f.text)).map((f) => f.name);
    assert.deepEqual(bad, []);
  });

  it('never takes the old lang alias from useLang()', () => {
    const bad = files.filter((f) => /\{[^}]*\blang\b[^}]*\}\s*=\s*useLang\(\)/.test(f.text)).map((f) => f.name);
    assert.deepEqual(bad, []);
  });
});

// What customers read: their own language (from the sent copy or the customer), never the owner's screen language.
const CUSTOMER_DIRS = ['app/pay/', 'app/quote/', 'app/change/', 'app/collect/', 'app/customer/'];
const CUSTOMER_FILES = ['components/invoice-document.tsx', 'components/customer-document-export.tsx', 'lib/saved-doc.ts', 'components/customer-page.tsx'];
// The in-app preview frame: only its black strip (for the owner) uses the screen language.
const PREVIEW_FRAME = 'components/customer-page.tsx';
const OWNER_STRIP_KEYS = ['customer.preview', 'common.close'];

const slash = (name: string) => name.replace(/\\/g, '/');
const customerFiles = files.filter((f) => {
  const name = slash(f.name);
  return CUSTOMER_DIRS.some((dir) => name.startsWith(dir)) || CUSTOMER_FILES.includes(name);
});

/** The names taken from useLang(): `const { t, docLang: x } = useLang()` gives ['t', 'docLang']. */
function fromUseLang(text: string): string[] {
  const names: string[] = [];
  for (const m of text.matchAll(/\{([^}]*)\}\s*=\s*useLang\(\)/g)) {
    for (const part of m[1].split(',')) {
      const name = part.split(':')[0].trim();
      if (name) names.push(name);
    }
  }
  for (const m of text.matchAll(/useLang\(\)\.(\w+)/g)) names.push(m[1]);
  // `const lang = useLang()` keeps everything, t and appLang included
  if (/\b(const|let|var)\s+\w+\s*=\s*useLang\(\)/.test(text)) names.push('t', 'appLang');
  return names;
}

describe('customer documents', () => {
  it('finds every customer file', () => {
    const names = customerFiles.map((f) => slash(f.name));
    for (const dir of CUSTOMER_DIRS) assert.ok(names.some((n) => n.startsWith(dir)), `nothing found in ${dir}`);
    for (const file of CUSTOMER_FILES) assert.ok(names.includes(file), `${file} not found`);
  });

  it('never use the screen language (appLang)', () => {
    const bad = customerFiles.filter((f) => /\bappLang\b/.test(f.text)).map((f) => f.name);
    assert.deepEqual(bad, []);
  });

  it('never localize with the screen language', () => {
    const bad = customerFiles.filter((f) => /localized\([^)]*appLang/.test(f.text)).map((f) => f.name);
    assert.deepEqual(bad, []);
  });

  it('never take t or appLang from useLang() (the owner-preview strip excepted)', () => {
    const bad = customerFiles
      .filter((f) => fromUseLang(f.text).some((n) => n === 'appLang' || (n === 't' && slash(f.name) !== PREVIEW_FRAME)))
      .map((f) => f.name);
    assert.deepEqual(bad, []);
  });

  it('the preview frame uses the screen language only for the owner strip', () => {
    const frame = customerFiles.find((f) => slash(f.name) === PREVIEW_FRAME);
    assert.ok(frame);
    const keys = [...frame.text.matchAll(/\bt\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(keys)].sort(), [...OWNER_STRIP_KEYS].sort());
    // every t( call names a key directly, so none slips past the list above
    assert.equal((frame.text.match(/\bt\(/g) ?? []).length, keys.length);
  });
});
