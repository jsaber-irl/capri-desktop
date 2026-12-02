'use strict';

// Minimal PDF modifications for the file window: rotate and drop pages, then
// save a copy. pdf-lib works on the bytes locally; the source file is never
// written and no provider is contacted.

const { PDFDocument, degrees } = require('pdf-lib');

const MAX_BYTES = 200 * 1024 * 1024;

function normalizeRotation(value) {
  const number = Number(value);
  if (!Number.isFinite(number)) return 0;
  return ((Math.round(number / 90) * 90) % 360 + 360) % 360;
}

async function applyPdfEdits(bytes, { rotations = [], deleted = [] } = {}) {
  if (!bytes || !bytes.length) throw new Error('PDF vide.');
  if (bytes.length > MAX_BYTES) throw new Error('PDF trop volumineux (200 Mo maximum).');
  const document = await PDFDocument.load(bytes, { updateMetadata: false });
  const pages = document.getPages();
  if (!pages.length) throw new Error('Ce PDF ne contient aucune page.');
  const removed = new Set(
    (Array.isArray(deleted) ? deleted : [])
      .map((value) => Number(value))
      .filter((value) => Number.isInteger(value) && value >= 0 && value < pages.length),
  );
  if (removed.size >= pages.length) throw new Error('Un PDF doit garder au moins une page.');
  const angles = Array.isArray(rotations) ? rotations : [];
  pages.forEach((page, index) => {
    if (removed.has(index)) return;
    const wanted = angles[index] === undefined ? page.getRotation().angle : angles[index];
    page.setRotation(degrees(normalizeRotation(wanted)));
  });
  for (let index = pages.length - 1; index >= 0; index--) {
    if (removed.has(index)) document.removePage(index);
  }
  const saved = await document.save({ useObjectStreams: true });
  return Buffer.from(saved);
}

module.exports = { applyPdfEdits, normalizeRotation, MAX_BYTES };
