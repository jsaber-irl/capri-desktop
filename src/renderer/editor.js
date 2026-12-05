'use strict';

// Her file window (editor.html): a Finder-like browser of the local computer with a text editor.
// The main process (main/editor-window.js) reads, writes, lists and creates; this page only draws
// what it is given and asks. File names are always written with textContent, never as markup.

const api = window.capriEditor;
const LARGE_BYTES = 4 * 1024 * 1024; // past this the editor says a file may be slow to open
const HEX_PAGE = 4096; // bytes shown per page of the hex view (256 lines of sixteen)
const $ = (id) => document.getElementById(id);
const el = {
  locations: $('locations'),
  listing: $('listing'),
  inspector: $('inspector'),
  crumbs: $('crumbs'),
  status: $('status'),
  count: $('count'),
  back: $('back'),
  forward: $('forward'),
  up: $('up'),
  search: $('search'),
  newFolder: $('new-folder'),
  refresh: $('refresh'),
  toggleView: $('toggle-view'),
  toggleHidden: $('toggle-hidden'),
  modal: $('folder-modal'),
  folderForm: $('folder-form'),
  folderName: $('folder-name'),
  folderWhere: $('folder-where'),
  folderError: $('folder-error'),
  folderCancel: $('folder-cancel'),
};

const state = {
  home: '',
  locations: [],
  dir: '',
  entries: [],
  history: [],
  at: -1,
  selected: null,
  open: null, // { path, name, kind, text, binary, size, dirty, entry }
  hex: false, // the hex view, for a binary file
  hexAt: 0, // the first byte it shows
  preview: null, // { path, dataUrl }
  pdf: null, // { doc, page, pages, zoom, loading, error }, for a PDF
  imageView: null, // { rotation, flipX, zoom }, for an image
  textSize: 12,
  reading: false, // the editor takes the whole window, like a reader
  view: 'list',
  showHidden: false,
  query: '',
  busy: false,
};

try {
  state.view = localStorage.getItem('capri-editor-view') === 'grid' ? 'grid' : 'list';
  state.showHidden = localStorage.getItem('capri-editor-hidden') === '1';
  const savedSize = localStorage.getItem('capri-editor-text-size');
  if (savedSize !== null && Number.isFinite(Number(savedSize))) state.textSize = Math.min(24, Math.max(10, Number(savedSize)));
} catch {
  // a profile that refuses storage still gets the default view
}

/* ---------- small helpers ---------- */

const basename = (file) => String(file || '').split(/[\\/]/).filter(Boolean).pop() || file || '';
const sepOf = (p) => (String(p).includes('\\') ? '\\' : '/');
const parentOf = (p) => {
  const sep = sepOf(p);
  const parts = String(p).split(/[\\/]/).filter(Boolean);
  if (!parts.length) return p;
  parts.pop();
  if (!parts.length) return sep;
  return (String(p).startsWith(sep) ? sep : '') + parts.join(sep);
};
const h = (tag, props = {}, ...children) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === null || value === undefined) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'html') node.innerHTML = value; // only our own static SVG
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2).toLowerCase(), value);
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
};

const formatSize = (bytes, isDir) => {
  if (isDir) return '—';
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 o';
  if (bytes < 1024) return `${bytes} o`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} Ko`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} Mo`;
  return `${(bytes / 1024 ** 3).toFixed(1)} Go`;
};
const dateFormat = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const formatDate = (ms) => (Number.isFinite(ms) && ms > 0 ? dateFormat.format(new Date(ms)) : '—');
const hex = (value, width) => Math.max(0, value).toString(16).toUpperCase().padStart(width, '0');
const CR = '\u240d'; // a textarea turns a carriage return into a newline: show it as ␍ instead
const asciiOf = (code) => (code >= 0x20 && code <= 0x7e ? String.fromCharCode(code) : '.');
const KINDS = {
  folder: 'Dossier',
  image: 'Image',
  video: 'Vidéo',
  audio: 'Audio',
  archive: 'Archive',
  pdf: 'PDF',
  document: 'Document',
  code: 'Code',
  text: 'Texte',
};
const kindLabel = (entry) => `${KINDS[entry.kind] || 'Fichier'}${entry.link ? ' · lien' : ''}`;

const SVG = {
  folder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M3 7.2v10.3l1.8 1h14.4l1.8-1V8.7l-1.8-1h-7.1L10 5.5H4.8z"/><path d="M3 9.2h18" opacity=".45"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4" opacity=".6"/></svg>',
  code: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4" opacity=".5"/><path d="m10 12-2 2.5 2 2.5M14 12l2 2.5-2 2.5"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="1.5"/><circle cx="9" cy="9.5" r="1.7"/><path d="m4 18 5-5 4 4 2.5-2.5L20 18"/></svg>',
  audio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"><path d="M9 17V6l9-2v11"/><circle cx="6.5" cy="17.5" r="2.5"/><circle cx="15.5" cy="15.5" r="2.5"/></svg>',
  video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="1.5"/><path d="m10 9 5 3-5 3z"/></svg>',
  archive: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M4 4h16v5H4zM5 9h14v11H5z"/><path d="M10 13h4" stroke-linecap="round"/></svg>',
  pdf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4" opacity=".5"/><path d="M9 17c1.5-3 2.5-5.5 3-7 .5 2 1.5 4 3 7" stroke-linecap="round"/></svg>',
  document: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"><path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4" opacity=".5"/><path d="M9 12h6M9 15h6M9 18h4" stroke-linecap="round"/></svg>',
};
const iconOf = (entry) => h('span', { class: 'ico', html: SVG[entry.dir ? 'folder' : entry.kind] || SVG.file, 'aria-hidden': 'true' });

/* ---------- listing ---------- */

const visibleEntries = () => {
  const query = state.query.trim().toLocaleLowerCase('fr');
  return state.entries
    .filter((entry) => (state.showHidden || !entry.hidden) && (!query || entry.name.toLocaleLowerCase('fr').includes(query)))
    .sort((a, b) => {
      if (a.dir !== b.dir) return a.dir ? -1 : 1;
      return a.name.localeCompare(b.name, 'fr', { numeric: true, sensitivity: 'base' });
    });
};

