'use strict';

// The tray menu is six sections now, and an item only appears where this system has an adapter.
// The Electron window cannot be opened here, so this builds the same template the tray builds and
// checks the shape, the labels and the platform gating for the three systems she ships on.
//   node --test tests/tray-menu.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { TRAY, LANGS } = require('../src/main/labels.js');
const { SECTION_ORDER, SECTION_LABELS, trayTemplate, platformNote } = require('../src/main/tray-sections.js');
const { PLATFORM_FEATURES, platformAvailable, platformCheckbox, checkboxState } = require('../src/main/menu-state.js');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'src', 'main', 'main.js'), 'utf8');

function sections(t) {
  return {
    ai: [{ label: 'chat model' }, { type: 'separator' }, { label: 'hook' }],
    system: [{ label: 'actions' }, { label: 'data' }],
    interaction: [{ label: 'talk' }, { label: 'ring' }],
    appearance: [{ label: 'hologram' }],
    personality: [{ label: 'character' }],
    tools: [{ label: 'drawing' }, { label: 'files' }],
  };
}

test('the tray reads as the six sections of the release note, in her three languages', () => {
  assert.deepEqual(SECTION_ORDER, ['ai', 'system', 'interaction', 'appearance', 'personality', 'tools']);
  const expected = {
    fr: ['Capri AI', 'Système', 'Interaction', 'Apparence', 'Personnalité', 'Outils'],
    en: ['Capri AI', 'System', 'Interaction', 'Appearance', 'Personality', 'Tools'],
    ru: ['Capri AI', 'Система', 'Взаимодействие', 'Внешний вид', 'Личность', 'Инструменты'],
  };
  for (const lang of LANGS) {
    const template = trayTemplate({ t: TRAY[lang], header: [{ label: 'about' }], sections: sections(), footer: [{ label: 'quit' }] });
    const labels = template.filter((item) => item.submenu).map((item) => item.label);
    assert.deepEqual(labels, expected[lang], `${lang}: the section tree`);
    for (const key of SECTION_ORDER) assert.ok(TRAY[lang][SECTION_LABELS[key]], `${lang}: ${SECTION_LABELS[key]}`);
  }
});

test('one separator between blocks, the footer last, and an empty section is not shown empty', () => {
  const template = trayTemplate({
    t: TRAY.en,
    header: [{ label: 'about' }, { label: 'listening' }],
    sections: { ai: [{ label: 'a' }], system: [], tools: [{ label: 't' }] },
    footer: [{ label: 'quit' }],
  });
  assert.deepEqual(template.map((item) => item.label || item.type), [
    'about', 'listening', 'separator', 'Capri AI', 'separator', 'Tools', 'separator', 'quit',
  ]);
  assert.equal(template.filter((item) => item.submenu).length, 2, 'the empty section is left out');
});

test('every item of a section is reachable exactly once, in order', () => {
  const template = trayTemplate({ t: TRAY.fr, sections: sections() });
  const placed = template.filter((item) => item.submenu).flatMap((section) => section.submenu.map((item) => item.label || item.type));
  assert.deepEqual(placed, ['chat model', 'separator', 'hook', 'actions', 'data', 'talk', 'ring', 'hologram', 'character', 'drawing', 'files']);
});

test('an item only appears where its adapter exists, and says why when it does not', () => {
  // The table itself: only known platforms, and a feature nobody declared is unavailable.
  for (const [feature, platforms] of Object.entries(PLATFORM_FEATURES)) {
    assert.ok(Array.isArray(platforms) && platforms.length, `${feature}: a platform list`);
    for (const platform of platforms) assert.ok(['win32', 'darwin', 'linux'].includes(platform), `${feature}: known platform ${platform}`);
  }
  assert.equal(platformAvailable('darwin', 'windowHands'), false);
  assert.equal(platformAvailable('win32', 'windowHands'), true);
  assert.equal(platformAvailable('linux', 'windowList'), false);
  assert.equal(platformAvailable('darwin', 'windowList'), true);
  assert.equal(platformAvailable('linux', 'not-declared'), false, 'an undeclared feature is never shown');
  assert.equal(platformAvailable('win32', ''), false);

  // A Windows-only switch is disabled and unchecked elsewhere, never a checked box that does nothing.
  assert.deepEqual(platformCheckbox('linux', 'musicAwareness', true), { enabled: false, checked: false });
  assert.deepEqual(platformCheckbox('win32', 'musicAwareness', true), { enabled: true, checked: true });
  assert.deepEqual(platformCheckbox('win32', 'musicAwareness', false), { enabled: true, checked: false });
  assert.deepEqual(checkboxState(true, true), { enabled: true, checked: true }, 'the plain helper is unchanged');

  // The reason line is a disabled item, never a checkbox.
  for (const lang of LANGS) {
    const note = platformNote(TRAY[lang].windowsOnly);
    assert.equal(note.enabled, false);
    assert.equal(note.type, undefined);
    assert.ok(TRAY[lang].windowsOnly && TRAY[lang].unavailableHere, `${lang}: the two cursor lines`);
  }
});

