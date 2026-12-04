'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const EXPORTABLE = new Set(['structured-memory', 'conversations', 'bond', 'reminders', 'preferences']);
const IMPORTABLE = new Set(['structured-memory']);
const MAX_IMPORT_FILES = 250;
const MAX_MARKDOWN_BYTES = 256 * 1024;
const MAX_MARKDOWN_DEPTH = 20;
const MEMORY_CATEGORIES = Object.freeze(['fact', 'preference', 'goal', 'note']);
// Screen memory is its own store: a screenshot you asked to keep, counted and expired like a
// memory, never written by the periodic vision flow.
const SCREEN_ID = 'screen-memory';
const { SCREEN_CATEGORY, SCREEN_DIR } = require('./screen-memory');
// A retention policy may target one structured category or the screen captures; the global policy
// applies to both stores.
const RETENTION_SCOPES = Object.freeze([...MEMORY_CATEGORIES, SCREEN_CATEGORY]);
const RETENTION_CHOICES = new Set([0, 30, 90, 365, 730, 3650]);
const DAY_MS = 86400000;
// Deletion receipts: a short, bounded history of what was removed, where and
// when. They record counts and relative file names, never a stored value.
const MAX_RECEIPTS = 20;
const MAX_RECEIPT_FILES = 200;
const RECEIPT_TEXT = 120;
const RECEIPT_OPERATIONS = Object.freeze(['purge-all', 'clear-category', 'delete-entry', 'apply-retention']);

function safeName(value) {
  return String(value || 'note').replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/[. ]+$/g, '').slice(0, 100) || 'note';
}
function digest(value) { return crypto.createHash('sha256').update(String(value ?? '')).digest('hex').slice(0, 16); }