// Repaint the rows in place: pulling the listing down on every click would swallow the second
// click of a double-click, since the row under the cursor would no longer be the same element.
function paintSelection() {
  for (const row of el.listing.querySelectorAll('.row')) {
    row.setAttribute('aria-selected', row.dataset.path === state.selected?.path ? 'true' : 'false');
  }
}

function select(entry, { open = false } = {}) {
  if (!entry) return;
  if (state.open && state.open.path !== entry.path) {
    if (state.open.dirty && !confirm('Fermer le fichier sans enregistrer les modifications ?')) return;
    state.open = null;
    state.preview = null;
    api.dirty(false);
  }
  state.selected = entry;
  if (entry.dir) {
    if (open) navigate(entry.path);
    else { paintSelection(); renderInspector(); }
    return;
  }
  if (entry.kind === 'image' && state.preview?.path !== entry.path) loadPreview(entry);
  if (open) openFile(entry);
  else { paintSelection(); renderInspector(); }
}

async function openFile(entry) {
  if (entry.dir) return navigate(entry.path);
  if (state.open?.path === entry.path) return;
  if (entry.kind === 'image') {
    const result = await api.preview(entry.path);
    if (!result.ok) return setStatus(result.error, true);
    state.open = {
      path: entry.path, name: entry.name, kind: 'image', text: '', binary: true, size: entry.size, dirty: false, entry,
    };
    state.preview = { path: entry.path, dataUrl: result.dataUrl };
    state.imageView = { rotation: 0, flipX: false, zoom: 1 };
    state.pdf = null;
    api.dirty(false);
    setStatus(`Image ouverte · ${entry.name}`);
    renderInspector();
    return;
  }
  const result = await api.read(entry.path);
  if (!result.ok) return setStatus(result.error, true);
  state.open = {
    path: result.path, name: basename(result.path), kind: result.kind || entry.kind, text: result.text,
    binary: Boolean(result.binary), size: result.size, dirty: false, entry,
  };
  state.hex = Boolean(result.binary && state.open.kind !== 'pdf');
  state.hexAt = 0;
  state.preview = null;
  state.pdf = null;
  state.imageView = null;
  setStatus(`Ouvert · ${state.open.name}${result.binary && state.open.kind !== 'pdf' ? ' · octets' : ''}`);
  renderInspector();
  if (state.open.kind === 'pdf') return loadPdf();
  const area = el.inspector.querySelector('textarea');
  if (area) {
    area.focus();
    area.setSelectionRange(0, 0);
  }
}

async function loadPreview(entry) {
  const result = await api.preview(entry.path);
  if (!result.ok) return setStatus(result.error, true);
  state.preview = { path: entry.path, dataUrl: result.dataUrl };
  renderInspector();
}

// pdf.js lives in the repository and is loaded on demand from the same capri:// origin as
// this page; its worker is a local module too, so a PDF never leaves the computer.
let pdfModule = null;
function loadPdfjs() {
  if (!pdfModule) {
    pdfModule = import('capri://app/node_modules/pdfjs-dist/build/pdf.mjs').then((module) => {
      module.GlobalWorkerOptions.workerSrc = 'capri://app/node_modules/pdfjs-dist/build/pdf.worker.min.mjs';
      return module;
    });
  }
  return pdfModule;
}

function renderLocations() {
  el.locations.replaceChildren();
  for (const location of state.locations) {
    const sep = sepOf(location.path);
    const current = state.dir === location.path || state.dir.startsWith(location.path.endsWith(sep) ? location.path : location.path + sep);
    el.locations.append(h('button', {
      class: 'loc',
      type: 'button',
      'aria-current': current ? 'true' : 'false',
      title: location.path,
      onclick: () => navigate(location.path),
    }, h('span', { html: SVG.folder, 'aria-hidden': 'true' }), h('span', { class: 'loc-name', text: location.label })));
  }
}

function crumbChain(dir) {
  const sep = sepOf(dir);
  if (state.home && (dir === state.home || dir.startsWith(state.home + sep))) {
    const chain = [{ name: 'Accueil', path: state.home }];
    let acc = state.home;
    for (const part of dir.slice(state.home.length).split(sep).filter(Boolean)) {
      acc = acc + sep + part;
      chain.push({ name: part, path: acc });
    }
    return chain;
  }
  const chain = [];
  let acc = dir.startsWith(sep) ? sep : '';
  for (const part of String(dir).split(/[\\/]/).filter(Boolean)) {
    acc = acc === sep ? sep + part : acc ? acc + sep + part : part;
    chain.push({ name: part, path: acc });
  }
  return chain;
}

function renderCrumbs() {
  el.crumbs.replaceChildren();
  const chain = crumbChain(state.dir);
  chain.forEach((crumb, index) => {
    if (index) el.crumbs.append(h('span', { class: 'crumb-sep', text: '›', 'aria-hidden': 'true' }));
    const last = index === chain.length - 1;
    el.crumbs.append(h('button', {
      class: 'crumb',
      type: 'button',
      title: crumb.path,
      'aria-current': last ? 'page' : 'false',
      onclick: () => { if (!last) navigate(crumb.path); },
    }, crumb.name));
  });
}

function headRow() {
  return h('div', { class: 'head', 'aria-hidden': 'true' },
    h('span', { text: '' }),
    h('span', { text: 'Nom' }),
    h('span', { text: 'Type' }),
    h('span', { text: 'Modifié' }),
    h('span', { text: 'Taille' }));
}

function rowFor(entry) {
  const selected = state.selected?.path === entry.path;
  return h('button', {
    class: 'row',
    type: 'button',
    role: 'option',
    'aria-selected': selected ? 'true' : 'false',
    'aria-label': `${entry.name}, ${kindLabel(entry)}`,
    'data-path': entry.path,
    'data-kind': entry.kind,
    onclick: () => select(entry),
    ondblclick: () => select(entry, { open: true }),
  },
  iconOf(entry),
  h('span', { class: 'name', text: entry.name }),
  h('span', { class: 'kind', text: entry.link ? 'Lien' : (KINDS[entry.kind] || 'Fichier') }),
  h('span', { class: 'date', text: formatDate(entry.modified) }),
  h('span', { class: 'size', text: formatSize(entry.size, entry.dir) }));
}

