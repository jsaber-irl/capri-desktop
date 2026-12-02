'use strict';

// Read-only view of action-journal.json. Every value is drawn with textContent:
// the journal holds short labels, never page text or typed content.

const api = window.capriActionJournal;
const $ = (id) => document.getElementById(id);
const el = {
  entries: $('entries'),
  empty: $('empty'),
  status: $('status'),
  search: $('search'),
  refresh: $('refresh'),
  export: $('export'),
};

const OUTCOMES = {
  executed: 'Exécutée',
  refused: 'Refusée',
  failed: 'Échouée',
  cancelled: 'Annulée',
};
const KINDS = {
  click: 'Clic',
  type: 'Frappe',
  window: 'Fenêtre',
  system: 'Système',
  app: 'Application',
  file: 'Fichier',
  undo: 'Annulation',
  unknown: 'Autre',
};
const dateFormat = new Intl.DateTimeFormat('fr-FR', {
  day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

const state = { entries: [], filter: 'all', query: '' };

function setStatus(text, error = false) {
  el.status.textContent = text;
  el.status.dataset.error = error ? 'true' : 'false';
}

function visible() {
  const query = state.query.trim().toLocaleLowerCase('fr');
  return state.entries.filter((entry) => {
    if (state.filter !== 'all' && entry.outcome !== state.filter) return false;
    if (!query) return true;
    return [entry.target, entry.origin, entry.reason, entry.kind, entry.outcome]
      .some((value) => String(value || '').toLocaleLowerCase('fr').includes(query));
  });
}

function paint() {
  const rows = visible();
  el.entries.replaceChildren();
  for (const entry of rows) {
    const item = document.createElement('li');
    item.className = 'entry';
    const time = document.createElement('time');
    time.dateTime = Number.isFinite(entry.at) ? new Date(entry.at).toISOString() : '';
    time.textContent = Number.isFinite(entry.at) && entry.at > 0 ? dateFormat.format(new Date(entry.at)) : '—';

    const badge = document.createElement('span');
    badge.className = `badge ${entry.outcome}`;
    badge.textContent = OUTCOMES[entry.outcome] || entry.outcome;

    const kind = document.createElement('span');
    kind.className = 'kind';
    kind.textContent = KINDS[entry.kind] || entry.kind;

    const target = document.createElement('span');
    target.className = 'target';
    target.textContent = entry.target || '—';
    const detail = [entry.origin, entry.reason].filter(Boolean).join(' · ');
    if (detail) {
      const small = document.createElement('small');
      small.textContent = detail;
      target.append(small);
    }
    item.append(time, badge, kind, target);
    el.entries.append(item);
  }
  const total = state.entries.length;
  el.empty.hidden = rows.length > 0 || total === 0;
  setStatus(total === 0
    ? 'Journal vide · aucune action enregistrée'
    : `${rows.length} / ${total} entrée${total > 1 ? 's' : ''} · journal local, 500 entrées maximum`);
}

async function load() {
  setStatus('Lecture du journal…');
  try {
    const result = await api.read();
    if (!result.ok) {
      setStatus(result.error || 'Journal illisible', true);
      return;
    }
    state.entries = Array.isArray(result.entries) ? result.entries : [];
    paint();
  } catch (error) {
    setStatus(error?.message || 'Journal illisible', true);
  }
}

document.querySelectorAll('[data-filter]').forEach((button) => {
  button.addEventListener('click', () => {
    state.filter = button.dataset.filter;
    document.querySelectorAll('[data-filter]').forEach((other) => {
      other.setAttribute('aria-pressed', other === button ? 'true' : 'false');
    });
    paint();
  });
});

el.search.addEventListener('input', () => {
  state.query = el.search.value;
  paint();
});
el.refresh.addEventListener('click', load);

el.export.addEventListener('click', async () => {
  el.export.disabled = true;
  setStatus('Export du journal…');
  try {
    const result = await api.exportJournal();
    if (!result.ok) {
      setStatus(result.canceled ? 'Export annulé' : (result.error || 'Export impossible'), !result.canceled);
      return;
    }
    setStatus(`${result.count} entrée${result.count > 1 ? 's' : ''} exportée${result.count > 1 ? 's' : ''} · ${result.path}`);
  } catch (error) {
    setStatus(error?.message || 'Export impossible', true);
  } finally {
    el.export.disabled = false;
  }
});

load();
