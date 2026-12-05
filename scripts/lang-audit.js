#!/usr/bin/env node
'use strict';

// What another interface language would really cost, measured from the sources rather than guessed:
// every localised string she has, how many are in each language, what one language is missing, and
// the call sites that carry their three translations inline. Read-only: it writes nothing.
//   node scripts/lang-audit.js [--json]

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const LANGS = ['fr', 'en', 'ru'];

// The tables that hold a whole language each. `required` is false where a file is deliberately
// written in Russian and English only (the preparation window falls back to English there).
const TABLES = [
  { file: 'src/main/labels.js', name: 'labels.js', pick: (mod) => mod.TRAY, required: true },
  { file: 'src/main/hub-lines.js', name: 'hub-lines.js', pick: (mod) => mod.LINES, required: true },
  { file: 'src/main/prepare-lines.js', name: 'prepare-lines.js', pick: (mod) => mod.LINES, required: false },
  { file: 'src/main/refusals.js', name: 'refusals.js', pick: (mod) => mod.REFUSALS, required: true },
  // the overlay's own lines: what she says, the ring menu and every window's copy
  { file: 'src/renderer/js/lines.js', name: 'lines.js', esm: true, pick: (mod) => mod.LINES, required: true },
  { file: 'src/renderer/js/lines-life.js', name: 'lines-life.js', esm: true, pick: (mod) => Object.fromEntries(LANGS.map((lang) => [lang, mod.lifeLines(lang)])), required: true },
];

// A plural is one line written in several forms: English and French give [ singular, plural ],
// Russian names its forms { one, few, many, other }. Comparing the flattened leaves would report the
// Russian forms as gaps, so a plural is compared as one line — and a language that writes fewer
// forms than the reference (one form for the whole line) is a gap of its own.
const PLURAL_FORMS = new Set(['one', 'few', 'many', 'other']);

function isPlural(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const keys = Object.keys(value);
  return keys.length > 0 && keys.every((key) => PLURAL_FORMS.has(key));
}

// The paths where any language of a table writes a plural, so an array in one language and
// { one, few, many, other } in another are compared as the same line.
function pluralPaths(value, prefix = '', out = new Set()) {
  if (isPlural(value)) {
    if (prefix) out.add(prefix);
    return out;
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of Object.keys(value)) pluralPaths(value[key], prefix ? `${prefix}.${key}` : key, out);
  }
  return out;
}

// How many forms a line is written in: the entries of an array, the keys of a plural object, or one
// for a plain line.
function formsOf(value) {
  if (Array.isArray(value)) return value.length;
  if (isPlural(value)) return Object.keys(value).length;
  return typeof value === 'string' || typeof value === 'function' ? 1 : 0;
}

const at = (root, path) => (path
  ? path.split('.').reduce((value, key) => (value && typeof value === 'object' ? value[key] : undefined), root)
  : root);

// What one language lacks against the reference: the lines it does not have, and the plurals it
// writes in fewer forms than the reference does.
function lineGaps(reference, other, plurals = new Set()) {
  const missing = [];
  const forms = [];
  const visit = (value, prefix) => {
    if (plurals.has(prefix)) {
      const expected = formsOf(value);
      const got = formsOf(at(other, prefix));
      if (got < expected) forms.push({ key: prefix, expected, got });
      return;
    }
    if (typeof value === 'string' || typeof value === 'function') {
      if (at(other, prefix) === undefined) missing.push(prefix);
      return;
    }
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) visit(value[key], prefix ? `${prefix}.${key}` : key);
    }
  };
  visit(reference, '');
  return { missing, forms };
}

// Every line a table holds, with a plural counted once: the named forms of Russian are one line,
// not four lines of their own. Used to compare the line sets of the languages both ways.
function linePaths(value, plurals = new Set(), prefix = '', out = new Set()) {
  if (plurals.has(prefix)) {
    if (prefix) out.add(prefix);
    return out;
  }
  if (typeof value === 'string' || typeof value === 'function') {
    if (prefix) out.add(prefix);
    return out;
  }
  // an array is one line too: several variants in one language, [one, other] in another
  if (Array.isArray(value)) {
    if (prefix) out.add(prefix);
    return out;
  }
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      linePaths(value[key], plurals, prefix ? `${prefix}.${key}` : key, out);
    }
  }
  return out;
}

// Every leaf of a nested table, keyed by its path, so a missing line is named and not counted away.
function flatten(value, prefix = '', out = new Map()) {
  if (typeof value === 'string' || typeof value === 'function') {
    if (prefix) out.set(prefix, typeof value === 'string' ? value : '(built)');
    return out;
  }
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) flatten(value[key], prefix ? `${prefix}.${key}` : key, out);
  }
  return out;
}

async function tables() {
  const measured = [];
  for (const table of TABLES) {
    const full = path.join(ROOT, table.file);
    const mod = table.esm ? await import(pathToFileURL(full).href) : require(full);
    const all = table.pick(mod) || {};
    const perLanguage = {};
    const tree = {};
    for (const lang of LANGS) {
      tree[lang] = all[lang] || {};
      perLanguage[lang] = flatten(tree[lang]);
    }
    measured.push({ ...table, tree, perLanguage });
  }
  return measured;
}