function renderListing() {
  const visible = visibleEntries();
  if (state.selected && !visible.some((entry) => entry.path === state.selected.path)) state.selected = null;
  el.listing.classList.toggle('grid', state.view === 'grid');
  el.listing.replaceChildren();
  if (state.view === 'list' && visible.length) el.listing.append(headRow());
  for (const entry of visible) el.listing.append(rowFor(entry));
  if (!visible.length) {
    const searching = Boolean(state.query.trim());
    el.listing.append(h('div', { class: 'empty' },
      h('strong', { text: searching ? 'AUCUN RÉSULTAT' : 'DOSSIER VIDE' }),
      h('span', { text: searching ? 'Essayez un autre nom.' : (state.showHidden ? 'Rien ici pour le moment.' : 'Les fichiers cachés sont masqués · ◌ pour les voir.') })));
  }
  const total = state.entries.length;
  const shown = visible.length;
  el.count.textContent = shown === total ? `${total} élément${total > 1 ? 's' : ''}` : `${shown} / ${total} éléments`;
  el.toggleHidden.setAttribute('aria-pressed', state.showHidden ? 'true' : 'false');
  el.toggleView.textContent = state.view === 'grid' ? '☰' : '▦';
  el.toggleView.title = state.view === 'grid' ? 'Vue liste' : 'Vue grille';
}

/* ---------- inspector ---------- */

function paneHead(entry, sub) {
  return h('div', { class: 'pane-head' },
    h('span', { class: 'big', html: SVG[entry.dir ? 'folder' : entry.kind] || SVG.file, 'aria-hidden': 'true' }),
    h('div', {},
      h('h2', { text: entry.name }),
      h('p', { class: 'sub', text: sub })));
}

function metaList(entry) {
  const rows = [
    ['Type', kindLabel(entry)],
    ['Taille', formatSize(entry.size, entry.dir)],
    ['Modifié', formatDate(entry.modified)],
  ];
  if (entry.link) rows.push(['Lien', 'symbolique']);
  const list = h('dl', { class: 'meta' });
  for (const [term, value] of rows) list.append(h('dt', { text: term }), h('dd', { text: value }));
  return list;
}

function openExternalButton(entry) {
  return h('button', {
    type: 'button',
    onclick: async () => {
      const result = await api.openExternal(entry.path);
      if (!result.ok) setStatus(result.error, true);
      else setStatus(`Ouvert avec l’application par défaut · ${entry.name}`);
    },
  }, 'Ouvrir avec l’application');
}

function renderEmptyInspector() {
  el.inspector.replaceChildren(h('div', { class: 'inspector-empty' },
    h('span', { class: 'mark', text: 'C', 'aria-hidden': 'true' }),
    h('p', { class: 'eyebrow', text: 'CAPRI // FILES' }),
    h('h2', { text: 'Votre machine, sans quitter Capri.' }),
    h('p', { text: 'Choisissez un fichier pour le lire ou l’éditer, quel que soit son type ou sa taille. Double-cliquez pour ouvrir, ou créez un dossier avec ⌘⇧N.' }),
    h('p', { html: '<kbd>↵</kbd> ouvrir · <kbd>⌘S</kbd> enregistrer · <kbd>⌘O</kbd> ouvrir un fichier' })));
}

function renderDetails(entry) {
  el.inspector.replaceChildren();
  const pane = h('div', { class: 'pane' });
  pane.append(paneHead(entry, entry.dir ? 'Dossier' : kindLabel(entry)));
  pane.append(metaList(entry), h('p', { class: 'pathline', text: entry.path }));
  const actions = h('div', { class: 'actions' });
  if (entry.dir) {
    actions.append(h('button', { type: 'button', class: 'accent', onclick: () => navigate(entry.path) }, 'Ouvrir le dossier'));
  } else {
    actions.append(h('button', {
      type: 'button',
      class: 'accent',
      onclick: () => openFile(entry, { force: true }),
    }, 'Ouvrir dans l’éditeur'));
    if (entry.kind === 'image') {
      actions.append(h('button', { type: 'button', onclick: () => loadPreview(entry) }, 'Aperçu'));
    }
    actions.append(openExternalButton(entry));
  }
  pane.append(actions);
  if (state.preview?.path === entry.path) {
    pane.append(h('div', { class: 'preview' }, h('img', { src: state.preview.dataUrl, alt: `Aperçu de ${entry.name}` })));
  }
  el.inspector.append(pane);
}

// One byte in the hex view: two hex digits you can change, and the row's ASCII follows.
function hexByte(offset, code) {
  const cell = h('input', {
    class: 'hex-byte',
    type: 'text',
    maxlength: '2',
    autocomplete: 'off',
    spellcheck: 'false',
    'aria-label': `Octet à ${hex(offset, 8)}`,
  });
  cell.value = code === null ? '' : hex(code, 2);
  if (code === null) {
    cell.disabled = true;
    return cell;
  }
  cell.addEventListener('change', () => commitByte(offset, cell));
  cell.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') cell.blur();
  });
  return cell;
}

// A byte edited in the hex view: its two hex digits, its ASCII, and the file marked as changed.
function commitByte(offset, cell) {
  const text = state.open.text;
  const typed = cell.value.trim();
  const code = /^[0-9a-f]{1,2}$/i.test(typed) ? parseInt(typed, 16) : NaN;
  if (!Number.isInteger(code)) {
    cell.value = hex(text.charCodeAt(offset) & 0xff, 2);
    return setStatus('Octet invalide : deux chiffres hexadécimaux.', true);
  }
  state.open.text = text.slice(0, offset) + String.fromCharCode(code) + text.slice(offset + 1);
  cell.value = hex(code, 2);
  const ascii = cell.closest('.hex-row')?.querySelector('.hex-ascii');
  if (ascii) {
    const chars = ascii.textContent.split('');
    chars[offset % 16] = asciiOf(code);
    ascii.textContent = chars.join('');
  }
  markDirty();
  setStatus(`Octet ${hex(offset, 8)} = ${hex(code, 2)} · modifié`);
}

