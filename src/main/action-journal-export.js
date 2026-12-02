'use strict';

// The journal export is a plain JSON document the user chooses where to write.
// Only the fields the guard writes are copied: a newer or hand-edited entry
// cannot smuggle typed text, a path or a secret into an exported file.

const MAX_ENTRIES = 500;
const FIELDS = Object.freeze(['at', 'kind', 'origin', 'target', 'outcome', 'reason']);

function journalExport(entries, { now = Date.now() } = {}) {
  const stamp = Number.isFinite(now) ? now : Date.now();
  const list = (Array.isArray(entries) ? entries : []).slice(-MAX_ENTRIES);
  return {
    format: 'capri-action-journal',
    version: 1,
    exportedAt: new Date(stamp).toISOString(),
    entries: list.map((entry) => Object.fromEntries(FIELDS.map((field) => [
      field,
      entry?.[field] ?? (field === 'at' ? 0 : ''),
    ]))),
  };
}

function journalFileName(now = Date.now()) {
  const date = new Date(Number.isFinite(now) ? now : Date.now());
  const pad = (value) => String(value).padStart(2, '0');
  return `capri-journal-actions-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`;
}

module.exports = { journalExport, journalFileName, MAX_ENTRIES, FIELDS };
