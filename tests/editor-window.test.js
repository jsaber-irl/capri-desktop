'use strict';

// Her file editor (src/main/editor-window.js): a local window that opens a text file, changes it and
// saves it back — and nothing else. The window, the dialogs and the page are faked here; the file
// reads and writes are real, in a temporary folder.
//   node --test tests/editor-window.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { createEditorWindow } = require('../src/main/editor-window.js');

const LARGE_BYTES = 4 * 1024 * 1024; // past this the window says a file may be slow, in the renderer

class FakeWindow extends EventEmitter {
  constructor() {
    super();
    this.sent = [];
    this.webContents = { mainFrame: {}, send: (channel, value) => this.sent.push([channel, value]) };
    this.destroyed = false;
    this.title = '';
  }
  loadURL() {}
  show() {}
  focus() {}
  setTitle(title) { this.title = title; }
  isDestroyed() { return this.destroyed; }
  close() { this.destroyed = true; this.emit('closed'); }
}

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-editor-'));
  const handlers = {};
  const ipcMain = { handle: (channel, fn) => { handlers[channel] = fn; } };
  const dialog = {
    open: { canceled: true },
    save: { canceled: true },
    answer: 1,
    prompts: 0,
    showOpenDialog: async () => dialog.open,
    showSaveDialog: async () => dialog.save,
    showMessageBoxSync: () => { dialog.prompts++; return dialog.answer; },
  };
  const app = { getPath: (key) => (key === 'home' ? dir : null) };
  const shell = { opened: [], openPath: async (file) => { if (!fs.existsSync(file)) return 'Impossible d’ouvrir ce fichier.'; shell.opened.push(file); return ''; } };
  let win = null;
  const BrowserWindow = function () { win = new FakeWindow(); return win; };
  const editor = createEditorWindow({ BrowserWindow, ipcMain, dialog, shell, app, preload: '/tmp/editor-preload.js' });
  editor.show();
  const event = () => ({ sender: win.webContents, senderFrame: win.webContents.mainFrame });
  return {
    dir,
    handlers,
    dialog,
    shell,
    editor,
    event,
    window: () => win,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

const fileIn = (dir, name, text) => {
  const file = path.join(dir, name);
  fs.writeFileSync(file, text);
  return file;
};

test('opens a text file, and saves it back where it was', async () => {
  const t = setup();
  const file = fileIn(t.dir, 'note.md', '# Salut\nligne deux\n');
  t.dialog.open = { canceled: false, filePaths: [file] };

  const opened = await t.handlers['editor:open'](t.event());
  assert.equal(opened.ok, true);
  assert.equal(opened.path, file);
  assert.equal(opened.text, '# Salut\nligne deux\n');
  assert.equal(opened.binary, false);
  assert.equal(t.window().title, 'Capri // Fichiers');

  const saved = await t.handlers['editor:save'](t.event(), '# Salut\nmodifié\n');
  assert.deepEqual(saved, { ok: true, path: file });
  assert.equal(fs.readFileSync(file, 'utf8'), '# Salut\nmodifié\n');
  t.cleanup();
});

test('a file that never had a path is written through Save As; cancelling it writes nothing', async () => {
  const t = setup();
  const copy = path.join(t.dir, 'copie.txt');

  // save with no file open: the same as Save As
  t.dialog.save = { canceled: true };
  const canceled = await t.handlers['editor:save'](t.event(), 'brouillon');
  assert.deepEqual(canceled, { ok: false, canceled: true });
  assert.equal(fs.existsSync(copy), false);

  t.dialog.save = { canceled: false, filePath: copy };
  const saved = await t.handlers['editor:save'](t.event(), 'brouillon');
  assert.deepEqual(saved, { ok: true, path: copy });
  assert.equal(fs.readFileSync(copy, 'utf8'), 'brouillon');
  assert.equal(t.window().title, 'Capri // Fichiers');

  // now it has a path: Save goes straight back there, without a dialog
  t.dialog.save = { canceled: true };
  const again = await t.handlers['editor:save'](t.event(), 'brouillon 2');
  assert.deepEqual(again, { ok: true, path: copy });
  assert.equal(fs.readFileSync(copy, 'utf8'), 'brouillon 2');
  t.cleanup();
});

test('a page that is not the editor is refused, for every command', async () => {
  const t = setup();
  const foreign = { sender: {}, senderFrame: {} };
  for (const channel of ['editor:start', 'editor:list', 'editor:read', 'editor:preview', 'editor:mkdir', 'editor:open-external', 'editor:open', 'editor:save', 'editor:save-as', 'editor:dirty']) {
    const result = await t.handlers[channel](foreign, 'x');
    assert.deepEqual(result, { ok: false, error: 'Accès refusé.' }, channel);
  }
  t.cleanup();
});

test('any file opens: bytes stay bytes, and a character that is not one is refused on save', async () => {
  const t = setup();
  const file = fileIn(t.dir, 'note.txt', 'avant');
  t.dialog.open = { canceled: false, filePaths: [file] };
  await t.handlers['editor:open'](t.event());

  // a text file still refuses a NUL byte on save
  const nullByte = await t.handlers['editor:save'](t.event(), 'a\u0000b');
  assert.equal(nullByte.ok, false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'avant');

  // a file that isn't text opens too, one character per byte, and saves the same bytes back
  const binary = path.join(t.dir, 'image.dat');
  const original = Buffer.from([137, 80, 0, 78, 0xff, 0x0a]);
  fs.writeFileSync(binary, original);
  t.dialog.open = { canceled: false, filePaths: [binary] };
  const opened = await t.handlers['editor:open'](t.event());
  assert.equal(opened.ok, true);
  assert.equal(opened.binary, true);
  assert.equal(opened.size, original.length);
  assert.equal(opened.text.length, original.length, 'one character per byte');

  // a character that is not a byte (0–255) is refused, and the file on disk is untouched
  const wrong = await t.handlers['editor:save'](t.event(), `${opened.text}€`);
  assert.equal(wrong.ok, false);
  assert.match(wrong.error, /octet/);
  assert.deepEqual(fs.readFileSync(binary), original, 'the file on disk is untouched');

  const edited = opened.text.replace('P', 'X');
  const saved = await t.handlers['editor:save'](t.event(), edited);
  assert.equal(saved.ok, true);
  assert.deepEqual(fs.readFileSync(binary), Buffer.from(edited, 'latin1'));

  // Save As keeps the file byte for byte too, even with no text passed along
  const copy = path.join(t.dir, 'copie.dat');
  t.dialog.save = { canceled: false, filePath: copy };
  const as = await t.handlers['editor:save-as'](t.event(), edited);
  assert.equal(as.ok, true);
  assert.deepEqual(fs.readFileSync(copy), Buffer.from(edited, 'latin1'));
  t.cleanup();
});

test('closing with unsaved changes asks first; cancelling keeps the window, accepting closes it', async () => {
  const t = setup();
  const file = fileIn(t.dir, 'note.txt', 'propre');
  t.dialog.open = { canceled: false, filePaths: [file] };
  await t.handlers['editor:open'](t.event());

  // nothing was changed: no question
  let prevented = false;
  t.window().emit('close', { preventDefault() { prevented = true; } });
  assert.equal(prevented, false);
  assert.equal(t.dialog.prompts, 0);

  await t.handlers['editor:dirty'](t.event(), true);
  t.dialog.answer = 0; // Annuler
  prevented = false;
  t.window().emit('close', { preventDefault() { prevented = true; } });
  assert.equal(prevented, true, 'the window stays open');
  assert.equal(t.dialog.prompts, 1);
  assert.equal(t.editor.isOpen(), true);

  t.dialog.answer = 1; // Fermer sans enregistrer
  prevented = false;
  t.window().emit('close', { preventDefault() { prevented = true; } });
  assert.equal(prevented, false);
  assert.equal(t.dialog.prompts, 2);
  t.editor.close();
  assert.equal(t.editor.isOpen(), false);
  t.cleanup();
});

test('an action line opens its project: a loaded window navigates, a new one starts there', async (t) => {
  const t1 = setup();
  t.after(() => t1.cleanup());
  const project = path.join(t1.dir, 'project');
  fs.mkdirSync(project);

  // already open: it goes to the folder without being rebuilt
  t1.editor.show(project);
  assert.deepEqual(t1.window().sent.at(-1), ['editor:goto', project]);

  // closed: the next window opens directly on it
  t1.window().close();
  t1.editor.show(project);
  const started = await t1.handlers['editor:start'](t1.event());
  assert.equal(started.ok, true);
  assert.equal(started.path, project);

  // anything that is not an existing folder falls back to the home folder
  t1.window().close();
  t1.editor.show('/definitely/not/here');
  const fallback = await t1.handlers['editor:start'](t1.event());
  assert.equal(fallback.path, t1.dir);
});

test('lists a folder with every kind of file, and only the shortcuts that exist', async () => {
  const t = setup();
  fs.mkdirSync(path.join(t.dir, 'Sous-dossier'));
  fileIn(t.dir, 'Makefile', 'all:\n\techo ok\n');
  fileIn(t.dir, '.secret', 'caché');
  fs.writeFileSync(path.join(t.dir, 'photo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

  const started = await t.handlers['editor:start'](t.event());
  assert.equal(started.ok, true);
  assert.equal(started.path, t.dir);
  assert.deepEqual(started.locations.map((location) => location.key), ['home']);

  const folder = started.entries.find((entry) => entry.name === 'Sous-dossier');
  assert.equal(folder.dir, true);
  assert.equal(folder.kind, 'folder');
  assert.equal(started.entries.find((entry) => entry.name === '.secret').hidden, true);
  assert.equal(started.entries.find((entry) => entry.name === 'photo.png').kind, 'image');
  assert.equal(started.entries.find((entry) => entry.name === 'Makefile').kind, 'text');

  const empty = await t.handlers['editor:list'](t.event(), path.join(t.dir, 'Sous-dossier'));
  assert.deepEqual(empty.entries, []);
  const notDir = await t.handlers['editor:list'](t.event(), path.join(t.dir, 'Makefile'));
  assert.equal(notDir.ok, false);
  assert.match(notDir.error, /dossier/);
  const relative = await t.handlers['editor:list'](t.event(), 'relative/path');
  assert.equal(relative.ok, false);
  t.cleanup();
});

test('reads any file, whatever its type or size; a big one is flagged, never refused', async () => {
  const t = setup();
  const files = [
    fileIn(t.dir, 'Makefile', 'all:\n\techo ok\n'),
    fileIn(t.dir, 'notes.weird-ext', 'bonjour\n'),
    fileIn(t.dir, '.env', 'CLE=1\n'),
    fileIn(t.dir, 'vide', ''),
  ];
  for (const file of files) {
    const result = await t.handlers['editor:read'](t.event(), file);
    assert.equal(result.ok, true, file);
    assert.equal(result.path, file);
  }

  // bytes that aren't text open too, one character per byte
  const binary = path.join(t.dir, 'photo.bin');
  const bytes = Buffer.from([0x89, 0x50, 0x00, 0x4e]);
  fs.writeFileSync(binary, bytes);
  const asBytes = await t.handlers['editor:read'](t.event(), binary);
  assert.equal(asBytes.ok, true);
  assert.equal(asBytes.binary, true);
  assert.equal(asBytes.text, bytes.toString('latin1'));

  // no size limit: a big file opens and saves back
  const huge = path.join(t.dir, 'huge.log');
  fs.writeFileSync(huge, 'x'.repeat(LARGE_BYTES + 1));
  const big = await t.handlers['editor:read'](t.event(), huge);
  assert.equal(big.ok, true);
  assert.equal(big.binary, false);
  assert.equal(big.size, LARGE_BYTES + 1);
  assert.equal((await t.handlers['editor:save'](t.event(), big.text)).ok, true);
  assert.equal(fs.statSync(huge).size, LARGE_BYTES + 1);

  const asFile = await t.handlers['editor:read'](t.event(), t.dir);
  assert.equal(asFile.ok, false);
  t.cleanup();
});

test('creates a folder, and refuses names that are not one plain folder name', async () => {
  const t = setup();
  const created = await t.handlers['editor:mkdir'](t.event(), t.dir, 'Nouveau dossier');
  assert.equal(created.ok, true);
  assert.equal(fs.statSync(created.path).isDirectory(), true);
  assert.equal(path.dirname(created.path), t.dir);

  for (const bad of ['', '   ', '.', '..', 'a/b', 'a\\b', 'x\u0000y']) {
    const refused = await t.handlers['editor:mkdir'](t.event(), t.dir, bad);
    assert.equal(refused.ok, false, JSON.stringify(bad));
  }

  const again = await t.handlers['editor:mkdir'](t.event(), t.dir, 'Nouveau dossier');
  assert.equal(again.ok, false);
  assert.match(again.error, /existe déjà/);

  const notDir = await t.handlers['editor:mkdir'](t.event(), fileIn(t.dir, 'f.txt', 'x'), 'x');
  assert.equal(notDir.ok, false);
  t.cleanup();
});

test('previews an image, and hands any file to the system application', async () => {
  const t = setup();
  const png = path.join(t.dir, 'dot.png');
  fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const preview = await t.handlers['editor:preview'](t.event(), png);
  assert.equal(preview.ok, true);
  assert.match(preview.dataUrl, /^data:image\/png;base64,/);

  // any size: an image past the old 8 MB cap still gets a preview
  const big = path.join(t.dir, 'big.png');
  fs.writeFileSync(big, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(9 * 1024 * 1024)]));
  const largePreview = await t.handlers['editor:preview'](t.event(), big);
  assert.equal(largePreview.ok, true);
  assert.ok(largePreview.dataUrl.length > 9 * 1024 * 1024);

  const text = fileIn(t.dir, 'note.txt', 'x');
  assert.equal((await t.handlers['editor:preview'](t.event(), text)).ok, false);

  assert.deepEqual(await t.handlers['editor:open-external'](t.event(), text), { ok: true });
  assert.deepEqual(t.shell.opened, [text]);
  const missing = await t.handlers['editor:open-external'](t.event(), path.join(t.dir, 'absent'));
  assert.equal(missing.ok, false);
  assert.match(missing.error, /Introuvable/);
  t.cleanup();
});
