#!/usr/bin/env node
// Sanity-check a built extension before it is zipped for a store.
//
// Usage: node scripts/verify-build.mjs <build-dir> <manifest-version>
//   e.g. node scripts/verify-build.mjs dist/chrome-mv3 3
//
// Catches the mistakes a store review (or a user) would hit first:
//   - wrong manifest_version for the target browser
//   - manifest version drifting from package.json
//   - __MSG_*__ placeholders that resolve to nothing
//   - a locale missing a key that the default locale has (shows as a blank string)
//   - icons or the background entry pointing at files that were not built
//
// Node standard library only; no install step needed.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const [dir, expectedMv] = process.argv.slice(2);

if (!dir || !expectedMv) {
  console.error('usage: node scripts/verify-build.mjs <build-dir> <manifest-version>');
  process.exit(2);
}

const errors = [];
const fail = (message) => errors.push(message);
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));

const manifestPath = join(dir, 'manifest.json');

if (!existsSync(manifestPath)) {
  console.error(`FAIL: ${manifestPath} does not exist (was the build run?)`);
  process.exit(1);
}

const manifest = readJson(manifestPath);
const pkg = readJson('package.json');

if (String(manifest.manifest_version) !== String(expectedMv)) {
  fail(`manifest_version is ${manifest.manifest_version}, expected ${expectedMv}`);
}

if (manifest.version !== pkg.version) {
  fail(`manifest version ${manifest.version} does not match package.json version ${pkg.version}`);
}

// Background entry (MV3 service worker or MV2 scripts)
const backgroundFiles = [manifest.background?.service_worker, ...(manifest.background?.scripts ?? [])].filter(Boolean);

if (backgroundFiles.length === 0) {
  fail('manifest declares no background entry');
}

for (const file of backgroundFiles) {
  if (!existsSync(join(dir, file))) fail(`background file missing: ${file}`);
}

// Icons
for (const [size, file] of Object.entries(manifest.icons ?? {})) {
  if (!existsSync(join(dir, file))) fail(`icon ${size} missing: ${file}`);
}

// Locales
const defaultLocale = manifest.default_locale;
const localesDir = join(dir, '_locales');

if (!defaultLocale) {
  fail('manifest has no default_locale');
} else if (!existsSync(join(localesDir, defaultLocale, 'messages.json'))) {
  fail(`default locale file missing: _locales/${defaultLocale}/messages.json`);
} else {
  const base = readJson(join(localesDir, defaultLocale, 'messages.json'));
  const baseKeys = new Set(Object.keys(base));

  // Every __MSG_x__ in the manifest must exist in the default locale
  for (const [, key] of JSON.stringify(manifest).matchAll(/__MSG_([A-Za-z0-9_@]+)__/g)) {
    if (!baseKeys.has(key)) fail(`manifest references __MSG_${key}__ but ${defaultLocale} has no such key`);
  }

  // Every locale must carry exactly the default locale's keys
  const locales = readdirSync(localesDir);

  for (const locale of locales) {
    const file = join(localesDir, locale, 'messages.json');

    if (!existsSync(file)) {
      fail(`locale ${locale} has no messages.json`);
      continue;
    }

    const keys = new Set(Object.keys(readJson(file)));
    const missing = [...baseKeys].filter((key) => !keys.has(key));
    const extra = [...keys].filter((key) => !baseKeys.has(key));

    if (missing.length) fail(`locale ${locale} is missing keys: ${missing.join(', ')}`);
    if (extra.length) fail(`locale ${locale} has keys not in ${defaultLocale}: ${extra.join(', ')}`);
  }

  console.log(`locales: ${locales.length} checked against ${defaultLocale} (${baseKeys.size} keys)`);
}

if (errors.length) {
  console.error(`\nFAIL: ${dir}`);
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

console.log(`OK: ${dir} (manifest v${manifest.manifest_version}, version ${manifest.version})`);
