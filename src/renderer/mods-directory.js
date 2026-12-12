// The page behind src/main/mods-window.js: the curated list, one card per mod, with the same preview
// the Mods tab draws, your own stars, and one button. The page installs nothing and downloads
// nothing: Main validates and imports, then sends the list again.

import { accessoryLayout } from './js/accessory-layout.js';

const api = window.capriModsDirectory;

const COPY = {
  fr: {
    title: 'Annuaire des mods',
    intro: 'Des modes choisis, chacun avec son aperçu. Un mode reste des données : aucune ligne de code. Une note est la vôtre et reste sur cet ordinateur.',
    loading: 'Chargement…',
    empty: 'L’annuaire est vide.',
    catalogFailed: 'L’annuaire n’a pas pu être lu : ',
    catalogError: 'L’annuaire a un problème : ',
    install: 'Installer',
    download: 'Télécharger',
    installed: 'Installé',
    close: 'Fermer',
    rate: 'Noter {name}',
    stars: '{stars} sur 5',
    failed: 'Échec : ',
    palette: 'Palette',
    appearance: 'Apparence',
    music: 'Musique',
    tracks: '{count} morceaux',
    remote: 'Téléchargement HTTPS',
  },
  en: {
    title: 'Mods directory',
    intro: 'Chosen modes, each with its preview. A mode is data only: no lines of code. A rating is yours and stays on this computer.',
    loading: 'Loading…',
    empty: 'The directory is empty.',
    catalogFailed: 'The directory could not be read: ',
    catalogError: 'The directory has a problem: ',
    install: 'Install',
    download: 'Download',
    installed: 'Installed',
    close: 'Close',
    rate: 'Rate {name}',
    stars: '{stars} out of 5',
    failed: 'Failed: ',
    palette: 'Palette',
    appearance: 'Appearance',
    music: 'Music',
    tracks: '{count} tracks',
    remote: 'HTTPS download',
  },
  ru: {
    title: 'Каталог модов',
    intro: 'Выбранные режимы, каждый с предпросмотром. Режим — только данные, без кода. Оценка ваша и остаётся на этом компьютере.',
    loading: 'Загрузка…',
    empty: 'Каталог пуст.',
    catalogFailed: 'Не удалось прочитать каталог: ',
    catalogError: 'Проблема с каталогом: ',
    install: 'Установить',
    download: 'Скачать',
    installed: 'Установлено',
    close: 'Закрыть',
    rate: 'Оценить {name}',
    stars: '{stars} из 5',
    failed: 'Ошибка: ',
    palette: 'Палитра',
    appearance: 'Внешность',
    music: 'Музыка',
    tracks: '{count} треков',
    remote: 'Загрузка по HTTPS',
  },
};

const KIND_NAMES = {
  palette: { fr: 'Palette', en: 'Palette', ru: 'Палитра' },
  appearance: { fr: 'Apparence', en: 'Appearance', ru: 'Внешность' },
  music: { fr: 'Musique', en: 'Music', ru: 'Музыка' },
};

const PREVIEW = { width: 240, height: 420, pad: 56, canvasWidth: 352, canvasHeight: 532, ratio: 0.22 };

const headingEl = document.getElementById('heading');
const introEl = document.getElementById('intro');
const statusEl = document.getElementById('status');
const modsEl = document.getElementById('mods');
const closeEl = document.getElementById('close');

let state = null;

const copy = () => COPY[state?.lang] || COPY.fr;
const format = (text, values) => String(text || '').replace(/\{(\w+)\}/g, (whole, key) => (key in values ? String(values[key]) : whole));

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function say(message, isError = false) {
  statusEl.textContent = message || '';
  statusEl.classList.toggle('is-error', isError);
}