// One line of the hex view: its offset, sixteen editable bytes, and their ASCII beside them.
function hexRow(offset, text) {
  const bytes = [];
  let ascii = '';
  for (let i = 0; i < 16; i++) {
    const at = offset + i;
    const code = at < text.length ? text.charCodeAt(at) & 0xff : null;
    bytes.push(hexByte(at, code));
    ascii += code === null ? ' ' : asciiOf(code);
  }
  return h('div', { class: 'hex-row' },
    h('span', { class: 'hex-offset', text: hex(offset, 8) }),
    h('span', { class: 'hex-bytes' }, ...bytes),
    h('span', { class: 'hex-ascii', text: ascii }));
}

// The hex view: one page of the file's bytes, with the pages either side of it, so that a file
// of any size stays fast to draw (4096 bytes, 256 lines of sixteen, at a time).
function renderHex() {
  const text = state.open.text;
  const total = text.length;
  const pages = Math.max(1, Math.ceil(total / HEX_PAGE));
  const page = Math.min(Math.floor(state.hexAt / HEX_PAGE), pages - 1);
  const start = page * HEX_PAGE;
  const end = Math.min(total, start + HEX_PAGE);
  const nav = h('div', { class: 'hex-nav' },
    h('button', {
      type: 'button', class: 'hex-prev', disabled: page === 0 ? 'true' : null,
      onclick: () => { state.hexAt = Math.max(0, start - HEX_PAGE); renderInspector(); },
    }, '‹ Page'),
    h('span', { class: 'hex-range', text: `${hex(start, 8)}–${hex(Math.max(start, end - 1), 8)} · page ${page + 1}/${pages} · ${formatSize(total)}` }),
    h('button', {
      type: 'button', class: 'hex-next', disabled: page >= pages - 1 ? 'true' : null,
      onclick: () => { state.hexAt = start + HEX_PAGE; renderInspector(); },
    }, 'Page ›'));
  const rows = h('div', { class: 'hex-rows' });
  for (let at = start; at < end; at += 16) rows.append(hexRow(at, text));
  return h('div', { class: 'hex' }, nav, rows);
}

function toggleHex() {
  state.hex = !state.hex;
  renderInspector();
}

/* ---------- PDF ---------- */

let pdfPaint = 0;

async function loadPdf() {
  const open = state.open;
  if (!open || open.kind !== 'pdf') return;
  state.pdf = { doc: null, page: 1, pages: 0, zoom: 1, loading: true, error: '' };
  renderInspector();
  try {
    const pdfjs = await loadPdfjs();
    const data = Uint8Array.from(open.text, (character) => character.charCodeAt(0));
    const doc = await pdfjs.getDocument({ data }).promise;
    if (state.open !== open) return;
    state.pdf = {
      doc, page: 1, pages: doc.numPages, zoom: 1, loading: false, error: '',
      extra: new Array(doc.numPages).fill(0), deleted: new Array(doc.numPages).fill(false),
    };
    setStatus(`PDF · ${doc.numPages} page${doc.numPages > 1 ? 's' : ''} · édition en copie`);
  } catch (error) {
    if (state.open !== open) return;
    state.pdf = { ...state.pdf, loading: false, error: `Ce PDF ne peut pas être lu ici (${error?.message || 'format inconnu'}).` };
    setStatus('PDF illisible dans Capri', true);
  }
  renderInspector();
}

function pdfPage(delta) {
  if (!state.pdf?.doc) return;
  state.pdf.page = Math.min(state.pdf.pages, Math.max(1, state.pdf.page + delta));
  renderInspector();
}

function pdfZoom(delta) {
  if (!state.pdf?.doc) return;
  state.pdf.zoom = Math.min(3, Math.max(0.5, Math.round((state.pdf.zoom + delta) * 100) / 100));
  renderInspector();
}

function pdfTurn(delta) {
  const pdf = state.pdf;
  if (!pdf?.doc) return;
  const index = pdf.page - 1;
  pdf.extra[index] = ((pdf.extra[index] + delta) % 360 + 360) % 360;
  renderInspector();
}

function pdfKept() {
  const pdf = state.pdf;
  return pdf ? pdf.pages - pdf.deleted.filter(Boolean).length : 0;
}

function pdfToggleDelete() {
  const pdf = state.pdf;
  if (!pdf?.doc) return;
  const index = pdf.page - 1;
  if (!pdf.deleted[index] && pdfKept() <= 1) return setStatus('Un PDF doit garder au moins une page.', true);
  pdf.deleted[index] = !pdf.deleted[index];
  renderInspector();
}

async function savePdfCopy() {
  const pdf = state.pdf;
  if (!pdf?.doc || state.busy) return;
  if (pdfKept() < 1) return setStatus('Gardez au moins une page pour enregistrer.', true);
  state.busy = true;
  setStatus('Préparation de la copie PDF…');
  try {
    const rotations = [];
    for (let index = 0; index < pdf.pages; index++) {
      const page = await pdf.doc.getPage(index + 1);
      rotations.push(((page.rotate || 0) + (pdf.extra[index] || 0)) % 360);
    }
    const deleted = pdf.deleted.map((value, index) => (value ? index : -1)).filter((index) => index >= 0);
    const result = await api.savePdf(state.open.path, { rotations, deleted });
    if (!result.ok) {
      setStatus(result.canceled ? 'Enregistrement annulé' : result.error, !result.canceled);
      return;
    }
    pdf.extra.fill(0);
    pdf.deleted.fill(false);
    renderInspector();
    setStatus(`Copie PDF enregistrée · ${result.path}`);
  } catch (error) {
    setStatus(error?.message || 'Enregistrement impossible.', true);
  } finally {
    state.busy = false;
  }
}

