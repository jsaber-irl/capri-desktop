'use strict';

// Her file window: a local, Finder-like browser of the computer with a text editor inside it.
// Nothing leaves the computer, and nothing is written without the user asking for it.
// Every file opens and can be edited, whatever its type and size: text is read as UTF-8, anything
// else byte for byte (one character per byte, written back unchanged), and images get a preview.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { applyPdfEdits, MAX_BYTES: MAX_PDF_BYTES } = require('./pdf-edit');

const FILTERS = [
  { name: 'Fichiers texte', extensions: ['txt', 'md', 'markdown', 'json', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'css', 'html', 'htm', 'xml', 'yml', 'yaml', 'toml', 'ini', 'conf', 'csv', 'log', 'svg', 'sh', 'ps1', 'py', 'c', 'h', 'cpp', 'rs', 'go', 'java'] },
  { name: 'Tous les fichiers', extensions: ['*'] },
];

const IMAGE_TYPES = new Map([
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.gif', 'image/gif'],
  ['.webp', 'image/webp'],
  ['.bmp', 'image/bmp'],
  ['.ico', 'image/x-icon'],
  ['.avif', 'image/avif'],
]);

const CODE = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.json', '.css', '.scss', '.html', '.htm', '.xml', '.yml', '.yaml', '.toml', '.ini', '.conf', '.sh', '.zsh', '.bash', '.ps1', '.py', '.rb', '.go', '.rs', '.c', '.h', '.cpp', '.hpp', '.java', '.php', '.sql', '.swift', '.kt', '.lua', '.pl']);
const TEXT = new Set(['.txt', '.md', '.markdown', '.rtf', '.log', '.csv', '.tsv', '.env', '.gitignore', '.editorconfig']);
const AUDIO = new Set(['.mp3', '.wav', '.flac', '.ogg', '.m4a', '.aac', '.aiff', '.opus']);
const VIDEO = new Set(['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v']);
const ARCHIVE = new Set(['.zip', '.tar', '.gz', '.tgz', '.rar', '.7z', '.dmg', '.pkg', '.iso']);
const DOCUMENT = new Set(['.pdf', '.doc', '.docx', '.pages', '.rtf', '.odt', '.xls', '.xlsx', '.numbers', '.ppt', '.pptx', '.key']);

const REFUSED = Object.freeze({ ok: false, error: 'Accès refusé.' });
const CANCELED = Object.freeze({ ok: false, canceled: true });

const kindOf = (name, isDir) => {
  if (isDir) return 'folder';
  const ext = path.extname(name).toLowerCase();
  if (IMAGE_TYPES.has(ext)) return 'image';
  if (VIDEO.has(ext)) return 'video';
  if (AUDIO.has(ext)) return 'audio';
  if (ARCHIVE.has(ext)) return 'archive';
  if (DOCUMENT.has(ext)) return ext === '.pdf' ? 'pdf' : 'document';
  if (CODE.has(ext)) return 'code';
  return 'text';
};

// Text is decided from the bytes: no NUL, and valid UTF-8. An extension proves nothing.
const isText = (buffer) => {
  if (buffer.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(buffer);
    return true;
  } catch {
    return false;
  }
};

