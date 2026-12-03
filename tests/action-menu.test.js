'use strict';

// The tray's "Capri's actions" submenu, built from live guard state: labels, tested radios and the
// remaining-time line, without an Electron app.
//   node --test tests/action-menu.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const { actionMenuItems, DURATION_CHOICES, DEFAULT_MAX_MINUTES } = require('../src/main/action-menu');

const text3 = (fr) => fr;
const find = (items, label) => items.find((item) => item.label === label);
const durationSubmenu = (cfg, status, actions = {}) => {
  const [actionsMenu] = actionMenuItems({ cfg, status, text3, actions });
  return actionsMenu.submenu.find((item) => item.label === 'Durée maximale d’une session').submenu;
};

test('the actions submenu lists the profiles, the duration and the stop in one place', () => {
  const calls = [];
  const [menu] = actionMenuItems({
    cfg: { actionProfile: 'normal', actionMaxMinutes: 30 },
    status: { stopped: true, exclusions: 2, session: { minutes: 30, remainingMs: 12 * 60 * 1000 } },
    text3,
    actions: {
      setProfile: (profile) => calls.push(['profile', profile]),
      toggleStop: () => calls.push(['stop']),
      openZonePicker: () => calls.push(['zone']),
      clearZones: () => calls.push(['clear-zones']),
      undo: () => calls.push(['undo']),
      openJournal: () => calls.push(['journal']),
      clearJournal: () => calls.push(['clear-journal']),
      undoable: 1,
      entries: [{ kind: 'click', outcome: 'executed', target: 'bouton' }],
    },
  });
  assert.equal(menu.label, 'Actions de Capri');
  const labels = menu.submenu.map((item) => item.label || item.type);
  assert.ok(labels.includes('Normal (60 actions/heure)'));
  assert.ok(labels.includes('Durée maximale d’une session'));
  assert.ok(labels.includes('Retirer les zones d’exclusion (2)'));
  // a stopped guard offers the resume wording, not the stop wording
  assert.ok(labels.includes('Reprendre les actions'));
  assert.equal(labels.includes('Arrêter les actions (Ctrl+Alt+X)'), false);
  assert.ok(labels.includes('click — executed — bouton'), 'the newest journal entries stay visible');

  const profiles = menu.submenu.filter((item) => item.type === 'radio');
  assert.deepEqual(profiles.map((item) => item.checked), [false, true, false, false, false]);
  find(menu.submenu, 'Sans limite (aucune limite horaire)').click();
  find(menu.submenu, 'Reprendre les actions').click();
  find(menu.submenu, 'Annuler la dernière action').click();
  find(menu.submenu, 'Effacer le journal').click();
  assert.deepEqual(calls, [['profile', 'unlimited'], ['stop'], ['undo'], ['clear-journal']]);
  assert.equal(find(menu.submenu, 'Annuler la dernière action').enabled, true);
});

test('the duration radios show the configured maximum, including no maximum at all', () => {
  assert.deepEqual([...DURATION_CHOICES], [15, 30, 60, 120, 0]);
  assert.equal(DEFAULT_MAX_MINUTES, 60);
  const submenu = durationSubmenu({ actionMaxMinutes: 60 }, { session: { minutes: 60, remainingMs: 59 * 60 * 1000 } });
  const radios = submenu.filter((item) => item.type === 'radio');
  assert.deepEqual(radios.map((item) => item.label), ['15 min', '30 min', '1 h', '2 h', 'Sans maximum']);
  assert.deepEqual(radios.map((item) => item.checked), [false, false, true, false, false]);

  const unlimited = durationSubmenu({ actionMaxMinutes: 0 }, { session: { minutes: 0, remainingMs: null } });
  assert.equal(unlimited.filter((item) => item.type === 'radio').find((item) => item.checked).label, 'Sans maximum');
  assert.equal(unlimited.some((item) => item.enabled === false), false, 'no remaining-time line without a maximum');
});

test('a maximum with no default configured is read as the cautious default, and changes are reported', () => {
  const calls = [];
  const submenu = durationSubmenu({}, { session: { minutes: 60, remainingMs: 60 * 60 * 1000 } }, {
    setMaxMinutes: (minutes) => calls.push(minutes),
  });
  const radios = submenu.filter((item) => item.type === 'radio');
  assert.equal(radios.find((item) => item.checked).label, '1 h', 'an unset value falls back to the default');
  radios.find((item) => item.label === '15 min').click();
  assert.deepEqual(calls, [15]);
});

test('the remaining time is rounded up and an expired session says so', () => {
  const left = durationSubmenu({ actionMaxMinutes: 30 }, { session: { minutes: 30, remainingMs: 61 * 1000 } });
  assert.deepEqual(left.at(-1), { label: 'Encore 2 min avant reprise', enabled: false });
  const expired = durationSubmenu({ actionMaxMinutes: 30 }, { session: { minutes: 30, remainingMs: 0 } });
  assert.deepEqual(expired.at(-1), { label: 'Session expirée : reprenez les actions', enabled: false });
  const missing = durationSubmenu({ actionMaxMinutes: 30 }, {});
  assert.equal(missing.length, DURATION_CHOICES.length, 'a status without a session shows no session line');
  assert.equal(missing.at(-1).label, 'Sans maximum');
});

test('the submenu entries only give what the guard really has, and never invent a target', () => {
  const [menu] = actionMenuItems({ cfg: {}, status: { exclusions: 0 }, text3, actions: { undoable: 0, entries: [] } });
  assert.equal(find(menu.submenu, 'Retirer les zones d’exclusion (0)').enabled, false);
  assert.equal(find(menu.submenu, 'Annuler la dernière action').enabled, false);
  // no handler, no crash: the item is still rendered for a caller that has not wired it yet
  assert.doesNotThrow(() => find(menu.submenu, 'Effacer le journal').click());
  assert.equal(menu.submenu.some((item) => typeof item.label === 'string' && item.label.includes('undefined')), false);
});