// A few files carry their three translations in the call itself: text3('fr', 'en', 'ru') or
// tr('fr', 'en', 'ru'). Counting the calls counts the work.
const CALL = /\b(?:text3|tr)\(\s*(['"])((?:\\.|(?!\1).)*)\1\s*,\s*(['"])((?:\\.|(?!\3).)*)\3\s*,\s*(['"])((?:\\.|(?!\5).)*)\5/g;

function walk(directory, out = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.js') || entry.name.endsWith('.mjs')) out.push(full);
  }
  return out;
}

function inlineCalls() {
  const files = [...walk(path.join(ROOT, 'src', 'renderer')), ...walk(path.join(ROOT, 'src', 'main'))];
  const perFile = [];
  let total = 0;
  let copied = 0; // a triple whose three languages are identical: probably a line left untranslated
  for (const file of files.sort()) {
    const source = fs.readFileSync(file, 'utf8');
    let count = 0;
    for (const match of source.matchAll(CALL)) {
      const [, , fr, , en, , ru] = match;
      count += 1;
      if (!fr.trim() || !en.trim() || !ru.trim() || (fr === en && en === ru)) copied += 1;
    }
    if (count) perFile.push({ file: path.relative(ROOT, file), count });
    total += count;
  }
  return { total, copied, perFile };
}

async function audit() {
  const measured = (await tables()).map((table) => {
    const counts = Object.fromEntries(LANGS.map((lang) => [lang, table.perLanguage[lang].size]));
    const plurals = new Set();
    for (const lang of LANGS) pluralPaths(table.tree[lang], '', plurals);
    // Compare sets of lines both ways, so a line that only French has is a gap in English and
    // Russian too — the old one-way check against English could not see it.
    const paths = Object.fromEntries(LANGS.map((lang) => [lang, linePaths(table.tree[lang], plurals)]));
    const reference = new Set([
      ...paths.en,
      ...paths.ru,
      ...(table.required ? paths.fr : []),
    ]);
    const missing = {};
    const extra = {};
    const incomplete = {}; // plurals written in fewer forms than the reference
    for (const lang of LANGS) {
      missing[lang] = [...reference].filter((key) => !paths[lang].has(key));
      extra[lang] = [...paths[lang]].filter((key) => !reference.has(key));
      incomplete[lang] = lineGaps(table.tree.en, table.tree[lang], plurals).forms;
    }
    if (!table.required) {
      // French is optional in this table: it may hold fewer lines, and it adds none of its own.
      missing.fr = [];
      extra.fr = [];
    }
    return { name: table.name, file: table.file, counts, missing, extra, incomplete, required: table.required };
  });
  const inline = inlineCalls();
  const tableTotal = measured.reduce((sum, table) => sum + table.counts.en, 0);
  return { languages: LANGS, tables: measured, inline, tableTotal, total: tableTotal + inline.total };
}

function report(result) {
  const lines = [];
  lines.push('Langues d’interface — ce que coûterait une langue de plus (mesuré, pas estimé)');
  lines.push('');
  lines.push(`Langues tenues aujourd’hui : ${result.languages.join(', ')}`);
  lines.push('');
  lines.push('Chaînes par fichier (fr / en / ru) :');
  for (const table of result.tables) {
    const counts = result.languages.map((lang) => String(table.counts[lang]).padStart(5)).join(' /');
    const gaps = [];
    for (const lang of result.languages) {
      if (table.missing[lang].length) gaps.push(`${lang}: ${table.missing[lang].length} manquante(s)`);
      const few = table.incomplete?.[lang]?.length || 0;
      if (few) gaps.push(`${lang}: ${few} pluriel(s) incomplet(s)`);
      const more = table.extra?.[lang]?.length || 0;
      if (more) gaps.push(`${lang}: ${more} en trop`);
    }
    const gap = gaps.join(', ');
    lines.push(`  ${table.name.padEnd(18)}${counts}${gap ? `   (${gap})` : ''}${table.required ? '' : '   [fr optionnel]'}`);
  }
  lines.push('');
  lines.push(`Appels text3/tr avec leurs trois langues dans le code : ${result.inline.total} dans ${result.inline.perFile.length} fichier(s)`);
  if (result.inline.copied) lines.push(`  dont ${result.inline.copied} où une langue est vide ou identique aux autres (à relire)`);
  lines.push('');
  lines.push(`Total des chaînes localisées : ${result.total} (tables : ${result.tableTotal}, appels : ${result.inline.total})`);
  const biggest = [...result.inline.perFile].sort((a, b) => b.count - a.count).slice(0, 5);
  if (biggest.length) {
    lines.push('');
    lines.push('Les cinq fichiers d’appels à reprendre en premier :');
    for (const file of biggest) lines.push(`  ${String(file.count).padStart(4)}  ${file.file}`);
  }
  lines.push('');
  lines.push('Ce que cela veut dire : une langue de plus demande de traduire le total ci-dessus,');
  lines.push(`puis une passe de relecture dans les ${result.inline.perFile.length} fichiers d’appels, et`);
  lines.push('enfin une vérification écran par écran (menus, anneau, fenêtres). La mesure donne le');
  lines.push('nombre de lignes, pas les heures : elle ne compte ni les tests ni les captures d’écran.');
  return lines.join('\n');
}

if (require.main === module) {
  audit().then((result) => {
    if (process.argv.includes('--json')) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    else process.stdout.write(`${report(result)}\n`);
  }).catch((error) => {
    process.stderr.write(`Audit impossible : ${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { audit, report, flatten, lineGaps, linePaths, pluralPaths, formsOf, inlineCalls, TABLES };