test('the tray builds its template from those sections and keeps no second, dead menu', () => {
  assert.match(SOURCE, /trayTemplate\(\{/, 'the tray template comes from tray-sections');
  for (const key of SECTION_ORDER) assert.match(SOURCE, new RegExp(`sections: \\{[\\s\\S]*?\\b${key}: [a-zA-Z]+Items`), `${key}: its own array`);
  for (const dead of ['capricornItems', 'settingsItems', 'generalSettingsItems']) {
    assert.doesNotMatch(SOURCE, new RegExp(`const ${dead} =`), `${dead} must be gone`);
  }
  assert.equal((SOURCE.match(/Menu\.buildFromTemplate\(/g) || []).length, 1, 'one menu is built, not two');
  assert.match(SOURCE, /const can = \(feature\) => platformAvailable\(process\.platform, feature\)/, 'one availability helper');
});

test('a line Main writes outside the tray reads all three languages', () => {
  // text3 used to be defined inside buildTray, so the dialog titles of skins:import and mods:export
  // threw ReferenceError: text3 is not defined. One definition, at module level.
  assert.match(SOURCE, /^function text3\(fr, en, ru\) \{/m, 'defined at module level');
  assert.doesNotMatch(SOURCE, /const text3 = /, 'nothing shadows it inside the tray builder');
  const uses = [...SOURCE.matchAll(/\btext3\(/g)].length;
  assert.ok(uses > 20, `the menu still leaks through it (${uses} uses)`);
});

test('a switch that one menu disables is off and disabled in the other too', () => {
  const RING = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'js', 'ring-tabs.js'), 'utf8');
  // The switches both menus carry: the same config key in each, so one click changes both.
  for (const key of ['emotions', 'life', 'musicAware', 'dj', 'learn', 'pcReact', 'breaks', 'wander', 'possess', 'possessMove']) {
    assert.match(SOURCE, new RegExp(`cfg\\.${key}\\b`), `the tray reads ${key}`);
    assert.match(RING, new RegExp(`cfg\\.${key}\\b`), `her ring reads ${key}`);
  }
  // A feature this system has no adapter for: unchecked and disabled, in both menus.
  assert.match(SOURCE, /checkboxState\(cfg\.possess === true && can\('windowHands'\)/, 'the tray gates moving windows');
  assert.match(RING, /disabled: cfg\.possess !== true \|\| !win/, 'her ring gates it the same way');
  assert.match(SOURCE, /checkboxState\(cfg\.jealous !== false && can\('tabClosing'\)/, 'the tray gates page closing');
  assert.match(RING, /disabled: cfg\.jealous === false \|\| !win/, 'her ring gates it the same way');
  assert.match(SOURCE, /platformCheckbox\(process\.platform, 'musicAwareness'/, 'the tray gates music awareness');
  assert.match(RING, /toggle\(k\.musicAware[^;]*disabled: !win/, 'her ring gates it the same way');
  // A dependent switch is off as soon as its parent is, wherever it is shown.
  assert.match(SOURCE, /checkboxState\(can\('musicAwareness'\) && cfg\.musicAware !== false/, 'DJ follows music awareness');
  assert.match(RING, /disabled: !win \|\| cfg\.musicAware === false/, 'DJ follows it in her ring too');
});

test('nothing reachable before is lost in the restructure', () => {
  // Each feature that used to be a menu entry is still built somewhere in the tray section.
  const wanted = ['t.talk', 't.ring', 't.reminders', 't.incomingCall', 't.teleport', 't.handstand', 't.sitOnWindow',
    't.satellite', 't.demo', 't.translator', 't.musicPlayer', 't.terminal', 't.custom', 't.character', 't.emotionalLog',
    't.senses', 't.hands', 't.sound', 't.voice', 't.chatModel', 't.watch', 't.help', 't.farewell', 't.quit', 't.hologram',
    't.updates', 't.mods', 't.wander', 't.possess', 't.possessMove', 't.startup', 't.lang', 't.display', 't.rest', 't.motion',
    't.screen', 't.discord', 't.cursor', 't.hub', 't.prepare', 't.report'];
  // and the two entries whose title is written in the template itself rather than in labels.js
  assert.match(SOURCE, /Ouvrir automatiquement le mini lecteur de musique/, 'the automatic mini-player switch');
  assert.match(SOURCE, /Cliquer au travers \(Ctrl\+Alt\+T\)/, 'click-through');
  for (const entry of wanted) {
    assert.match(SOURCE, new RegExp(`\\b${entry.replace('.', '\\.')}\\b`), `${entry} is still in the menu`);
  }
  assert.match(SOURCE, /localGames/, 'the local games');
  assert.match(SOURCE, /toolItems/, 'the drawing board and files');
  assert.match(SOURCE, /actionMenuItems\(\{/, "Capri's actions");
});
