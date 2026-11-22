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
    const bad = files.filter((f) => /appLang\s*===\s*'(en|es)'/.test(f.text)).map((f) => f.name);
    assert.deepEqual(bad, []);
  });

  it('never takes the old lang alias from useLang()', () => {
    const bad = files.filter((f) => /\{[^}]*\blang\b[^}]*\}\s*=\s*useLang\(\)/.test(f.text)).map((f) => f.name);
    assert.deepEqual(bad, []);
  });
});