async function paintPdf(stage) {
  const pdf = state.pdf;
  if (!pdf?.doc || !stage.isConnected) return;
  const token = ++pdfPaint;
  try {
    const page = await pdf.doc.getPage(pdf.page);
    if (token !== pdfPaint || !stage.isConnected) return;
    const base = page.getViewport({ scale: 1 });
    const available = Math.max(280, (stage.clientWidth || 640) - 30);
    const scale = Math.max(0.2, Math.min(4, available / base.width)) * pdf.zoom;
    const rotation = ((page.rotate || 0) + (pdf.extra[pdf.page - 1] || 0)) % 360;
    const viewport = page.getViewport({ scale, rotation });
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const canvas = h('canvas', { class: 'pdf-page', 'aria-label': `Page ${pdf.page} sur ${pdf.pages}` });
    canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
    canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;
    const context = canvas.getContext('2d');
    stage.replaceChildren(canvas);
    await page.render({
      canvasContext: context,
      viewport,
      transform: dpr === 1 ? null : [dpr, 0, 0, dpr, 0, 0],
    }).promise;
  } catch (error) {
    if (token === pdfPaint) stage.replaceChildren(h('p', { class: 'hint', text: `Page illisible : ${error?.message || 'erreur'}` }));
  }
}

function renderPdf() {
  el.inspector.replaceChildren();
  const pane = h('div', { class: 'pane viewer' });
  const pdf = state.pdf;
  const ready = Boolean(pdf?.doc);
  const file = h('div', { class: 'file' },
    h('strong', { text: state.open.name }),
    h('span', { text: state.open.path }));
  pane.append(h('div', { class: 'editor-head' }, file,
    h('button', {
      type: 'button', class: 'accent', title: 'Enregistrer une copie modifiée', disabled: ready ? null : 'true',
      onclick: savePdfCopy,
    }, 'Copie PDF…'),
    h('button', {
      type: 'button',
      onclick: async () => {
        const result = await api.openExternal(state.open.path);
        setStatus(result.ok ? 'Ouvert avec l’application par défaut' : result.error, !result.ok);
      },
    }, 'Ouvrir avec…'),
    h('button', { type: 'button', title: 'Fermer le lecteur', 'aria-label': 'Fermer le lecteur', onclick: closeEditor }, '✕')));
  if (!pdf || pdf.loading) {
    pane.append(h('div', { class: 'hint', text: 'Lecture du PDF…' }));
    el.inspector.append(pane);
    return;
  }
  if (pdf.error) {
    pane.append(h('div', { class: 'hint', text: pdf.error }));
    el.inspector.append(pane);
    return;
  }
  const index = pdf.page - 1;
  const pageInput = h('input', {
    class: 'pdf-page-input', type: 'number', min: '1', max: String(pdf.pages), value: String(pdf.page), 'aria-label': 'Page',
  });
  pageInput.addEventListener('change', () => {
    const value = Number(pageInput.value);
    if (!Number.isFinite(value)) return renderInspector();
    pdf.page = Math.min(pdf.pages, Math.max(1, Math.round(value)));
    renderInspector();
  });
  const removed = pdf.deleted.filter(Boolean).length;
  const stateLabel = pdf.deleted[index] ? ' · supprimée de la copie'
    : pdf.extra[index] ? ` · pivotée de ${pdf.extra[index]}°` : '';
  const bar = h('div', { class: 'pdf-bar' },
    h('button', { type: 'button', disabled: pdf.page <= 1 ? 'true' : null, 'aria-label': 'Page précédente', onclick: () => pdfPage(-1) }, '‹'),
    pageInput,
    h('span', { class: 'pdf-count', text: `/ ${pdf.pages}${removed ? ` · ${pdf.pages - removed} gardée${pdf.pages - removed > 1 ? 's' : ''}` : ''}${stateLabel}` }),
    h('button', { type: 'button', disabled: pdf.page >= pdf.pages ? 'true' : null, 'aria-label': 'Page suivante', onclick: () => pdfPage(1) }, '›'),
    h('span', { class: 'spacer' }),
    h('button', { type: 'button', 'aria-label': 'Réduire', onclick: () => pdfZoom(-0.25) }, '−'),
    h('span', { class: 'pdf-zoom', text: `${Math.round(pdf.zoom * 100)} %` }),
    h('button', { type: 'button', 'aria-label': 'Agrandir', onclick: () => pdfZoom(0.25) }, '+'),
    h('button', { type: 'button', onclick: () => { pdf.zoom = 1; renderInspector(); } }, 'Ajuster'));
  const editBar = h('div', { class: 'pdf-bar pdf-edit-bar' },
    h('span', { class: 'pdf-edit-label', text: 'Cette page' }),
    h('button', { type: 'button', title: 'Pivoter à gauche', onclick: () => pdfTurn(-90) }, 'Pivoter ←'),
    h('button', { type: 'button', title: 'Pivoter à droite', onclick: () => pdfTurn(90) }, 'Pivoter →'),
    h('button', {
      type: 'button', class: pdf.deleted[index] ? 'accent' : null,
      title: pdf.deleted[index] ? 'Garder de nouveau cette page dans la copie' : 'Retirer cette page de la copie',
      onclick: pdfToggleDelete,
    }, pdf.deleted[index] ? 'Annuler' : 'Supprimer'),
    removed || pdf.extra.some(Boolean)
      ? h('span', { class: 'pdf-edited', text: 'copie non enregistrée' })
      : null);
  const stage = h('div', { class: 'pdf-stage' });
  pane.append(bar, editBar, stage, h('p', {
    class: 'viewer-note',
    text: 'Rotations et suppressions ne s’appliquent qu’à « Copie PDF… » ; l’original reste intact.',
  }));
  el.inspector.append(pane);
  requestAnimationFrame(() => paintPdf(stage));
}

/* ---------- images ---------- */