function previewStage(preview) {
  if (!preview || preview.kind === 'music') return null;
  const ratio = PREVIEW.ratio;
  const stage = el('div', 'stage');
  stage.style.width = `${Math.round(PREVIEW.canvasWidth * ratio)}px`;
  stage.style.height = `${Math.round(PREVIEW.canvasHeight * ratio)}px`;
  const base = el('img');
  base.src = '../assets/capri/capri-full.png';
  base.alt = '';
  base.draggable = false;
  base.style.width = `${PREVIEW.width * ratio}px`;
  base.style.height = `${PREVIEW.height * ratio}px`;
  base.style.left = `${PREVIEW.pad * ratio}px`;
  base.style.top = `${PREVIEW.pad * ratio}px`;
  stage.append(base);
  if (preview.kind === 'palette') {
    const tint = el('i', 'tint');
    tint.style.width = `${PREVIEW.width * ratio}px`;
    tint.style.height = `${PREVIEW.height * ratio}px`;
    tint.style.left = `${PREVIEW.pad * ratio}px`;
    tint.style.top = `${PREVIEW.pad * ratio}px`;
    tint.style.background = `linear-gradient(155deg, ${preview.colors?.primary || '#ff2152'}, ${preview.colors?.secondary || '#7b3dff'})`;
    stage.append(tint);
  } else if (preview.kind === 'accessory' && typeof preview.image === 'string' && preview.image) {
    const item = el('img');
    item.src = preview.image;
    item.alt = '';
    item.draggable = false;
    const layout = accessoryLayout(preview.layout && typeof preview.layout === 'object' ? preview.layout : {}, ratio);
    item.style.width = `${layout.width}px`;
    item.style.height = `${layout.height}px`;
    item.style.left = `${layout.left}px`;
    item.style.top = `${layout.top}px`;
    stage.append(item);
  }
  return stage;
}

function starsRow(entry) {
  const row = el('div', 'stars');
  row.setAttribute('role', 'group');
  row.setAttribute('aria-label', format(copy().stars, { stars: entry.rating || 0 }));
  for (let value = 1; value <= 5; value += 1) {
    const star = el('button', `star${value <= (entry.rating || 0) ? ' is-on' : ''}`, value <= (entry.rating || 0) ? '★' : '☆');
    star.type = 'button';
    star.title = format(copy().rate, { name: entry.name });
    star.setAttribute('aria-label', `${format(copy().rate, { name: entry.name })}: ${value}`);
    star.setAttribute('aria-pressed', String(value === entry.rating));
    star.addEventListener('click', async () => {
      // A second click on the same star clears the rating.
      const next = value === entry.rating ? 0 : value;
      try {
        const result = await api.rate(entry.id, next);
        if (!result?.ok) throw new Error(result?.error || 'rating failed');
        entry.rating = result.rating || 0;
        render(state);
      } catch (error) {
        say(`${copy().failed}${error?.message || error}`, true);
      }
    });
    row.append(star);
  }
  return row;
}

function card(entry) {
  const k = copy();
  const box = el('article', 'card');
  const stage = previewStage(entry.preview);
  if (stage) box.append(stage);

  box.append(el('h2', 'name', entry.name));
  const kindName = KIND_NAMES[entry.kind]?.[state.lang] || entry.kind;
  const metaParts = [kindName];
  if (entry.version) metaParts.push(entry.version);
  if (entry.author) metaParts.push(entry.author);
  if (entry.source === 'remote') metaParts.push(k.remote);
  box.append(el('p', 'meta', metaParts.join(' · ')));
  if (entry.description) box.append(el('p', 'desc', entry.description));
  if (entry.kind === 'music' && entry.preview?.trackCount) {
    box.append(el('p', 'meta', format(k.tracks, { count: entry.preview.trackCount })));
  }

  box.append(starsRow(entry));

  const actions = el('div', 'actions-row');
  const label = entry.installed ? k.installed : (entry.source === 'remote' ? k.download : k.install);
  const main = el('button', 'primary', label);
  main.type = 'button';
  main.disabled = entry.installed === true;
  main.addEventListener('click', async () => {
    main.disabled = true;
    say(k.loading);
    try {
      const result = await api.install(entry.id);
      if (!result?.ok) throw new Error(result?.error || 'install failed');
      state = result;
      render(state);
      say('');
    } catch (error) {
      main.disabled = false;
      say(`${k.failed}${error?.message || error}`, true);
    }
  });
  actions.append(main);
  box.append(actions);
  return box;
}

function render(snapshot) {
  state = snapshot;
  const k = copy();
  document.documentElement.lang = snapshot.lang || 'fr';
  headingEl.textContent = k.title;
  introEl.textContent = k.intro;
  closeEl.textContent = k.close;
  modsEl.replaceChildren();
  if (snapshot.error) say(`${k.catalogError}${snapshot.error}`, true);
  const entries = Array.isArray(snapshot.entries) ? snapshot.entries : [];
  if (!entries.length) {
    if (!snapshot.error) say(k.empty);
    return;
  }
  if (!snapshot.error) say('');
  for (const entry of entries) modsEl.append(card(entry));
}

closeEl.addEventListener('click', () => { api.close?.(); });

async function start() {
  say(copy().loading);
  try {
    const snapshot = await api.get();
    if (!snapshot?.ok) throw new Error(snapshot?.error || 'loading failed');
    render(snapshot);
  } catch (error) {
    say(`${copy().catalogFailed}${error?.message || error}`, true);
  }
}

start();
