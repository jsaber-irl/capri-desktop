'use strict';

// One vocabulary for every refusal Capri gives. The desktop-click gate, typing, the window mover
// and the PC adapters used to word the same situation differently — and some of them answered a
// missing platform adapter with a silent `false`. Here each reason has one sentence per supported
// language, and callers add no wording of their own.
//
// A reason is a rule, not an error message: it is safe to journal, to compare and to localise.

const LANGS = Object.freeze(['fr', 'en', 'ru']);

const MESSAGES = Object.freeze({
  fr: Object.freeze({
    stopped: 'Les actions de Capri sont arrêtées. Reprenez-les depuis le menu Actions.',
    locked: 'Le profil Verrouillé interdit les actions de Capri.',
    'rate-limited': 'La limite horaire du profil d’actions est atteinte.',
    excluded: 'Ce point de l’écran est dans une zone exclue des actions de Capri.',
    'session-expired': 'La durée maximale de la session d’actions est atteinte. Reprenez-les depuis le menu Actions.',
    'task-expired': 'Cette demande a duré trop longtemps. Rien n’a été cliqué.',
    'unsupported-platform': 'Cette action n’a pas d’adaptateur sur ce système : rien n’a été fait.',
    permission: 'Ce système refuse l’autorisation nécessaire : rien n’a été fait.',
    'not-found': 'La fenêtre ou l’application demandée est introuvable : rien n’a été fait.',
    maximised: 'Cette fenêtre est maximisée : Capri ne la déplace pas.',
    invalid: 'La demande est incomplète ou mal formée : rien n’a été fait.',
    disabled: 'Cette fonction est désactivée dans les réglages de Capri.',
    busy: 'Une autre action de Capri est déjà en cours.',
    'helper-failed': 'L’assistant système de cette action n’a pas répondu : rien n’a été fait.',
    'not-ours': 'Cette application ou ce dossier n’appartient pas à Capri : elle n’y touche pas.',
    unknown: 'Cette action est refusée par le garde-fou.',
  }),
  en: Object.freeze({
    stopped: 'Capri’s actions are stopped. Resume them from the Actions menu.',
    locked: 'The Locked profile forbids Capri’s actions.',
    'rate-limited': 'The action profile’s hourly limit is reached.',
    excluded: 'That point of the screen is inside an area excluded from Capri’s actions.',
    'session-expired': 'The maximum action session duration is reached. Resume it from the Actions menu.',
    'task-expired': 'That request took too long. Nothing was clicked.',
    'unsupported-platform': 'That action has no adapter on this system: nothing was done.',
    permission: 'This system refused the permission it needs: nothing was done.',
    'not-found': 'The window or application asked for could not be found: nothing was done.',
    maximised: 'That window is maximised: Capri does not move it.',
    invalid: 'The request is incomplete or malformed: nothing was done.',
    disabled: 'That feature is turned off in Capri’s settings.',
    busy: 'Another Capri action is already running.',
    'helper-failed': 'The system helper for that action did not answer: nothing was done.',
    'not-ours': 'That program or folder does not belong to Capri: she leaves it alone.',
    unknown: 'That action is refused by the action guard.',
  }),
  ru: Object.freeze({
    stopped: 'Действия Capri остановлены. Возобновите их в меню «Действия».',
    locked: 'Профиль «Заблокировано» запрещает действия Capri.',
    'rate-limited': 'Достигнут часовой лимит профиля действий.',
    excluded: 'Эта точка экрана входит в зону, исключённую из действий Capri.',
    'session-expired': 'Достигнута максимальная длительность сеанса действий. Возобновите её в меню «Действия».',
    'task-expired': 'Запрос длился слишком долго. Ничего не нажато.',
    'unsupported-platform': 'Для этого действия нет адаптера в этой системе: ничего не сделано.',
    permission: 'Система не дала нужное разрешение: ничего не сделано.',
    'not-found': 'Окно или приложение не найдено: ничего не сделано.',
    maximised: 'Окно развёрнуто: Capri его не перемещает.',
    invalid: 'Запрос неполный или некорректный: ничего не сделано.',
    disabled: 'Эта функция отключена в настройках Capri.',
    busy: 'Другое действие Capri уже выполняется.',
    'helper-failed': 'Системный помощник этого действия не ответил: ничего не сделано.',
    'not-ours': 'Эта программа или папка не принадлежат Capri: она их не трогает.',
    unknown: 'Это действие отклонено ограничителем.',
  }),
});

const REASONS = Object.freeze(Object.keys(MESSAGES.fr));

// What each mover failure means in the shared vocabulary: the window adapter keeps its short
// codes on the wire, and the user hears the same sentence as for any other refusal.
const MOVER_REASONS = Object.freeze({
  nowin: 'unsupported-platform',
  off: 'disabled',
  unknown: 'not-found',
  maximised: 'maximised',
  helper: 'helper-failed',
  gone: 'not-found',
  denied: 'permission',
  stopped: 'stopped',
  late: 'busy',
  error: 'helper-failed',
});

const isReason = (code) => REASONS.includes(String(code || ''));

function refusal(code, lang = 'fr') {
  const language = LANGS.includes(String(lang)) ? String(lang) : 'fr';
  const table = MESSAGES[language];
  return table[String(code || '')] || table.unknown;
}

function moverRefusal(why, lang = 'fr') {
  return refusal(MOVER_REASONS[String(why || '')] || 'unknown', lang);
}

// The one shape a refused PC action has, whoever produced it: `code` is the stable rule (safe to
// compare and to journal), `message` is its single sentence in the user's language. `extra` keeps
// whatever the caller already reports about the failed action (none, admin, busy…).
function refusedResult(code, lang = 'fr', extra = {}) {
  const reason = isReason(code) ? String(code) : 'unknown';
  return { ok: false, code: reason, message: refusal(reason, lang), ...extra };
}

module.exports = {
  REFUSALS: MESSAGES, REASONS, LANGS, MOVER_REASONS, isReason, refusal, moverRefusal, refusedResult,
};