function drawImageCanvas(dataUrl, view) {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => {
      try {
        const rotation = Number(view?.rotation) || 0;
        const flipX = view?.flipX === true;
        const swap = rotation % 180 !== 0;
        const canvas = document.createElement('canvas');
        canvas.width = swap ? image.naturalHeight : image.naturalWidth;
        canvas.height = swap ? image.naturalWidth : image.naturalHeight;
        const context = canvas.getContext('2d');
        context.translate(canvas.width / 2, canvas.height / 2);
        context.rotate(rotation * Math.PI / 180);
        context.scale(flipX ? -1 : 1, 1);
        context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
        resolve(canvas);
      } catch (error) {
        reject(error);
      }
    };
    image.onerror = () => reject(new Error('Image illisible.'));
    image.src = dataUrl;
  });
}

function imageView() {
  if (!state.imageView) state.imageView = { rotation: 0, flipX: false, zoom: 1 };
  return state.imageView;
}

async function saveImageCopy() {
  if (!state.open || state.open.kind !== 'image' || !state.preview) return;
  try {
    const canvas = await drawImageCanvas(state.preview.dataUrl, imageView());
    const name = `${basename(state.open.path).replace(/\.[^.]+$/, '')}-modifiee.png`;
    const result = await api.saveImage(canvas.toDataURL('image/png'), name);
    if (!result.ok) {
      if (!result.canceled) setStatus(result.error, true);
      return;
    }
    setStatus(`Copie PNG enregistrée · ${result.path}`);
  } catch (error) {
    setStatus(error?.message || 'Image illisible.', true);
  }
}

function renderImage() {
  el.inspector.replaceChildren();
  const view = imageView();
  const pane = h('div', { class: 'pane viewer' });
  const file = h('div', { class: 'file' },
    h('strong', { text: state.open.name }),
    h('span', { text: `${state.open.path} · ${formatSize(state.open.size)}` }));
  pane.append(h('div', { class: 'editor-head' }, file,
    h('button', { type: 'button', title: 'Enregistrer une copie PNG', onclick: saveImageCopy }, 'Copie PNG…'),
    h('button', { type: 'button', title: 'Fermer l’image', 'aria-label': 'Fermer l’image', onclick: closeEditor }, '✕')));
  pane.append(h('div', { class: 'image-bar' },
    h('button', { type: 'button', title: 'Pivoter à gauche', 'aria-label': 'Pivoter à gauche', onclick: () => { view.rotation = (view.rotation + 270) % 360; renderInspector(); } }, 'Pivoter ←'),
    h('button', { type: 'button', title: 'Pivoter à droite', 'aria-label': 'Pivoter à droite', onclick: () => { view.rotation = (view.rotation + 90) % 360; renderInspector(); } }, 'Pivoter →'),
    h('button', { type: 'button', title: 'Miroir horizontal', 'aria-label': 'Miroir horizontal', 'aria-pressed': view.flipX ? 'true' : 'false', onclick: () => { view.flipX = !view.flipX; renderInspector(); } }, 'Miroir'),
    h('span', { class: 'spacer' }),
    h('button', { type: 'button', 'aria-label': 'Réduire', onclick: () => { view.zoom = Math.max(0.25, Math.round((view.zoom - 0.25) * 100) / 100); renderInspector(); } }, '−'),
    h('span', { class: 'pdf-zoom', text: `${Math.round(view.zoom * 100)} %` }),
    h('button', { type: 'button', 'aria-label': 'Agrandir', onclick: () => { view.zoom = Math.min(3, Math.round((view.zoom + 0.25) * 100) / 100); renderInspector(); } }, '+'),
    h('button', { type: 'button', onclick: () => { view.zoom = 1; renderInspector(); } }, 'Ajuster')));
  const stage = h('div', { class: 'image-stage' });
  pane.append(stage, h('p', { class: 'viewer-note', text: 'Rotation et miroir sont visuels ; « Copie PNG… » enregistre le résultat à côté de l’original.' }));
  el.inspector.append(pane);
  drawImageCanvas(state.preview.dataUrl, view).then((canvas) => {
    if (!stage.isConnected) return;
    canvas.className = 'image-canvas';
    canvas.style.width = `${Math.round(view.zoom * 100)}%`;
    canvas.setAttribute('aria-label', `Aperçu de ${state.open.name}`);
    stage.replaceChildren(canvas);
  }).catch((error) => setStatus(error.message, true));
}

// Something changed: the window marks itself unsaved (the dot by the name, and a line of status).
function markDirty() {
  state.open.dirty = true;
  api.dirty(true);
  const dot = el.inspector.querySelector('.dirty-dot');
  if (dot) dot.textContent = ' •';
  setStatus('Modifié · non enregistré');
}

function setTextSize(delta) {
  state.textSize = Math.min(24, Math.max(10, state.textSize + delta));
  try { localStorage.setItem('capri-editor-text-size', String(state.textSize)); } catch {}
  const area = el.inspector.querySelector('textarea');
  if (area) area.style.fontSize = `${state.textSize}px`;
  setStatus(`Taille du texte · ${state.textSize} px`);
}

function toggleReading() {
  state.reading = !state.reading;
  document.body.classList.toggle('reading', state.reading);
  const button = el.inspector.querySelector('.reading-toggle');
  if (button) button.setAttribute('aria-pressed', state.reading ? 'true' : 'false');
  setStatus(state.reading ? 'Mode lecture · Échap pour revenir aux fichiers' : 'Mode fichiers');
}

