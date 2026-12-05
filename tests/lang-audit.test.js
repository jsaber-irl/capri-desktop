'use strict';

// The cost of another interface language is measured from the sources, not guessed: the audit has
// to read the three languages she has today and count every line she owns.
//   node --test tests/lang-audit.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts', 'lang-audit.js');

test('the audit runs on its own and reports the three languages she speaks', () => {
  const output = execFileSync(process.execPath, [SCRIPT], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  for (const lang of ['fr', 'en', 'ru']) assert.match(output, new RegExp(`\\b${lang}\\b`), `${lang} is reported`);
  assert.match(output, /Total des chaînes localisées : \d{3,}/, 'a real total, not a placeholder');
  assert.match(output, /labels\.js/, 'the tray labels are counted');
  assert.match(output, /lines\.js/, 'the overlay lines are counted');
  assert.match(output, /Appels text3\/tr/, 'the inline triples are counted');
});

test('the JSON form gives the numbers a first pass needs, and writes nothing', () => {
  const before = fs.readFileSync(path.join(ROOT, 'src', 'main', 'labels.js'), 'utf8');
  const output = execFileSync(process.execPath, [SCRIPT, '--json'], { cwd: ROOT, encoding: 'utf8', timeout: 60000 });
  const result = JSON.parse(output);
  assert.deepEqual(result.languages, ['fr', 'en', 'ru']);
  assert.ok(result.total > 1000, `measured a real body of strings (${result.total})`);
  assert.ok(result.tableTotal > 500, 'the tables alone');
  const labels = result.tables.find((table) => table.name === 'labels.js');
  assert.ok(labels, 'the tray labels are measured');
  for (const lang of ['fr', 'en', 'ru']) assert.ok(labels.counts[lang] > 100, `${lang}: ${labels.counts[lang]}`);
  // she keeps the tray in every language: the audit is the guard against a key that only one has
  for (const lang of ['fr', 'en', 'ru']) assert.deepEqual(labels.missing[lang], [], `${lang}: no gap in the tray labels`);
  // ...and the same guard for every table: a line French has and English lacks is a gap in English
  // too, and a line only one language has is reported instead of disappearing into the counts.
  for (const table of result.tables) {
    for (const lang of result.languages) {
      assert.deepEqual(table.missing[lang], [], `${table.name} ${lang}: no missing line`);
      assert.deepEqual(table.extra[lang], [], `${table.name} ${lang}: no line of its own`);
    }
  }
  assert.ok(result.inline.perFile.length >= 3, 'the files that carry their triple inline');
  // Every language is checked for the number of forms of each plural, not only for the line's name.
  for (const table of result.tables) {
    for (const lang of result.languages) {
      assert.ok(Array.isArray(table.incomplete[lang]), `${table.name} ${lang}: the forms are counted`);
    }
  }
  const incomplete = result.tables.flatMap((table) => result.languages.flatMap((lang) => table.incomplete[lang]));
  assert.deepEqual(incomplete, [], 'every plural she ships carries all its forms');
  assert.equal(fs.readFileSync(path.join(ROOT, 'src', 'main', 'labels.js'), 'utf8'), before, 'the audit writes nothing');
});

test('a plural written in fewer forms than the reference is a gap, and Russian’s four forms are not', () => {
  const { lineGaps, pluralPaths, formsOf } = require('../scripts/lang-audit.js');
  const en = { chat: { hello: ['Hi', 'Hello'], note: 'A note', counts: ['{n} file', '{n} files'] } };
  const ru = { chat: {
    hello: ['Привет', 'Здравствуй'],
    note: 'Заметка',
    counts: { one: '{n} файл', few: '{n} файла', many: '{n} файлов', other: '{n} файла' },
  } };
  const oneForm = { chat: { hello: ['Привет'], counts: { one: '{n} файл' } } };
  const plurals = new Set([...pluralPaths(en), ...pluralPaths(ru), ...pluralPaths(oneForm)]);

  // The same line is an array in one language and a named-forms object in another: still one line.
  assert.ok(plurals.has('chat.counts'), 'a named-forms object makes the line a plural');
  assert.deepEqual(lineGaps(en, ru, plurals), { missing: [], forms: [] }, 'four forms cover a two-form line');

  // One form for a plural is not a translated plural, even though the line exists.
  const gaps = lineGaps(en, oneForm, plurals);
  assert.deepEqual(gaps.forms, [{ key: 'chat.counts', expected: 2, got: 1 }]);
  assert.deepEqual(gaps.missing, ['chat.hello.1', 'chat.note'], 'a plain line and a variant still count');

  assert.equal(formsOf('one line'), 1);
  assert.equal(formsOf(['a', 'b']), 2);
  assert.equal(formsOf({ one: 'a', other: 'b' }), 2);
  assert.equal(formsOf({ other: 'a' }), 1, 'a plural object with one key is one form');
});