function cleanReceiptText(value, max = RECEIPT_TEXT) {
  // Control characters would break a one-line summary; the receipt is also read
  // back from disk, so nothing here is trusted verbatim.
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

// One deletion record: when, which operation, the category or relative path it
// touched, how many entries per category, and relative file names only. A
// hand-edited or older file cannot invent an operation, a date or a location.
function normalizeReceipt(entry) {
  if (!RECEIPT_OPERATIONS.includes(entry?.operation)) return null;
  const at = Date.parse(entry?.at);
  if (!Number.isFinite(at)) return null;
  const counts = {};
  const source = entry?.counts && typeof entry.counts === 'object' && !Array.isArray(entry.counts) ? entry.counts : {};
  for (const [key, value] of Object.entries(source)) {
    if (!/^[a-z-]{1,30}$/.test(key)) continue;
    const count = Number(value);
    if (Number.isFinite(count) && count > 0) counts[key] = Math.trunc(count);
  }
  return {
    id: cleanReceiptText(entry?.id, 60) || `r-${at}`,
    at: new Date(at).toISOString(),
    operation: entry.operation,
    scope: cleanReceiptText(entry?.scope, RECEIPT_TEXT),
    counts,
    files: (Array.isArray(entry?.files) ? entry.files : [])
      .map((file) => cleanReceiptText(file, RECEIPT_TEXT))
      .filter((file) => file && !path.isAbsolute(file) && !/(^|[\\/])\.\.([\\/]|$)/.test(file))
      .slice(0, MAX_RECEIPT_FILES),
    verified: entry?.verified === true,
  };
}

function createPrivacyTools({ userData, structuredMemory, config, readMemory, writeMemory = () => {}, readBond, saveBond = () => {}, clearConversations, clearBond, onConversationsChanged = () => {}, onBondChanged = () => {}, fsx = fs, screenMemory = null, captureScreen = null }) {
  const policyDays = (value) => (RETENTION_CHOICES.has(Number(value)) ? Number(value) : 0);
  const overrides = (cfg) => (cfg.memoryRetentionByCategory && typeof cfg.memoryRetentionByCategory === 'object' && !Array.isArray(cfg.memoryRetentionByCategory)
    ? cfg.memoryRetentionByCategory : {});
  const categoryRetention = (category, cfg = config.load()) => {
    const map = overrides(cfg);
    return Object.hasOwn(map, category) ? policyDays(map[category]) : policyDays(cfg.memoryRetentionDays);
  };
  const expiryAt = (entry, cfg) => {
    const days = categoryRetention(entry.category, cfg);
    const created = Date.parse(entry.createdAt);
    return days > 0 && Number.isFinite(created) ? new Date(created + days * DAY_MS).toISOString() : null;
  };
  const retentionSummary = (cfg) => {
    const map = overrides(cfg);
    const adjusted = MEMORY_CATEGORIES.filter((category) => Object.hasOwn(map, category));
    const base = retentionLabel(policyDays(cfg.memoryRetentionDays));
    return adjusted.length
      ? `Politique générale : ${base} Ajustements par catégorie : ${adjusted.map((category) => `${category} ${policyDays(map[category]) ? `${policyDays(map[category])} j` : 'manuel'}`).join(', ')}.`
      : base;
  };
  const known = {
    config: path.join(userData, 'config.json'),
    conversations: path.join(userData, 'memory.json'),
    bond: path.join(userData, 'bond.json'),
    structured: path.join(userData, 'structured-memory.json'),
    screen: path.join(userData, 'screen-memory.json'),
  };
  // ---- Deletion receipts --------------------------------------------------
  // The receipt is written after a full purge on purpose: it must outlive the
  // restart that purge triggers, so the user can still read and export it.
  const receiptFile = path.join(userData, 'purge-receipts.json');
  let receipts = null; // read once from disk, then kept in memory
  let receiptSeq = 0;
  const relativeName = (target) => {
    const value = String(target || '');
    if (!value) return '';
    const relative = path.isAbsolute(value) ? path.relative(userData, value) : value;
    const parts = relative.split(/[\\/]+/).filter((part) => part && part !== '.');
    if (!parts.length || parts.includes('..')) return '';
    return parts.join('/');
  };
  const readReceipts = () => {
    if (receipts) return receipts;
    try {
      const value = JSON.parse(fsx.readFileSync(receiptFile, 'utf8'));
      receipts = Array.isArray(value) ? value.map(normalizeReceipt).filter(Boolean) : [];
    } catch {
      receipts = [];
    }
    return receipts;
  };
  const persistReceipts = (list) => {
    try {
      fsx.mkdirSync(path.dirname(receiptFile), { recursive: true });
      const tmp = `${receiptFile}.tmp`;
      fsx.writeFileSync(tmp, JSON.stringify(list, null, 2), { mode: 0o600 });
      fsx.renameSync(tmp, receiptFile);
      return true;
    } catch {
      // A receipt is a record of a deletion that already happened: failing to
      // write it must not fail the deletion or keep anything alive.
      return false;
    }
  };
  const recordReceipt = ({ operation, scope, counts = {}, files = [], verified = false }) => {
    const at = new Date().toISOString();
    receiptSeq += 1;
    const entry = normalizeReceipt({
      id: `r-${Date.parse(at)}-${receiptSeq}`,
      at,
      operation,
      scope,
      counts,
      files: (Array.isArray(files) ? files : []).map(relativeName).filter(Boolean),
      verified,
    });
    if (!entry) return null;
    const all = readReceipts();
    all.push(entry);
    if (all.length > MAX_RECEIPTS) all.splice(0, all.length - MAX_RECEIPTS);
    persistReceipts(all);
    return entry;
  };
  const receiptList = ({ limit = MAX_RECEIPTS } = {}) => {
    const count = Math.max(1, Math.min(MAX_RECEIPTS, Number(limit) || MAX_RECEIPTS));
    return readReceipts().slice(-count).reverse();
  };
  const exportReceipts = ({ destination, id = '' } = {}) => {
    const target = String(destination || '');
    if (!target) return { ok: false, error: 'Aucun emplacement choisi.' };
    const all = readReceipts();
    const selected = id ? all.filter((entry) => entry.id === String(id)) : all;
    if (!selected.length) return { ok: false, error: 'Aucun reçu de suppression à exporter.' };
    const file = /\.json$/i.test(target) ? target : `${target}.json`;
    const body = `${JSON.stringify({ tool: 'capri', kind: 'deletion-receipt', exportedAt: new Date().toISOString(), receipts: selected }, null, 2)}\n`;
    try {
      // A new copy only: an existing receipt is never replaced silently.
      fsx.writeFileSync(file, body, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    } catch (error) {
      if (error?.code === 'EEXIST') return { ok: false, error: 'Ce fichier existe déjà. Choisissez un autre nom.' };
      return { ok: false, error: error?.message || 'Le reçu n’a pas pu être écrit.' };
    }
    return { ok: true, file, count: selected.length, bytes: Buffer.byteLength(body) };
  };
  const categoryFile = (category) => ({
    conversations: known.conversations,
    'structured-memory': known.structured,
    'screen-memory': known.screen,
    bond: known.bond,
    reminders: known.config,
    preferences: known.config,
  }[String(category)] || '');
  const countCategory = (category) => {
    try {
      if (category === 'conversations') {
        const memory = readMemory() || {};
        return (Array.isArray(memory.history) ? memory.history.length : 0) + (memory.claude ? 1 : 0);
      }
      if (category === 'structured-memory') return structuredMemory.list().length;
      if (category === 'screen-memory') return screenMemory ? screenMemory.list().length + screenMemory.orphans().length : 0;
      if (category === 'bond') {
        const notes = (readBond() || {}).notes || {};
        return Object.values(notes).reduce((sum, value) => sum + (Array.isArray(value) ? value.length : value ? 1 : 0), 0);
      }
      if (category === 'reminders') { const reminders = (config.load() || {}).reminders; return Array.isArray(reminders) ? reminders.length : 0; }
      if (category === 'preferences') return Object.keys(config.load() || {}).length;
    } catch {
      // An unreadable store counts as nothing: a receipt never guesses.
    }
    return 0;
  };
  const snapshotCounts = () => {
    const counts = {};
    const add = (key, value) => { if (Number(value) > 0) counts[key] = Math.trunc(Number(value)); };
    add('conversations', countCategory('conversations'));
    try {
      for (const entry of structuredMemory.list()) {
        const key = MEMORY_CATEGORIES.includes(entry.category) ? entry.category : 'note';
        counts[key] = (counts[key] || 0) + 1;
      }
    } catch {
      // Nothing readable to count.
    }
    add(SCREEN_CATEGORY, countCategory('screen-memory'));
    add('bond', countCategory('bond'));
    add('reminders', countCategory('reminders'));
    return counts;
  };
  const fileInfo = (file) => {
    try { const stat = fsx.statSync(file); return { path: file, exists: true, modifiedAt: stat.mtime.toISOString(), bytes: stat.size }; }
    catch { return { path: file, exists: false, modifiedAt: null, bytes: 0 }; }
  };
  // Screen memory, described the same way as any other category: provenance, dates, a size, the
  // calculated expiry, and one deletable entry per stored picture. The image itself is never part
  // of this payload; only its relative name and its size are.
  const screenRow = (cfg) => {
    if (!screenMemory) return null;
    const entries = screenMemory.list();
    const orphans = screenMemory.orphans();
    const days = categoryRetention(SCREEN_CATEGORY, cfg);
    return {
      id: SCREEN_ID,
      label: 'Mémoire d’écran',
      source: 'Captures demandées explicitement depuis cette fenêtre',
      count: entries.length + orphans.length,
      orphans: orphans.length,
      maxBytes: screenMemory.MAX_BYTES,
      retentionDays: days,
      retention: `${retentionLabel(days)} Rien n’est capturé sans une demande explicite, et la vision périodique n’écrit jamais ici.`,
      entries: [
        ...entries.map((entry) => ({
          id: entry.id,
          content: entry.label,
          component: 'Capture d’écran',
          source: entry.source,
          createdAt: entry.createdAt,
          updatedAt: entry.createdAt,
          retention: retentionLabel(days),
          retentionDays: days,
          expiresAt: expiryAt(entry, cfg),
          bytes: entry.bytes,
          file: `${SCREEN_DIR}/${entry.file}`,
        })),
        ...orphans.map((item) => ({
          id: item.id,
          content: `${item.file} — fichier sans entrée valide`,
          component: 'Capture orpheline',
          source: 'Fichier présent sans entrée valide',
          createdAt: null,
          updatedAt: null,
          retention: 'Conservée jusqu’à suppression manuelle.',
          expiresAt: null,
          bytes: item.bytes,
          file: `${SCREEN_DIR}/${item.file}`,
          orphan: true,
        })),
      ],
      storage: screenMemory.dir,
      ...fileInfo(screenMemory.file),
      // Where a reader of this row looks for totals: how much the captures weigh, and the span they
      // cover. The index file's own size stays available as `path`/`modifiedAt` above.
      bytes: entries.reduce((sum, entry) => sum + entry.bytes, 0) + orphans.reduce((sum, item) => sum + item.bytes, 0),
      oldestAt: entries.length ? entries[entries.length - 1].createdAt : null,
      newestAt: entries.length ? entries[0].createdAt : null,
    };
  };
  const inventory = () => {
    const memories = structuredMemory.list();
    const memory = readMemory() || {};
    const history = Array.isArray(memory.history) ? memory.history : [];
    const bond = readBond() || {};
    const cfg = config.load();
    const reminders = Array.isArray(cfg.reminders) ? cfg.reminders : [];
    const safeConfig = Object.fromEntries(Object.entries(cfg).map(([key,value]) => [key,/(key|token|secret|password)/i.test(key)?'[masqué]':value]));
    const bondEntries = Object.entries(bond.notes||{}).flatMap(([kind,value])=>Array.isArray(value)?value.map((content,index)=>({id:`${kind}:${index}:${digest(content)}`,category:kind,content,component:'Bond notebook'})):value?[{id:`${kind}:0:${digest(value)}`,category:kind,content:value,component:'Bond notebook'}]:[]);
    if (bond.talks || bond.level || bond.days) bondEntries.push({content:JSON.stringify({talks:bond.talks||0,days:bond.days||0,level:bond.level||0,met:bond.met||null,style:bond.style||null,hours:bond.hours||null,tune:bond.tune||null},null,2),component:'Interaction statistics and learned preferences'});
    return [
      { id: 'conversations', label: 'Conversations', source: 'User conversations and assistant session', count: history.length + (memory.claude ? 1 : 0), entries: [...history.map((entry,index)=>({id:`${index}:${digest(JSON.stringify(entry))}`,content:entry.content,role:entry.role,createdAt:entry.createdAt||null,component:'Conversation'})), ...(memory.claude?[{id:'claude-session',content:JSON.stringify(memory.claude,null,2),role:'system',createdAt:null,component:'Claude session'}]:[])], storage: known.conversations, retention: 'Kept until manually deleted or the complete purge is requested.', ...fileInfo(known.conversations) },
      { id: 'structured-memory', label: 'Structured memories', source: 'User entries or imported Markdown', count: memories.length, entries: memories.map((entry) => ({ ...entry, component:'Structured memory', storage: known.structured, retention: retentionLabel(categoryRetention(entry.category, cfg)), retentionDays: categoryRetention(entry.category, cfg), expiresAt: expiryAt(entry, cfg) })), storage: known.structured, retention: retentionSummary(cfg), retentionDays: policyDays(cfg.memoryRetentionDays), retentionByCategory: { ...overrides(cfg) }, ...fileInfo(known.structured) },
      ...(screenRow(cfg) ? [screenRow(cfg)] : []),
      { id: 'bond', label: 'What Capri learned about you', source: 'Conversation-derived summaries and interaction statistics', count: bondEntries.length, entries: bondEntries, storage: known.bond, retention: 'Kept until manually deleted or learning is disabled.', ...fileInfo(known.bond) },
      { id: 'reminders', label: 'Reminders', source: 'User-created reminders', count: reminders.length, entries: reminders.map((item) => ({ id: item.id, text: item.text, createdAt: item.madeAt || null, expiresAt: item.at ? new Date(item.at).toISOString() : null, component: 'Reminders', storage: known.config })), storage: known.config, retention: 'Kept until reminder fires or is manually deleted.', ...fileInfo(known.config) },
      { id: 'preferences', label: 'Settings and preferences', source: 'User configuration (credential values masked)', count: Object.keys(cfg).length, entries: [{content:JSON.stringify(safeConfig,null,2),component:'Configuration'}], storage: known.config, retention: 'Kept until manually changed or the complete purge is requested.', ...fileInfo(known.config) },
    ];
  };
  const previewMarkdown = (folder) => {
    const root = fsx.realpathSync(folder);
    if (!fsx.statSync(root).isDirectory()) throw new Error('Le chemin choisi n’est pas un dossier.');
    const found = [];
    const walk = (directory, relative = '', depth = 0) => {
      if (depth > MAX_MARKDOWN_DEPTH) return;
      for (const entry of fsx.readdirSync(directory, { withFileTypes: true })) {
        if (found.length >= MAX_IMPORT_FILES) break;
        const name = relative ? path.join(relative, entry.name) : entry.name;
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory() && !entry.isSymbolicLink()) walk(fullPath, name, depth + 1);
        else if (entry.isFile() && /\.md$/i.test(entry.name)) found.push({ name: name.split(path.sep).join('/'), fullPath });
      }
    };
    walk(root);
    const files = found.map(({ name, fullPath }) => {
      const stat = fsx.statSync(fullPath);
      return { name, bytes: stat.size, modifiedAt: stat.mtime.toISOString() };
    });
    return { ok: true, folder: root, files };
  };
  const exportToFolder = (folder, selected = []) => {
    const root = fsx.realpathSync(folder);
    if (!fsx.statSync(root).isDirectory()) throw new Error('Le chemin choisi n’est pas un dossier.');
    const choices = [...new Set(selected)].filter((item) => EXPORTABLE.has(item));
    if (!choices.length) return { ok: false, error: 'Sélectionne au moins une catégorie à exporter.' };
    const entries = structuredMemory.list();
    const memory = readMemory() || {};
    const history = Array.isArray(memory.history) ? memory.history : [];
    const bond = readBond() || {};
    const cfg = config.load();
    const reminders = Array.isArray(cfg.reminders) ? cfg.reminders : [];
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const stem = `Capri Export ${stamp}`;
    let outDir = path.join(root, stem);
    for (let suffix = 2; fsx.existsSync(outDir); suffix += 1) outDir = path.join(root, `${stem} (${suffix})`);
    fsx.mkdirSync(outDir, { recursive: false });
    const outputs = [];
    const write = (category, body) => {
      const file = path.join(outDir, `${safeName(category)}.md`);
      fsx.writeFileSync(file, body, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
      outputs.push(file);
    };
    if (choices.includes('structured-memory')) write('structured-memory', `---\ncapri-type: structured-memory\nexported-at: ${stamp}\n---\n\n# Capri — Mémoire structurée\n\n${entries.map((entry) => `## ${entry.category} — ${entry.id}\n\nSource: ${entry.source || 'inconnue'}\nCréée: ${entry.createdAt || 'inconnue'}\nModifiée: ${entry.updatedAt || entry.createdAt || 'inconnue'}\n\n${entry.content}`).join('\n\n') || 'Aucune entrée.'}\n`);
    if (choices.includes('conversations')) write('conversations', `---\ncapri-type: conversations\nexported-at: ${stamp}\n---\n\n# Conversations sauvegardées\n\n${history.map((turn) => `## ${turn.role || 'message'}\n\n${String(turn.content || '').replace(/\r/g, '')}`).join('\n\n') || 'Aucune conversation sauvegardée.'}\n\n## Mémoire de session Claude Code\n\n${memory.claude ? JSON.stringify(memory.claude, null, 2) : 'Aucune session sauvegardée.'}\n`);
    if (choices.includes('bond')) write('bond', `---\ncapri-type: bond-memory\nexported-at: ${stamp}\n---\n\n# Ce que Capri a appris\n\n\`\`\`json\n${JSON.stringify(bond, null, 2)}\n\`\`\`\n`);
    if (choices.includes('reminders')) write('reminders', `---\ncapri-type: reminders\nexported-at: ${stamp}\n---\n\n# Rappels\n\n${reminders.map((item) => `- ${item.text || 'Rappel'} — ${item.at ? new Date(item.at).toISOString() : 'date indisponible'}${item.recurrence ? ` (répétition ${item.recurrence.unit})` : ''}`).join('\n') || 'Aucun rappel.'}\n`);
    if (choices.includes('preferences')) {
      const safe = { ...cfg };
      for (const key of Object.keys(safe)) if (/(keys?|token|secret|password|url|cwd|dir)$/i.test(key)) delete safe[key];
      write('preferences', `---\ncapri-type: preferences\nexported-at: ${stamp}\n---\n\n# Préférences (secrets et chemins privés exclus)\n\n\`\`\`json\n${JSON.stringify(safe, null, 2)}\n\`\`\`\n`);
    }
    return { ok: true, count: outputs.length, files: outputs, destination: outDir, overwritten: false };
  };
  const importMarkdown = ({ folder, names = [], expectedFiles = [] } = {}) => {
    const preview = previewMarkdown(folder);
    const selectedNames = new Set(names.filter((name) => typeof name === 'string' && name.length <= 260));
    const expectedByName = new Map(expectedFiles.filter((item) => item && typeof item.name === 'string').map((item) => [item.name, item]));
    const changed = [];
    const files = preview.files.filter((item) => {
      if (!selectedNames.has(item.name)) return false;
      const expected = expectedByName.get(item.name);
      if (expected && (expected.bytes !== item.bytes || expected.modifiedAt !== item.modifiedAt)) { changed.push(item.name); return false; }
      return true;
    });
    let imported = 0;
    let duplicates = 0;
    let skipped = 0;
    const errors = [];
    for (const item of files) {
      try {
        if (item.bytes > MAX_MARKDOWN_BYTES) throw new Error('Fichier trop volumineux (limite 256 Ko).');
        const fullPath = path.resolve(preview.folder, item.name);
        if (!fullPath.startsWith(`${preview.folder}${path.sep}`)) throw new Error('Chemin Markdown invalide.');
        let parent = preview.folder;
        for (const part of item.name.split('/')) {
          parent = path.join(parent, part);
          if (fsx.lstatSync(parent).isSymbolicLink()) throw new Error('Les liens symboliques sont ignorés pour protéger les autres fichiers.');
        }
        const resolved = fsx.realpathSync(fullPath);
        if (!resolved.startsWith(`${preview.folder}${path.sep}`) || !fsx.statSync(resolved).isFile()) throw new Error('Le fichier a quitté le dossier choisi.');
        const text = fsx.readFileSync(resolved, 'utf8');
        const exportType = text.match(/^capri-type:\s*([a-z-]+)/m)?.[1];
        if (exportType && exportType !== 'structured-memory') { skipped += 1; continue; }
        const plain = text.replace(/^---\s*\n[\s\S]*?\n---\s*\n/m, '').trim();
        const sections = [...plain.matchAll(/^##\s+(fact|preference|goal|note)(?:\s+—\s*([^\n]+))?\s*\n([\s\S]*?)(?=^##\s+|(?![\s\S]))/gim)];
        const contentList = sections.length
          ? sections.map((section) => ({ category: section[1].toLowerCase(), content: section[3].replace(/^- (?:Créée|Modifiée|Source)\s*:.*$/gim, '').trim() }))
          : [{ category: 'note', content: plain.replace(/^#\s+[^\n]+\n?/, '').trim() }];
        for (const entry of contentList) {
          if (!entry.content || structuredMemory.list().some((old) => old.content.toLowerCase() === entry.content.toLowerCase())) { duplicates += 1; continue; }
          const result = structuredMemory.add({ ...entry, source: `markdown:${item.name}` });
          if (result.ok) imported += 1;
        }
      } catch (error) { errors.push({ file: item.name, error: error.message }); }
    }
    if (changed.length) errors.push(...changed.map((file) => ({ file, error: 'Le fichier a changé depuis sa sélection; il a été ignoré.' })));
    return { ok: errors.length === 0, imported, duplicates, skipped, errors, selected: files.length };
  };
  const clearCategoryNow = (category) => {
    if (category === 'conversations') {
      clearConversations();
      const ok = !(readMemory()?.history || []).length && !readMemory()?.claude;
      return { ok, category, verified: ok, location: known.conversations };
    }
    if (category === 'structured-memory') {
      const result = structuredMemory.clear();
      return { ok: result.ok, category, verified: result.ok && structuredMemory.list().length === 0, location: known.structured, removed: result.removed };
    }
    if (category === 'bond') {
      clearBond();
      const ok = !readBond();
      return { ok, category, verified: ok, location: known.bond };
    }
    if (category === 'reminders') {
      config.save({ reminders: [] }); config.flush();
      const ok = !config.load(true).reminders?.length;
      return { ok, category, verified: ok, location: known.config };
    }
    if (category === 'preferences') {
      config.reset();
      const current = config.load(true);
      const defaults = config.DEFAULTS || {};
      const verified = Object.keys(current).length === Object.keys(defaults).length && Object.entries(defaults).every(([key, value]) => JSON.stringify(current[key]) === JSON.stringify(value));
      return { ok: verified, category, verified, location: known.config };
    }
    if (category === 'screen-memory') {
      if (!screenMemory) return { ok: false, category, verified: false, error: 'La mémoire d’écran n’est pas disponible.' };
      const files = [
        ...screenMemory.list().map((entry) => `${SCREEN_DIR}/${entry.file}`),
        ...screenMemory.orphans().map((item) => `${SCREEN_DIR}/${item.file}`),
      ];
      const result = screenMemory.clear();
      return { ok: result.ok, category, verified: result.ok && screenMemory.list().length === 0, location: screenMemory.dir, removed: result.removed, files };
    }
    return { ok: false, category, verified: false, error: 'Catégorie inconnue.' };
  };
  // Counted before the deletion so the receipt names what really disappeared, and
  // written only for a verified deletion: a refused or unverified one leaves no
  // record claiming it happened.
  const clearCategory = (category) => {
    const before = countCategory(category);
    const result = clearCategoryNow(category);
    if (result.ok) {
      recordReceipt({
        operation: 'clear-category',
        scope: String(category),
        counts: { [String(category)]: before },
        files: result.files || [categoryFile(category)],
        verified: result.verified === true,
      });
    }
    return result;
  };
  const deleteEntryNow = (category, id) => {
    if(category==='structured-memory') { const result=structuredMemory.remove(String(id));return {...result,category,verified:result.ok&&!structuredMemory.list().some((entry)=>entry.id===String(id))}; }
    if(category==='screen-memory') { if(!screenMemory)return {ok:false,error:'La mémoire d’écran n’est pas disponible.'};const result=screenMemory.remove(String(id));const files=result.file?[`${SCREEN_DIR}/${result.file}`]:result.orphan?[`${SCREEN_DIR}/${String(id).slice(7)}`]:[];return {...result,category,verified:result.ok===true,files}; }
    if(category==='conversations') { const memory=readMemory()||{};const [indexText,expected]=String(id).split(':');const index=Number(indexText);const current=memory.history?.[index];if(!Number.isInteger(index)||index<0||!current||digest(JSON.stringify(current))!==expected)return {ok:false,error:'Cette entrée a changé. Actualisez la liste avant de la supprimer.'};const history=memory.history.filter((_,i)=>i!==index);writeMemory({history});onConversationsChanged();const verified=(readMemory()?.history||[]).length===history.length;return {ok:verified,verified,category}; }
    if(category==='reminders') { const cfg=config.load();const reminders=(cfg.reminders||[]).filter((entry)=>entry.id!==String(id));if(reminders.length===(cfg.reminders||[]).length)return {ok:false,error:'Rappel introuvable.'};config.save({reminders});config.flush();const verified=!(config.load(true).reminders||[]).some((entry)=>entry.id===String(id));return {ok:verified,verified,category}; }
    if(category==='bond') { const current=readBond()||{};const [kind,indexText,expected]=String(id).split(':');const index=Number(indexText);const list=current.notes?.[kind];if(Array.isArray(list)){if(!Number.isInteger(index)||!list[index]||digest(list[index])!==expected)return {ok:false,error:'Cette entrée a changé. Actualisez la liste avant de la supprimer.'};const notes={...current.notes,[kind]:list.filter((_,i)=>i!==index)};saveBond({...current,notes});onBondChanged();const check=readBond();const verified=!check?.notes?.[kind]?.includes(list[index]);return {ok:verified,verified,category};}if(typeof list==='string'&&index===0&&digest(list)===expected){const notes={...current.notes,[kind]:''};saveBond({...current,notes});onBondChanged();const verified=readBond()?.notes?.[kind]==='';return {ok:verified,verified,category};}return {ok:false,error:'Entrée introuvable.'}; }
    return {ok:false,error:'Suppression individuelle indisponible pour cette catégorie.'};
  };
  const deleteEntry = (category, id) => {
    const result = deleteEntryNow(category, id);
    if (result.ok) {
      recordReceipt({
        operation: 'delete-entry',
        scope: String(category),
        counts: { [String(category)]: 1 },
        files: result.files || [categoryFile(category)],
        verified: result.verified === true,
      });
    }
    return result;
  };
  // What the current policy would remove now, without touching a single entry.
  // `category` empty previews the global policy; a category previews that
  // category only, `days: ''` meaning "inherit the general policy".
  const retentionCandidates = ({ days, category = '' } = {}) => {
    const cfg = config.load();
    const scope = String(category || '');
    if (scope && !RETENTION_SCOPES.includes(scope)) return { error: 'Catégorie de mémoire inconnue.' };
    if (scope && (days === '' || days === null)) return { scope, inherit: true, cfg };
    if (!RETENTION_CHOICES.has(Number(days))) return { error: 'Durée de conservation invalide.' };
    return { scope, value: Number(days), cfg };
  };
  const candidateDays = (entry, candidate) => {
    const current = categoryRetention(entry.category, candidate.cfg);
    if (candidate.inherit) return candidate.scope === entry.category ? policyDays(candidate.cfg.memoryRetentionDays) : current;
    if (!candidate.scope) return Object.hasOwn(overrides(candidate.cfg), entry.category) ? current : candidate.value;
    return entry.category === candidate.scope ? candidate.value : current;
  };
  const previewRetention = (request = {}) => {
    const candidate = retentionCandidates(request);
    if (candidate.error) return { ok: false, error: candidate.error };
    const byCategory = {};
    const now = Date.now();
    let total = 0;
    for (const entry of structuredMemory.list()) {
      const days = candidateDays(entry, candidate);
      const created = Date.parse(entry.createdAt);
      if (days > 0 && Number.isFinite(created) && created + days * DAY_MS < now) {
        total += 1;
        byCategory[entry.category] = (byCategory[entry.category] || 0) + 1;
      }
    }
    // Screen captures follow the same policy, under their own category, and a preview never
    // deletes one either.
    if (screenMemory) {
      const days = candidateDays({ category: SCREEN_CATEGORY }, candidate);
      if (days > 0) {
        for (const entry of screenMemory.list()) {
          const created = Date.parse(entry.createdAt);
          if (Number.isFinite(created) && created + days * DAY_MS < now) {
            total += 1;
            byCategory[SCREEN_CATEGORY] = (byCategory[SCREEN_CATEGORY] || 0) + 1;
          }
        }
      }
    }
    return { ok: true, total, byCategory, scope: candidate.scope, inherit: Boolean(candidate.inherit), days: candidate.inherit ? '' : candidate.value };
  };
  const applyRetention = () => {
    const cfg = config.load();
    const byCategory = {};
    let expired = 0;
    for (const entry of structuredMemory.list()) {
      const days = categoryRetention(entry.category, cfg);
      const created = Date.parse(entry.createdAt);
      if (days > 0 && Number.isFinite(created) && created + days * DAY_MS < Date.now()) {
        const result = structuredMemory.remove(entry.id);
        if (result.ok) { expired += 1; byCategory[entry.category] = (byCategory[entry.category] || 0) + 1; }
      }
    }
    // Screen captures expire the same way, from their own category or the general policy.
    const screenDays = categoryRetention(SCREEN_CATEGORY, cfg);
    let screenExpired = 0;
    if (screenMemory && screenDays > 0) {
      screenExpired = screenMemory.prune(screenDays);
      if (screenExpired > 0) byCategory[SCREEN_CATEGORY] = (byCategory[SCREEN_CATEGORY] || 0) + screenExpired;
    }
    const remaining = structuredMemory.list();
    const verified = !remaining.some((entry) => {
      const days = categoryRetention(entry.category, cfg);
      const created = Date.parse(entry.createdAt);
      return days > 0 && Number.isFinite(created) && created + days * DAY_MS < Date.now();
    }) && (!screenMemory || screenDays <= 0 || screenMemory.expired(screenDays).length === 0);
    // A policy that expires nothing is not a deletion and leaves no receipt.
    if (expired + screenExpired > 0) {
      recordReceipt({
        operation: 'apply-retention',
        scope: screenExpired > 0 ? 'memory' : 'structured-memory',
        counts: byCategory,
        files: [...(expired > 0 ? [known.structured] : []), ...(screenExpired > 0 ? [known.screen] : [])],
        verified,
      });
    }
    return { ok: true, expired, screenExpired, byCategory, policyDays: policyDays(cfg.memoryRetentionDays), byCategoryDays: { ...overrides(cfg) }, verified };
  };
  const setRetention = (days, category = '') => {
    const scope = String(category || '');
    if (scope && !RETENTION_SCOPES.includes(scope)) return { ok: false, error: 'Catégorie de mémoire inconnue.' };
    const cfg = config.load();
    const map = { ...overrides(cfg) };
    if (scope && (days === '' || days === null)) {
      delete map[scope];
      config.save({ memoryRetentionByCategory: map });
      config.flush();
      return applyRetention();
    }
    const value = Number(days);
    if (!RETENTION_CHOICES.has(value)) return { ok: false, error: 'Durée de conservation invalide.' };
    if (scope) map[scope] = value;
    config.save(scope ? { memoryRetentionByCategory: map } : { memoryRetentionDays: value });
    config.flush();
    return applyRetention();
  };
  const purgeAll = () => {
    const errors = [];
    // Counted before anything is removed: after the purge there is nothing left
    // to describe.
    const counts = snapshotCounts();
    try { clearConversations(); } catch (error) { errors.push({ path: known.conversations, error: error.message }); }
    try { clearBond(); } catch (error) { errors.push({ path: known.bond, error: error.message }); }
    try { structuredMemory.clear(); } catch (error) { errors.push({ path: known.structured, error: error.message }); }
    config.reset?.({ persist: false });
    const removed = [];
    for (const entry of fsx.readdirSync(userData, { withFileTypes: true })) {
      const target = path.join(userData, entry.name);
      try { fsx.rmSync(target, { recursive: true, force: false }); removed.push(entry.name); }
      catch (error) { errors.push({ path: target, error: error.message }); }
    }
    let remaining;
    try { remaining = fsx.readdirSync(userData); } catch (error) { remaining = ['<lecture impossible>'];errors.push({path:userData,error:error.message}); }
    const verified = remaining.length === 0 && errors.length === 0;
    // Written after the check, so `remaining` is the truth about the user data and
    // the receipt outlives the restart the purge triggers.
    const receipt = recordReceipt({
      operation: 'purge-all',
      scope: '.',
      counts,
      files: removed.filter((name) => name !== path.basename(receiptFile)),
      verified,
    });
    return { ok: verified, verified, location: userData, removed, remaining, errors,
      receipt: receipt ? { id: receipt.id, at: receipt.at, file: path.basename(receiptFile) } : null,
      limitations: ['Les sauvegardes du système d’exploitation, les volumes synchronisés externes et les données placées hors du dossier userData ne sont pas inspectés.',
        `Le reçu de purge ne contient ni texte ni secret, seulement des comptes et des noms de fichiers ; il est conservé dans ${path.basename(receiptFile)} pour être exporté après le redémarrage.`] };
  };
  // The one path that puts a picture into screen memory: an explicit request from the data window.
  // It asks the capture service for a single frame and the store keeps it whole or refuses it; no
  // timer, no startup, no other action ever reaches this function.
  const captureScreenShot = async ({ label } = {}) => {
    if (!screenMemory) return { ok: false, error: 'La mémoire d’écran n’est pas disponible.' };
    if (typeof captureScreen !== 'function') return { ok: false, error: 'La capture d’écran n’est pas disponible sur cette installation.' };
    let image = null;
    try {
      image = await captureScreen();
    } catch (error) {
      return { ok: false, error: error?.message || 'La capture d’écran a échoué : rien n’a été enregistré.', code: String(error?.code || 'capture-failed') };
    }
    if (!image) return { ok: false, error: 'Aucune image n’a été obtenue : rien n’a été enregistré.', code: 'no-picture' };
    return screenMemory.capture({ base64: image, label: cleanReceiptText(label, 120) });
  };
  // Where a capture goes and how long it is kept, for the confirmation shown before one is taken.
  const screenInfo = () => (screenMemory
    ? { ...screenMemory.status(), retentionDays: categoryRetention(SCREEN_CATEGORY, config.load()) }
    : null);
  return { inventory, previewMarkdown, exportToFolder, importMarkdown, clearCategory, deleteEntry, previewRetention, applyRetention, setRetention, purgeAll,
    captureScreen: captureScreenShot, screenInfo,
    receipts: receiptList, exportReceipt: exportReceipts, MEMORY_CATEGORIES: [...MEMORY_CATEGORIES] };
}

function retentionLabel(days) { return Number(days) > 0 ? `Suppression automatique après ${days} jour(s) pour les entrées datées; données sans date conservées jusqu’à suppression manuelle.` : 'Conservées jusqu’à suppression manuelle.'; }

module.exports = { EXPORTABLE: [...EXPORTABLE], IMPORTABLE: [...IMPORTABLE], createPrivacyTools, safeName };