function renderEditor() {
  el.inspector.replaceChildren();
  const pane = h('div', { class: 'pane' });
  const name = h('strong', {}, document.createTextNode(state.open.name), h('span', { class: 'dirty-dot', 'data-dirty': 'true', text: state.open.dirty ? ' •' : '' }));
  const sub = h('span', { text: state.open.path });
  const head = h('div', { class: 'editor-head' },
    h('div', { class: 'file' }, name, sub),
    h('div', { class: 'reader-tools' },
      h('button', { type: 'button', title: 'Réduire le texte (⌘−)', 'aria-label': 'Réduire le texte', onclick: () => setTextSize(-1) }, 'A−'),
      h('button', { type: 'button', title: 'Agrandir le texte (⌘+)', 'aria-label': 'Agrandir le texte', onclick: () => setTextSize(1) }, 'A+'),
      h('button', {
        type: 'button', class: 'reading-toggle', 'aria-pressed': state.reading ? 'true' : 'false',
        title: 'Mode lecture, pleine largeur', 'aria-label': 'Mode lecture', onclick: toggleReading,
      }, '⤢')),
    state.open.binary ? h('button', { type: 'button', class: 'hex-toggle', title: state.hex ? 'Éditer les octets, un caractère chacun' : 'Vue hexadécimale', onclick: toggleHex }, state.hex ? 'Texte' : 'Hexa') : null,
    h('button', { type: 'button', class: 'accent', title: 'Enregistrer (⌘S)', onclick: () => save(false) }, 'Enregistrer'),
    h('button', { type: 'button', title: 'Enregistrer sous (⌘⇧S)', onclick: () => save(true) }, 'Sous…'),
    h('button', { type: 'button', title: 'Fermer l’éditeur', 'aria-label': 'Fermer l’éditeur', onclick: closeEditor }, '✕'));
  const area = h('textarea', { spellcheck: 'false', 'aria-label': `Contenu de ${state.open.name}` });
  area.style.fontSize = `${state.textSize}px`;
  // a binary file's carriage returns would become newlines in the textarea: keep them as ␍
  area.value = state.open.binary ? state.open.text.replace(/\r/g, CR) : state.open.text;
  area.addEventListener('input', () => {
    state.open.text = state.open.binary ? area.value.replace(/\u240d/g, '\r') : area.value;
    markDirty();
  });
  pane.append(head);
  // a file that isn't text opens as bytes, and a big one opens all the same: say so in one line
  const notes = [
    state.open.binary ? 'fichier binaire · un caractère = un octet (0–255), enregistré tel quel' : '',
    state.open.size > LARGE_BYTES ? `fichier volumineux (${formatSize(state.open.size)}) · l’ouverture et l’enregistrement peuvent être lents` : '',
  ].filter(Boolean);
  if (notes.length) pane.append(h('div', { class: 'hint', text: `${notes.join(' · ')}.` }));
  // a binary file shows its bytes, sixteen a line, unless you switch to editing them one by one
  if (state.open.binary && state.hex) pane.append(renderHex());
  else pane.append(h('div', { class: 'editor' }, area));
  el.inspector.append(pane);
}

function renderInspector() {
  if (state.open) {
    if (state.open.kind === 'pdf') return renderPdf();
    if (state.open.kind === 'image') return renderImage();
    return renderEditor();
  }
  if (!state.selected) return renderEmptyInspector();
  renderDetails(state.selected);
}

function renderAll() {
  renderLocations();
  renderCrumbs();
  renderListing();
  renderInspector();
  el.back.disabled = state.at <= 0;
  el.forward.disabled = state.at >= state.history.length - 1;
  el.up.disabled = !parentOf(state.dir) || parentOf(state.dir) === state.dir;
}

/* ---------- navigation ---------- */

function setStatus(text, error = false) {
  el.status.textContent = text;
  el.status.dataset.error = error ? 'true' : 'false';
}

async function navigate(target, { push = true, step = null } = {}) {
  if (!target || state.busy) return;
  if (state.open?.dirty && !confirm('Changer de dossier sans enregistrer les modifications ?')) return;
  state.busy = true;
  const result = await api.list(target);
  state.busy = false;
  if (!result.ok) return setStatus(result.error, true);
  state.home = result.home;
  state.locations = result.locations;
  state.dir = result.path;
  state.entries = result.entries;
  state.selected = null;
  state.open = null;
  state.hex = false;
  state.hexAt = 0;
  state.preview = null;
  state.query = '';
  el.search.value = '';
  api.dirty(false);
  if (push) {
    state.history = state.history.slice(0, state.at + 1);
    state.history.push(result.path);
    state.at = state.history.length - 1;
  } else if (Number.isInteger(step)) {
    state.at = step;
  }
  renderAll();
  setStatus(`${result.entries.length} élément${result.entries.length > 1 ? 's' : ''} · ${result.path}`);
}

function start(result) {
  state.home = result.home;
  state.locations = result.locations;
  state.dir = result.path;
  state.entries = result.entries;
  state.history = [result.path];
  state.at = 0;
  renderAll();
  setStatus(`Prêt · ${result.path}`);
}

/* ---------- editing ---------- */

async function save(as) {
  if (!state.open || state.busy || state.open.kind === 'pdf' || state.open.kind === 'image') return;
  state.busy = true;
  setStatus(as ? 'Enregistrement sous…' : 'Enregistrement…');
  const result = await (as ? api.saveAs(state.open.text, state.open.binary) : api.save(state.open.text, state.open.binary));
  state.busy = false;
  if (!result.ok) {
    if (result.canceled) return setStatus('Enregistrement annulé');
    return setStatus(result.error, true);
  }
  state.open.path = result.path;
  state.open.name = basename(result.path);
  state.open.dirty = false;
  api.dirty(false);
  setStatus(`Enregistré · ${result.path}`);
  renderInspector();
  await refresh();
}

function closeEditor() {
  if (state.open?.dirty && !confirm('Fermer sans enregistrer les modifications ?')) return;
  state.open = null;
  state.hex = false;
  state.hexAt = 0;
  state.pdf = null;
  state.imageView = null;
  api.dirty(false);
  setStatus('Éditeur fermé');
  renderInspector();
}

async function refresh() {
  if (state.busy || !state.dir) return;
  state.busy = true;
  const result = await api.list(state.dir);
  state.busy = false;
  if (!result.ok) return setStatus(result.error, true);
  state.entries = result.entries;
  state.locations = result.locations;
  state.home = result.home;
  if (state.selected) state.selected = result.entries.find((entry) => entry.path === state.selected.path) || null;
  if (state.open) {
    const entry = result.entries.find((item) => item.path === state.open.path);
    if (entry) state.open.entry = entry;
  }
  renderAll();
}

