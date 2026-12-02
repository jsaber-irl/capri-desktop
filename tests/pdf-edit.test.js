'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { PDFDocument } = require('pdf-lib');
const { applyPdfEdits, normalizeRotation } = require('../src/main/pdf-edit');

async function sample() {
  const document = await PDFDocument.create();
  document.addPage([300, 200]);
  document.addPage([200, 300]);
  document.addPage([400, 100]);
  return Buffer.from(await document.save());
}

async function open(bytes) {
  return PDFDocument.load(bytes);
}

test('a PDF copy keeps the kept pages, with their requested rotation', async () => {
  const edited = await applyPdfEdits(await sample(), { rotations: [90, 180, 270], deleted: [1] });
  const document = await open(edited);
  assert.equal(document.getPageCount(), 2);
  assert.equal(document.getPage(0).getRotation().angle, 90);
  assert.equal(document.getPage(1).getRotation().angle, 270);
  assert.equal(document.getPage(0).getSize().width, 300);
});

test('a PDF with every page removed is refused', async () => {
  const bytes = await sample();
  await assert.rejects(() => applyPdfEdits(bytes, { deleted: [0, 1, 2] }), /au moins une page/i);
});

test('invalid page indexes and rotations are ignored rather than trusted', async () => {
  const edited = await applyPdfEdits(await sample(), { rotations: ['bad', 45, -90], deleted: [99, -1, 'x'] });
  const document = await open(edited);
  assert.equal(document.getPageCount(), 3);
  assert.equal(document.getPage(0).getRotation().angle, 0);
  assert.equal(document.getPage(1).getRotation().angle, 90);
  assert.equal(document.getPage(2).getRotation().angle, 270);
});

test('rotations snap to quarter turns', () => {
  assert.equal(normalizeRotation(90), 90);
  assert.equal(normalizeRotation(135), 180);
  assert.equal(normalizeRotation(-90), 270);
  assert.equal(normalizeRotation(450), 90);
  assert.equal(normalizeRotation('nope'), 0);
});