function createEditorWindow({ BrowserWindow, ipcMain, dialog, shell = null, app = null, preload, protocolUrl = 'capri://app/src/renderer/editor.html', fsx = fs }) {
  let win = null;
  let startDir = ''; // the folder asked for while the window is being created
  let currentPath = '';
  let currentBinary = false;
  let dirty = false;
  let allowClose = false;

  const owns = (event) => Boolean(win && !win.isDestroyed() && event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame);
  // the window keeps its own name whatever file is open (the path is in the page's breadcrumbs)
  const title = () => 'Capri // Fichiers';
  const home = () => {
    try {
      return app?.getPath?.('home') || os.homedir();
    } catch {
      return os.homedir();
    }
  };
  const reason = (error) => {
    if (error?.code === 'ENOENT') return 'Introuvable.';
    if (error?.code === 'EACCES' || error?.code === 'EPERM') return 'Accès refusé.';
    if (error?.code === 'EEXIST') return 'Ce nom existe déjà.';
    if (error?.code === 'ENOTDIR') return 'Ce n’est pas un dossier.';
    if (error?.code === 'EISDIR') return 'Ce n’est pas un fichier.';
    if (error instanceof RangeError) return 'Fichier trop volumineux pour la mémoire disponible.';
    return error?.message || 'Action impossible.';
  };

  const safePath = (value) => {
    if (typeof value !== 'string' || !value || value.length > 4096 || value.includes('\u0000') || !path.isAbsolute(value)) throw new Error('Chemin invalide.');
    return path.resolve(value);
  };
  const existingPath = (value) => {
    const target = safePath(value);
    fsx.statSync(target); // throws ENOENT / EACCES
    return target;
  };
  const directory = (value) => {
    const target = safePath(value);
    if (!fsx.statSync(target).isDirectory()) throw new Error('Ce n’est pas un dossier.');
    return target;
  };
  const file = (value) => {
    const target = safePath(value);
    if (!fsx.statSync(target).isFile()) throw new Error('Ce n’est pas un fichier.');
    return target;
  };

  // the file now open in the window (a new one, or one just saved elsewhere)
  const adopt = (target, binary = false) => {
    currentPath = target;
    currentBinary = binary;
    dirty = false;
    win?.setTitle(title());
  };

  // Any file opens, whatever its type and size: UTF-8 text as it is, anything else byte for byte
  // (each character is one byte), so that an edit and a save give the same bytes back.
  const readAny = (target) => {
    const stat = fsx.statSync(target);
    if (!stat.isFile()) throw new Error('Ce n’est pas un fichier.');
    const buffer = fsx.readFileSync(target);
    const binary = !isText(buffer);
    return { text: buffer.toString(binary ? 'latin1' : 'utf8'), binary, size: stat.size };
  };

  // Text is written back as UTF-8; any other file byte for byte, refusing a character that is not
  // one byte (0–255) rather than changing the file under the user.
  const write = (target, text, binary = false) => {
    if (typeof text !== 'string') throw new Error('Texte invalide ou illisible.');
    if (binary) {
      if (/[^\u0000-\u00ff]/.test(text)) throw new Error('Fichier binaire : un caractère n’est pas un octet (0–255).');
      fsx.writeFileSync(target, Buffer.from(text, 'latin1'));
      return;
    }
    if (text.includes('\u0000')) throw new Error('Texte invalide ou illisible.');
    fsx.writeFileSync(target, text, 'utf8');
  };

  const locations = () => {
    const wanted = [
      ['home', 'Accueil'],
      ['desktop', 'Bureau'],
      ['documents', 'Documents'],
      ['downloads', 'Téléchargements'],
      ['pictures', 'Images'],
      ['music', 'Musique'],
      ['videos', 'Films'],
    ];
    const seen = new Set();
    const found = [];
    for (const [key, label] of wanted) {
      let where;
      try {
        where = app?.getPath?.(key);
      } catch {
        where = null;
      }
      if (!where || seen.has(where)) continue;
      let stat;
      try {
        stat = fsx.statSync(where);
      } catch {
        continue;
      }
      if (!stat.isDirectory()) continue;
      seen.add(where);
      found.push({ key, label, path: where });
    }
    return found;
  };

  const listing = (target) => {
    const dir = directory(target);
    const entries = fsx.readdirSync(dir, { withFileTypes: true }).map((entry) => {
      const full = path.join(dir, entry.name);
      let stat = null;
      try {
        stat = fsx.statSync(full);
      } catch {
        stat = null;
      }
      const isDir = stat ? stat.isDirectory() : entry.isDirectory();
      return {
        name: entry.name,
        path: full,
        dir: isDir,
        link: entry.isSymbolicLink(),
        hidden: entry.name.startsWith('.'),
        size: stat && stat.isFile() ? stat.size : 0,
        modified: stat ? stat.mtimeMs : 0,
        kind: kindOf(entry.name, isDir),
      };
    });
    return { ok: true, path: dir, home: home(), locations: locations(), entries };
  };

  const saveAs = async (event, text, binary) => {
    if (!owns(event)) return REFUSED;
    const asBytes = binary === undefined ? currentBinary : Boolean(binary);
    const result = await dialog.showSaveDialog(win, {
      title: 'Enregistrer le fichier',
      defaultPath: currentPath || (asBytes ? 'capri-fichier.bin' : 'capri-note.txt'),
      filters: FILTERS,
    });
    if (result.canceled || !result.filePath) return CANCELED;
    try {
      write(result.filePath, text, asBytes);
      adopt(result.filePath, asBytes);
      return { ok: true, path: result.filePath };
    } catch (error) {
      return { ok: false, error: reason(error) };
    }
  };

  // `target` (optional) is a folder to open: from an action line, her project. Anything that is
  // not an existing directory falls back to the home folder, as before.
  const show = (target = '') => {
    let wanted = '';
    if (typeof target === 'string' && target.trim()) {
      try {
        wanted = directory(target.trim());
      } catch {
        wanted = '';
      }
    }
    if (win && !win.isDestroyed()) {
      win.show();
      win.focus();
      if (wanted) win.webContents.send('editor:goto', wanted);
      return;
    }
    startDir = wanted;
    allowClose = false;
    dirty = false;
    win = new BrowserWindow({
      width: 1180, height: 800, minWidth: 720, minHeight: 480,
      title: title(), frame: true, show: false, autoHideMenuBar: true,
      backgroundColor: '#080a10',
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    win.once('ready-to-show', () => win?.show());
    win.on('close', (event) => {
      if (!dirty || allowClose) return;
      const answer = dialog.showMessageBoxSync(win, {
        type: 'warning',
        buttons: ['Annuler', 'Fermer sans enregistrer'],
        defaultId: 0,
        cancelId: 0,
        message: 'Fermer sans enregistrer les modifications ?',
        detail: currentPath || 'Nouveau fichier',
      });
      if (answer !== 1) event.preventDefault();
      else allowClose = true;
    });
    win.on('closed', () => {
      win = null;
      currentPath = '';
      dirty = false;
    });
    win.loadURL(protocolUrl);
  };

  // what the window shows when it opens: the folder it was asked for (else the home folder), its
  // shortcuts, and the folder's entries
  ipcMain.handle('editor:start', (event) => {
    if (!owns(event)) return REFUSED;
    try {
      let base = home();
      if (startDir) {
        try {
          base = directory(startDir);
        } catch {
          base = home();
        }
        startDir = '';
      }
      return listing(base);
    } catch (error) {
      return { ok: false, error: reason(error) };
    }
  });

  ipcMain.handle('editor:list', (event, target) => {
    if (!owns(event)) return REFUSED;
    try {
      return listing(target || home());
    } catch (error) {
      return { ok: false, error: reason(error) };
    }
  });

  // any file, whatever it is called and however big it is
  ipcMain.handle('editor:read', (event, target) => {
    if (!owns(event)) return REFUSED;
    try {
      const filePath = file(target);
      const content = readAny(filePath);
      adopt(filePath, content.binary);
      return { ok: true, path: filePath, kind: kindOf(path.basename(filePath), false), ...content };
    } catch (error) {
      return { ok: false, error: reason(error) };
    }
  });

  ipcMain.handle('editor:preview', (event, target) => {
    if (!owns(event)) return REFUSED;
    try {
      const filePath = file(target);
      const type = IMAGE_TYPES.get(path.extname(filePath).toLowerCase());
      if (!type) return { ok: false, error: 'Aucun aperçu pour ce fichier.' };
      // any image, whatever its size
      const base64 = fsx.readFileSync(filePath).toString('base64');
      return { ok: true, dataUrl: `data:${type};base64,${base64}` };
    } catch (error) {
      return { ok: false, error: reason(error) };
    }
  });

  ipcMain.handle('editor:mkdir', (event, target, name) => {
    if (!owns(event)) return REFUSED;
    try {
      const parent = directory(target);
      const clean = typeof name === 'string' ? name.trim() : '';
      if (!clean || clean === '.' || clean === '..' || /[\\/\u0000-\u001f]/.test(clean)) return { ok: false, error: 'Nom de dossier invalide.' };
      if (Buffer.byteLength(clean, 'utf8') > 255) return { ok: false, error: 'Nom de dossier trop long.' };
      const created = path.join(parent, clean);
      if (path.dirname(created) !== parent) return { ok: false, error: 'Nom de dossier invalide.' };
      fsx.mkdirSync(created);
      return { ok: true, path: created };
    } catch (error) {
      return { ok: false, error: reason(error) };
    }
  });

  ipcMain.handle('editor:open-external', async (event, target) => {
    if (!owns(event)) return REFUSED;
    if (!shell?.openPath) return { ok: false, error: 'Ouverture externe indisponible.' };
    try {
      const error = await shell.openPath(existingPath(target));
      return error ? { ok: false, error } : { ok: true };
    } catch (error) {
      return { ok: false, error: reason(error) };
    }
  });

  ipcMain.handle('editor:open', async (event) => {
    if (!owns(event)) return REFUSED;
    const result = await dialog.showOpenDialog(win, { title: 'Ouvrir un fichier', properties: ['openFile'], filters: FILTERS });
    if (result.canceled || !result.filePaths[0]) return CANCELED;
    try {
      const filePath = result.filePaths[0];
      const content = readAny(filePath);
      adopt(filePath, content.binary);
      return { ok: true, path: filePath, kind: kindOf(path.basename(filePath), false), ...content };
    } catch (error) {
      return { ok: false, error: reason(error) };
    }
  });

  ipcMain.handle('editor:save', (event, text, binary) => {
    if (!owns(event)) return REFUSED;
    if (!currentPath) return saveAs(event, text, binary); // never saved: where should it go?
    try {
      write(currentPath, text, binary === undefined ? currentBinary : Boolean(binary));
      dirty = false;
      return { ok: true, path: currentPath };
    } catch (error) {
      return { ok: false, error: reason(error) };
    }
  });

  ipcMain.handle('editor:save-as', (event, text, binary) => saveAs(event, text, binary));

  // Minimal PDF editing: the renderer sends the page rotations it shows and the
  // pages it removed; the copy is written beside the original, which stays as is.
  ipcMain.handle('editor:save-pdf', async (event, target, edits) => {
    if (!owns(event)) return REFUSED;
    try {
      const filePath = file(target);
      if (path.extname(filePath).toLowerCase() !== '.pdf') return { ok: false, error: 'Ce fichier n’est pas un PDF.' };
      if (fsx.statSync(filePath).size > MAX_PDF_BYTES) return { ok: false, error: 'PDF trop volumineux (200 Mo maximum).' };
      const output = await applyPdfEdits(fsx.readFileSync(filePath), {
        rotations: edits?.rotations,
        deleted: edits?.deleted,
      });
      const name = `${path.basename(filePath, path.extname(filePath))}-modifie.pdf`;
      const result = await dialog.showSaveDialog(win, {
        title: 'Enregistrer une copie du PDF',
        defaultPath: path.join(path.dirname(filePath), name),
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      if (result.canceled || !result.filePath) return CANCELED;
      const written = result.filePath.toLowerCase().endsWith('.pdf') ? result.filePath : `${result.filePath}.pdf`;
      fsx.writeFileSync(written, output);
      return { ok: true, path: written, bytes: output.length };
    } catch (error) {
      return { ok: false, error: reason(error) };
    }
  });

  // An image edited in the window (rotation, flip) is saved as a PNG copy beside it:
  // the original file is left untouched, and a JPEG renamed .png would be a lie.
  ipcMain.handle('editor:save-image', async (event, dataUrl, suggestedName) => {
    if (!owns(event)) return REFUSED;
    const match = typeof dataUrl === 'string' && /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) return { ok: false, error: 'Image PNG invalide.' };
    const buffer = Buffer.from(match[1], 'base64');
    if (!buffer.length || buffer.length > 30 * 1024 * 1024) return { ok: false, error: 'Image trop volumineuse (30 Mo maximum).' };
    const clean = typeof suggestedName === 'string'
      ? path.basename(suggestedName).replace(/[\\/\u0000-\u001f]/g, '').trim().slice(0, 120)
      : '';
    const name = (clean || 'capri-image-modifiee.png').replace(/\.(png)?$/i, '') + '.png';
    let where = home();
    try { where = app?.getPath?.('pictures') || home(); } catch {}
    if (currentPath) where = path.dirname(currentPath);
    const result = await dialog.showSaveDialog(win, {
      title: 'Enregistrer une copie PNG',
      defaultPath: path.join(where, name),
      filters: [{ name: 'Image PNG', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePath) return CANCELED;
    try {
      const target = result.filePath.toLowerCase().endsWith('.png') ? result.filePath : `${result.filePath}.png`;
      fsx.writeFileSync(target, buffer);
      return { ok: true, path: target };
    } catch (error) {
      return { ok: false, error: reason(error) };
    }
  });

  ipcMain.handle('editor:dirty', (event, value) => {
    if (!owns(event)) return REFUSED;
    dirty = Boolean(value);
    return { ok: true };
  });

  return { show, close: () => win?.close(), isOpen: () => Boolean(win && !win.isDestroyed()) };
}

module.exports = { createEditorWindow };