async function openDialog() {
  if (state.open?.dirty && !confirm('Fermer le fichier sans enregistrer les modifications ?')) return;
  const result = await api.open();
  if (!result.ok) {
    if (!result.canceled) setStatus(result.error, true);
    return;
  }
  if (result.kind === 'image') {
    const preview = await api.preview(result.path);
    if (!preview.ok) return setStatus(preview.error, true);
    state.open = {
      path: result.path, name: basename(result.path), kind: 'image', text: '', binary: true, size: result.size, dirty: false, entry: null,
    };
    state.preview = { path: result.path, dataUrl: preview.dataUrl };
    state.imageView = { rotation: 0, flipX: false, zoom: 1 };
  } else {
    state.open = {
      path: result.path, name: basename(result.path), kind: result.kind || 'text', text: result.text,
      binary: Boolean(result.binary), size: result.size, dirty: false, entry: null,
    };
    state.hex = Boolean(result.binary && state.open.kind !== 'pdf');
    state.pdf = null;
  }
  state.hexAt = 0;
  state.selected = null;
  api.dirty(false);
  setStatus(`Ouvert · ${result.path}`);
  renderAll();
  if (state.open.kind === 'pdf') loadPdf();
  const area = el.inspector.querySelector('textarea');
  if (area) area.focus();
}

/* ---------- new folder ---------- */

function openFolderModal() {
  if (!state.dir) return;
  el.folderWhere.textContent = state.dir === state.home ? 'l’accueil' : `« ${basename(state.dir)} »`;
  el.folderError.textContent = '';
  el.folderName.value = '';
  el.modal.hidden = false;
  el.folderName.focus();
}

function closeFolderModal() {
  el.modal.hidden = true;
  el.folderError.textContent = '';
}

async function createFolder(event) {
  event.preventDefault();
  const name = el.folderName.value.trim();
  if (!name) {
    el.folderError.textContent = 'Donnez un nom au dossier.';
    return;
  }
  const result = await api.mkdir(state.dir, name);
  if (!result.ok) {
    el.folderError.textContent = result.error;
    return;
  }
  closeFolderModal();
  await refresh();
  const created = state.entries.find((entry) => entry.path === result.path);
  if (created) select(created);
  setStatus(`Dossier créé · ${name}`);
}

/* ---------- events ---------- */

el.locations.addEventListener('click', (event) => {
  const button = event.target.closest('.loc');
  if (button) navigate(button.title);
});

el.listing.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && state.selected) {
    event.preventDefault();
    select(state.selected, { open: true });
    return;
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const rows = visibleEntries();
    if (!rows.length) return;
    const at = rows.findIndex((entry) => entry.path === state.selected?.path);
    const next = event.key === 'ArrowDown' ? Math.min(rows.length - 1, at + 1) : Math.max(0, at < 0 ? 0 : at - 1);
    select(rows[next]);
    const row = el.listing.querySelector(`[data-path="${CSS.escape(rows[next].path)}"]`);
    row?.scrollIntoView({ block: 'nearest' });
  }
});

el.back.addEventListener('click', () => {
  if (state.at <= 0) return;
  navigate(state.history[state.at - 1], { push: false, step: state.at - 1 });
});
el.forward.addEventListener('click', () => {
  if (state.at >= state.history.length - 1) return;
  navigate(state.history[state.at + 1], { push: false, step: state.at + 1 });
});
el.up.addEventListener('click', () => navigate(parentOf(state.dir)));
el.refresh.addEventListener('click', () => refresh());
el.newFolder.addEventListener('click', openFolderModal);
el.folderCancel.addEventListener('click', closeFolderModal);
el.folderForm.addEventListener('submit', createFolder);
el.modal.addEventListener('click', (event) => { if (event.target === el.modal) closeFolderModal(); });
el.search.addEventListener('input', () => {
  state.query = el.search.value;
  renderListing();
});
el.toggleView.addEventListener('click', () => {
  state.view = state.view === 'grid' ? 'list' : 'grid';
  try { localStorage.setItem('capri-editor-view', state.view); } catch {}
  renderListing();
});
el.toggleHidden.addEventListener('click', () => {
  state.showHidden = !state.showHidden;
  try { localStorage.setItem('capri-editor-hidden', state.showHidden ? '1' : '0'); } catch {}
  renderListing();
});

window.addEventListener('keydown', (event) => {
  const meta = event.metaKey || event.ctrlKey;
  const key = event.key.toLowerCase();
  if (event.key === 'Escape') {
    if (!el.modal.hidden) {
      event.preventDefault();
      closeFolderModal();
      return;
    }
    if (state.reading) {
      event.preventDefault();
      toggleReading();
      return;
    }
    if (state.query) {
      event.preventDefault();
      state.query = '';
      el.search.value = '';
      renderListing();
      el.search.blur();
      return;
    }
  }
  if (!meta && state.open?.kind === 'pdf' && !['INPUT', 'TEXTAREA'].includes(event.target?.tagName)) {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      pdfPage(event.key === 'ArrowRight' ? 1 : -1);
      return;
    }
  }
  if (!meta) return;
  if (key === '=' || key === '+') {
    event.preventDefault();
    setTextSize(1);
    return;
  }
  if (key === '-') {
    event.preventDefault();
    setTextSize(-1);
    return;
  }
  if (key === 's') {
    event.preventDefault();
    if (state.open) save(event.shiftKey);
  } else if (key === 'o') {
    event.preventDefault();
    openDialog();
  } else if (key === 'n' && event.shiftKey) {
    event.preventDefault();
    openFolderModal();
  } else if (key === 'f') {
    event.preventDefault();
    el.search.focus();
    el.search.select();
  } else if (key === '[') {
    event.preventDefault();
    el.back.click();
  } else if (key === ']') {
    event.preventDefault();
    el.forward.click();
  }
});

/* ---------- boot ---------- */

api.start().then((result) => {
  if (!result.ok) return setStatus(result.error || 'Ouverture impossible', true);
  start(result);
}).catch((error) => setStatus(error?.message || 'Ouverture impossible', true));

// the window is already open and another folder is asked for (an action line in the overlay)
api.goto?.((dir) => {
  if (dir && dir !== state.dir) navigate(dir);
});
