'use strict';

// The "Capri's actions" submenu, described once. The tray builds it from the live guard state,
// and a test (or an Electron harness) reads exactly the same items without an app running, so a
// label, a checked radio or the remaining-time line cannot drift from what the user sees.
//
// Every click still only calls the handlers it is given: this module decides the wording and the
// shape, never what an action does.

const DURATION_CHOICES = Object.freeze([15, 30, 60, 120, 0]);
const DEFAULT_MAX_MINUTES = 60;

// 0 (or anything unusable) means no maximum, like the guard reads it.
function maxMinutes(value) {
  const minutes = Math.floor(Number(value));
  return Number.isFinite(minutes) && minutes > 0 ? minutes : 0;
}

function durationLabel(minutes, text3) {
  if (minutes <= 0) return text3('Sans maximum', 'No maximum', 'Без ограничения');
  return minutes >= 60 ? `${minutes / 60} h` : `${minutes} min`;
}

function profileItems(cfg, text3, actions) {
  const profiles = [
    ['cautious', text3('Prudent (20 actions/heure)', 'Cautious (20 actions an hour)', 'Осторожный (20 действий в час)')],
    ['normal', text3('Normal (60 actions/heure)', 'Normal (60 actions an hour)', 'Обычный (60 действий в час)')],
    ['autonomous', text3('Autonome (200 actions/heure)', 'Autonomous (200 actions an hour)', 'Автономный (200 действий в час)')],
    ['unlimited', text3('Sans limite (aucune limite horaire)', 'Unlimited (no hourly limit)', 'Без ограничений (без часового лимита)')],
    ['locked', text3('Verrouillé (aucune action)', 'Locked (no actions)', 'Заблокировано (без действий)')],
  ];
  return profiles.map(([value, label]) => ({
    label,
    type: 'radio',
    checked: (cfg.actionProfile || 'cautious') === value,
    click: () => actions.setProfile?.(value),
  }));
}

function durationItems(cfg, status, text3, actions) {
  const current = maxMinutes(cfg.actionMaxMinutes ?? DEFAULT_MAX_MINUTES);
  const session = status.session && typeof status.session === 'object'
    ? status.session
    : { minutes: 0, remainingMs: null };
  const items = DURATION_CHOICES.map((minutes) => ({
    label: durationLabel(minutes, text3),
    type: 'radio',
    checked: current === minutes,
    click: () => actions.setMaxMinutes?.(minutes),
  }));
  if (maxMinutes(session.minutes) > 0) {
    // How long the current stretch still has: the one thing that explains a refusal the user
    // meets later, so it stays visible in the menu that can resume it.
    const remaining = Number.isFinite(session.remainingMs) ? Math.max(0, session.remainingMs) : 0;
    const minutesLeft = Math.ceil(remaining / 60000);
    items.push({ type: 'separator' }, {
      label: remaining > 0
        ? text3(`Encore ${minutesLeft} min avant reprise`, `Resumes in ${minutesLeft} min`, `Осталось ${minutesLeft} мин`)
        : text3('Session expirée : reprenez les actions', 'Session expired: resume actions', 'Сеанс истёк: возобновите действия'),
      enabled: false,
    });
  }
  return items;
}

function actionMenuItems({ cfg = {}, status = {}, text3 = (fr) => fr, actions = {} } = {}) {
  const entries = Array.isArray(actions.entries) ? actions.entries : [];
  const undoable = Number(actions.undoable) || 0;
  return [{
    label: text3('Actions de Capri', 'Capri’s actions', 'Действия Capri'),
    submenu: [
      ...profileItems(cfg, text3, actions),
      { type: 'separator' },
      {
        label: text3('Durée maximale d’une session', 'Maximum session duration', 'Максимальная длительность сеанса'),
        submenu: durationItems(cfg, status, text3, actions),
      },
      {
        label: text3('Définir une zone d’exclusion…', 'Define an exclusion zone…', 'Задать зону исключения…'),
        click: () => actions.openZonePicker?.(),
      },
      {
        label: text3(
          `Retirer les zones d’exclusion (${Number(status.exclusions) || 0})`,
          `Remove exclusion zones (${Number(status.exclusions) || 0})`,
          `Удалить зоны исключения (${Number(status.exclusions) || 0})`,
        ),
        enabled: (Number(status.exclusions) || 0) > 0,
        click: () => actions.clearZones?.(),
      },
      { type: 'separator' },
      {
        label: text3('Annuler la dernière action', 'Undo the last action', 'Отменить последнее действие'),
        enabled: undoable > 0,
        click: () => actions.undo?.(),
      },
      {
        label: status.stopped
          ? text3('Reprendre les actions', 'Resume actions', 'Возобновить действия')
          : text3('Arrêter les actions (Ctrl+Alt+X)', 'Stop actions (Ctrl+Alt+X)', 'Остановить действия (Ctrl+Alt+X)'),
        click: () => actions.toggleStop?.(),
      },
      {
        label: text3('Voir le journal des actions…', 'View the action journal…', 'Открыть журнал действий…'),
        click: () => actions.openJournal?.(),
      },
      {
        label: text3('Effacer le journal', 'Clear the journal', 'Очистить журнал'),
        click: () => actions.clearJournal?.(),
      },
      ...entries.slice(-3).map((entry) => ({
        label: `${entry.kind} — ${entry.outcome}${entry.target ? ` — ${entry.target}` : ''}`,
        enabled: false,
      })),
    ],
  }];
}

module.exports = { actionMenuItems, DURATION_CHOICES, DEFAULT_MAX_MINUTES };
