'use strict';

const fs = require('node:fs');
const path = require('node:path');
const cp = require('node:child_process');

const SETTINGS_URLS = {
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  automation: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Automation',
  security: 'x-apple.systempreferences:com.apple.preference.security',
};

// These are the applications Capri currently addresses with Apple Events. The renderer only
// receives these stable IDs; a caller cannot pass an arbitrary AppleScript application name.
const AUTOMATION_TARGETS = Object.freeze({
  systemEvents: { id: 'systemEvents', targetApp: 'System Events', nameFr: 'Événements système (System Events)', nameEn: 'System Events', probe: 'systemEvents', descFr: 'Vérifie la lecture des processus visibles utilisée par Capri pour observer et contrôler les fenêtres.', descEn: 'Verifies the visible-process query Capri uses to observe and control windows.' },
  spotify: { id: 'spotify', targetApp: 'Spotify', nameFr: 'Spotify', nameEn: 'Spotify', probe: 'spotify', descFr: 'La vérification interroge l’état de lecture de Spotify, uniquement si l’application est déjà ouverte.', descEn: 'The check reads Spotify playback state, only while the app is already running.' },
  deezer: { id: 'deezer', targetApp: 'Deezer', nameFr: 'Deezer', nameEn: 'Deezer', probe: 'deezer', descFr: 'La vérification interroge l’état de lecture de Deezer, uniquement si l’application est déjà ouverte.', descEn: 'The check reads Deezer playback state, only while the app is already running.' },
  // One target for the playback check of both music apps. The description is the exact
  // wording the permissions window must show.
  musicPlayback: { id: 'musicPlayback', targetApp: 'Deezer et Apple Music', nameFr: 'Vérification de lecture — Deezer et Apple Music', nameEn: 'Playback check — Deezer and Apple Music', probe: 'musicPlayback', descFr: 'La vérification interroge l’état de lecture de Deezer et Apple Music, uniquement si l’application est déjà ouverte.', descEn: 'The check reads Deezer and Apple Music playback state, only while the app is already running.' },
  chrome: { id: 'chrome', targetApp: 'Google Chrome', nameFr: 'Google Chrome — page active', nameEn: 'Google Chrome — active page', probe: 'browser', running: 'Google Chrome', browser: true, descFr: 'Autorise Capri à lire l’adresse et le titre de l’onglet actif. Aucune page n’est modifiée.', descEn: 'Allows Capri to read the active tab address and title. No page is modified.' },
  brave: { id: 'brave', targetApp: 'Brave Browser', nameFr: 'Brave — page active', nameEn: 'Brave — active page', probe: 'browser', running: 'Brave Browser', browser: true, descFr: 'Autorise Capri à lire l’adresse et le titre de l’onglet actif. Aucune page n’est modifiée.', descEn: 'Allows Capri to read the active tab address and title. No page is modified.' },
  edge: { id: 'edge', targetApp: 'Microsoft Edge', nameFr: 'Microsoft Edge — page active', nameEn: 'Microsoft Edge — active page', probe: 'browser', running: 'Microsoft Edge', browser: true, descFr: 'Autorise Capri à lire l’adresse et le titre de l’onglet actif. Aucune page n’est modifiée.', descEn: 'Allows Capri to read the active tab address and title. No page is modified.' },
  vivaldi: { id: 'vivaldi', targetApp: 'Vivaldi', nameFr: 'Vivaldi — page active', nameEn: 'Vivaldi — active page', probe: 'browser', running: 'Vivaldi', browser: true, descFr: 'Autorise Capri à lire l’adresse et le titre de l’onglet actif. Aucune page n’est modifiée.', descEn: 'Allows Capri to read the active tab address and title. No page is modified.' },
  opera: { id: 'opera', targetApp: 'Opera', nameFr: 'Opera — page active', nameEn: 'Opera — active page', probe: 'browser', running: 'Opera', browser: true, descFr: 'Autorise Capri à lire l’adresse et le titre de l’onglet actif. Aucune page n’est modifiée.', descEn: 'Allows Capri to read the active tab address and title. No page is modified.' },
  safari: { id: 'safari', targetApp: 'Safari', nameFr: 'Safari — page active', nameEn: 'Safari — active page', probe: 'browser', running: 'Safari', browser: true, descFr: 'Autorise Capri à lire l’adresse et le titre de l’onglet actif. Aucune page n’est modifiée.', descEn: 'Allows Capri to read the active tab address and title. No page is modified.' },
});
const AUTOMATION_TCC_DENIED = /(-1743|not permitted|not allowed|not authorized to send apple events)/i;

const PERMISSIONS_META = {
  accessibility: {
    id: 'accessibility',
    section: 'Section 1',
    nameFr: 'Accessibilité (Accessibility)',
    nameEn: 'Accessibility',
    descFr: 'Permet à Capri d’interagir avec l’interface macOS, de détecter et manipuler les fenêtres, et d’exécuter des actions d’interface.',
    descEn: 'Allows Capri to interact with macOS UI, detect and manipulate desktop windows, and execute interface actions.',
    affectedFr: [
      'Déplacement et repositionnement des fenêtres (« Posséder mes fenêtres »)',
      'Détection du placement des fenêtres et évitement pour ne pas gêner l’utilisateur',
      'Navigation et basculement entre applications compatibles',
      'Clic du curseur virtuel sur le bureau (après activation explicite dans les paramètres)'
    ],
    affectedEn: [
      'Moving and repositioning desktop windows ("Possess my windows")',
      'Window layout detection and non-obtrusive mascot positioning',
      'Navigation and focus switching between compatible applications',
      'Virtual cursor clicks on the desktop (after explicit opt-in in settings)'
    ],
    instructionsFr: 'Ouvrez Réglages Système > Confidentialité et sécurité > Accessibilité > Activez « Capri » (ou « Electron » en développement). Un redémarrage de l’application est parfois requis.',
    instructionsEn: 'Open System Settings > Privacy & Security > Accessibility > Enable "Capri" (or "Electron" in dev mode). An application restart may be required.',
    canPromptDirectly: false,
  },
  microphone: {
    id: 'microphone',
    section: 'Section 5',
    nameFr: 'Microphone',
    nameEn: 'Microphone',
    descFr: 'Permet aux fonctionnalités vocales de Capri d’écouter votre voix lors des conversations et des requêtes audio.',
    descEn: 'Allows Capri voice features to capture microphone audio for voice conversations and audio commands.',
    affectedFr: [
      'Mode conversation vocale interactive',
      'Reconnaissance vocale Speech-to-Text',
      'Vu-mètre de sensibilité dans le menu circulaire',
      'Raccourci Push-to-Talk (Ctrl+Alt+Espace)'
    ],
    affectedEn: [
      'Interactive voice conversation mode',
      'Speech-to-Text transcription',
      'Volume level meter in circular menu',
      'Push-to-Talk shortcut (Ctrl+Alt+Space)'
    ],
    instructionsFr: 'Cliquez sur « Demander l’autorisation » pour déclencher le dialogue macOS, ou rendez-vous dans Réglages Système > Confidentialité et sécurité > Microphone pour autoriser « Capri ».',
    instructionsEn: 'Click "Request Permission" to trigger the macOS dialog, or navigate to System Settings > Privacy & Security > Microphone to enable "Capri".',
    canPromptDirectly: true,
  },
  screen: {
    id: 'screen',
    section: 'Section 8',
    nameFr: 'Enregistrement de l’écran (Screen Recording)',
    nameEn: 'Screen Recording',
    descFr: 'Autorise les captures réelles d’écran utilisées par « Voir mon écran ». La liste des fenêtres via System Events est une opération distincte et ne constitue pas une capture.',
    descEn: 'Allows real screen captures used by “See my screen”. Listing windows through System Events is a separate operation and is not a screen capture.',
    affectedFr: [
      'Fonctionnalité « Sens / Voir mon écran »',
      'Analyse visuelle par le modèle d’IA multimodal',
      'Compréhension du contexte de travail à l’écran',
      'Écoute audio système : autorisation distincte demandée uniquement si vous activez cette fonction (macOS 14.2+)'
    ],
    affectedEn: [
      '"Senses / See my screen" vision feature',
      'Contextual analysis by multimodal vision AI',
      'Visual awareness of current work context',
      'System audio listening: a separate permission requested only when you enable that feature (macOS 14.2+)'
    ],
    instructionsFr: 'macOS requiert une activation manuelle : ouvrez Réglages Système > Confidentialité et sécurité > Enregistrement de l’écran, activez « Capri » (ou « Electron »), puis quittez et relancez l’application. L’écoute audio système peut déclencher une demande distincte.',
    instructionsEn: 'macOS requires manual activation: open System Settings > Privacy & Security > Screen Recording, enable "Capri" (or "Electron"), then quit and relaunch Capri. System audio listening may trigger a separate request.',
    canPromptDirectly: false,
  },
  automation: {
    id: 'automation',
    section: 'Section 13',
    nameFr: 'Automatisation & Apple Events',
    nameEn: 'Automation & Apple Events',
    descFr: 'Autorise les Apple Events, application par application. Capri en a besoin pour interroger System Events et certaines commandes de fermeture ou de contrôle ; lancer une application ne donne pas un accès universel.',
    descEn: 'Allows Apple Events on an app-by-app basis. Capri uses them to query System Events and for some close or control commands; launching an app does not grant universal access.',
    affectedFr: [
      'Fermeture d’applications à la demande',
      'Pilotage des fenêtres système via System Events',
      'Contrôle de lecture multimédia dans les applications compatibles',
      'Vérification de l’état de lecture de Deezer et Apple Music (applications déjà ouvertes uniquement)',
      'Lecture de l’adresse et du titre de l’onglet actif du navigateur (traduction de page)'
    ],
    affectedEn: [
      'Graceful application closing upon user confirmation',
      'System window orchestration via System Events',
      'Media playback control in compatible apps',
      'Deezer and Apple Music playback-state check (already running apps only)',
      'Reading the browser active tab address and title (page translation)'
    ],
    instructionsFr: 'Ouvrez Réglages Système → Confidentialité et sécurité → Automatisation, puis vérifiez que Capri est autorisé à contrôler les applications cibles, notamment Événements système lorsque cette autorisation est nécessaire. L’autorisation est accordée séparément pour chaque application et peut être demandée lors du premier Apple Event. Après une modification manuelle, vérifiez à nouveau ou redémarrez Capri. L’entrée Capri/Electron dépend de la façon dont l’application est exécutée, empaquetée et signée.',
    instructionsEn: 'Open System Settings → Privacy & Security → Automation, then verify Capri is allowed to control the target apps, including System Events when needed. Permission is granted separately for each app and may be requested on the first Apple Event. After a manual change, check again or restart Capri. Whether Capri/Electron appears depends on how the app is run, packaged, and signed.',
    canPromptDirectly: false,
  },
};

function permissionErrorKind(error) {
  const message = String(error?.message || error || '');
  if (!/(-1743|-54|-25211|not permitted|not allowed)/i.test(message)) return null;
  return message.includes('-25211') ? 'accessibility' : 'automation';
}

function macPermissionsMenuItem(platform, label, click) {
  return platform === 'darwin' ? { label, click } : null;
}

/** Lit l’indicateur d’accessibilité sans inventer un motif de refus précis. */
function checkAccessibility({ systemPreferences, prompt = false, platform = process.platform } = {}) {
  if (platform !== 'darwin') {
    return { id: 'accessibility', status: 'unsupported', granted: false };
  }
  if (!systemPreferences || typeof systemPreferences.isTrustedAccessibilityClient !== 'function') {
    return { id: 'accessibility', status: 'unknown', granted: false };
  }
  try {
    const isTrusted = systemPreferences.isTrustedAccessibilityClient(Boolean(prompt));
    return {
      id: 'accessibility',
      // Electron exposes only a trusted/not-trusted result; it cannot distinguish an
      // explicit denial from a permission that has never been granted.
      status: isTrusted ? 'granted' : 'action_required',
      granted: Boolean(isTrusted),
    };
  } catch (err) {
    return { id: 'accessibility', status: 'unknown', granted: false, error: err.message };
  }
}

function checkMicrophone({ systemPreferences, platform = process.platform } = {}) {
  if (platform !== 'darwin') {
    return { id: 'microphone', status: 'unsupported', granted: false };
  }
  if (!systemPreferences || typeof systemPreferences.getMediaAccessStatus !== 'function') {
    return { id: 'microphone', status: 'unknown', granted: false };
  }
  try {
    const raw = systemPreferences.getMediaAccessStatus('microphone');
    return {
      id: 'microphone',
      status: mediaPermissionStatus(raw),
      rawStatus: raw,
      granted: raw === 'granted',
    };
  } catch (err) {
    return { id: 'microphone', status: 'unknown', granted: false, error: err.message };
  }
}

function mediaPermissionStatus(raw) {
  if (raw === 'granted') return 'granted';
  if (raw === 'denied' || raw === 'restricted') return 'denied';
  if (raw === 'not-determined') return 'action_required';
  return 'unknown';
}

function checkScreenRecording({ systemPreferences, platform = process.platform } = {}) {
  if (platform !== 'darwin') {
    return { id: 'screen', status: 'unsupported', granted: false };
  }
  if (!systemPreferences || typeof systemPreferences.getMediaAccessStatus !== 'function') {
    return { id: 'screen', status: 'unknown', granted: false };
  }
  try {
    const raw = systemPreferences.getMediaAccessStatus('screen');
    return {
      id: 'screen',
      status: mediaPermissionStatus(raw),
      rawStatus: raw,
      granted: raw === 'granted',
    };
  } catch (err) {
    return { id: 'screen', status: 'unknown', granted: false, error: err.message };
  }
}

/** Interroge une cible Apple Events en lecture seule uniquement après une action explicite. */
const SYSTEM_EVENTS_PROBE = 'tell application "System Events" to get name of first process whose visible is true';
// Targets whose Apple Event may depend on the System Events switch as well.
const MEDIA_PROBES = new Set(['spotify', 'deezer']);
// Said next to a granted-but-unreadable Deezer: the switch is real, the application just has no
// playback interface for macOS to run.
const DEEZER_NOT_SCRIPTABLE = ' Deezer 8 ne déclare aucun dictionnaire AppleScript : aucune autorisation ne permet aujourd’hui de lire sa lecture depuis Capri.';
// A standard, side-effect free Apple Event that every application answers without being
// activated. Sending it is what makes macOS show its Automation prompt, and telling a closed
// app would launch it, so callers check that the app is already running first.
const identityProbe = (app) => `tell application "${app}" to get name`;
// Errors that mean the event never reached the application, so the switch was not exercised.
const AE_NOT_DELIVERED = /(-600|-609|-610|isn.t running|not running)/i;
// Apple Music's macOS application is named "Music".
const MUSIC_APPS = Object.freeze([
  { process: 'Deezer', label: 'Deezer' },
  { process: 'Music', label: 'Apple Music' },
]);

// Whether the running .app declares why it sends Apple Events. Without that declaration macOS
// refuses the event without ever showing its prompt (-1743), which looks like a silent refusal,
// and it is the case of the Electron bundle used when Capri runs from source.
function appleEventsPromptState(exePath = process.execPath) {
  try {
    const plist = path.resolve(path.dirname(path.dirname(exePath)), 'Info.plist');
    // Binary and XML plists both keep the key readable as ASCII.
    return fs.readFileSync(plist, 'latin1').includes('NSAppleEventsUsageDescription') ? 'declared' : 'missing';
  } catch {
    return 'unknown';
  }
}

function automationDeniedMessage(targetApp) {
  const base = `macOS a refusé l’Apple Event vers ${targetApp}.`;
  const prompt = appleEventsPromptState();
  if (prompt === 'missing') {
    return `${base} Cette copie de Capri ne peut pas afficher la demande de macOS : l’application hôte (bundle de développement) ne déclare pas l’usage des Apple Events. Utilise l’application empaquetée, ou déclare-le avec « npm run mac:dev-apple-events », puis vérifie à nouveau.`;
  }
  if (prompt === 'declared') {
    return `${base} Autorise Capri pour cette application dans Réglages Système → Confidentialité et sécurité → Automatisation, puis clique sur « Vérifier à nouveau ».`;
  }
  return `${base} Autorise Capri dans Réglages Système → Confidentialité et sécurité → Automatisation, puis vérifie à nouveau.`;
}

// macOS blocks a refused event before the app sees it. Any other error means the event was
// delivered: the Automation switch is on and the app simply cannot run the command. Deezer's
// desktop app is the case that matters: it answers `get name` but has no playback dictionary.
function appleEventAccess(outcome) {
  if (outcome?.ok) return 'granted';
  if (outcome?.denied) return 'denied';
  if (AE_NOT_DELIVERED.test(String(outcome?.message || ''))) return 'unknown';
  return 'granted';
}

async function probeMediaApp(exec, app) {
  const identity = await runAppleEvent(exec, identityProbe(app));
  const access = appleEventAccess(identity);
  if (access !== 'granted') return { access, identity, playback: null };
  const playback = await runAppleEvent(exec, `tell application "${app}" to get player state`, 20000);
  return { access, identity, playback };
}

function runAppleEvent(exec, script, timeout = 120000) {
  return new Promise((resolve) => {
    exec('osascript', ['-e', script], { timeout }, (err, stdout) => {
      if (!err) return resolve({ ok: true, details: String(stdout || '').trim() });
      const message = String(err.stderr || err.message || '');
      return resolve({ ok: false, denied: AUTOMATION_TCC_DENIED.test(message), message });
    });
  });
}

// Whether an application is open, without launching it: pgrep only looks.
function processIsRunning(exec, name) {
  return new Promise((resolve) => {
    exec('pgrep', ['-x', name], { timeout: 3000 }, (err) => resolve(!err));
  });
}

async function checkAutomation({ targetId = 'systemEvents', targetApp, exec = cp.execFile, platform = process.platform, probe = false } = {}) {
  if (platform !== 'darwin') {
    return { id: 'automation', status: 'unsupported', granted: false };
  }
  const target = targetApp
    ? Object.values(AUTOMATION_TARGETS).find((entry) => entry.targetApp === targetApp)
    : AUTOMATION_TARGETS[targetId];
  if (!target) return { id: 'automation', status: 'unknown', granted: false, error: 'Unsupported Apple Events target.' };
  // There is no public, passive TCC query for Apple Events. A probe can display
  // macOS's Automation prompt, so only run it after an explicit user action.
  if (!probe) return { id: 'automation', status: 'unknown', granted: false, targetId: target.id, targetApp: target.targetApp, error: 'macOS does not expose Automation status without sending an Apple Event.' };

  // The combined playback check addresses only apps that are already open. Nothing here
  // can start Deezer or Apple Music: telling an unopened app would launch it.
  if (target.probe === 'musicPlayback') {
    const running = [];
    for (const app of MUSIC_APPS) {
      if (await processIsRunning(exec, app.process)) running.push(app);
    }
    if (!running.length) {
      return {
        id: 'automation', status: 'unknown', granted: false, targetId: target.id, targetApp: target.targetApp,
        requestSent: false,
        error: 'Ouvre Deezer ou Apple Music avant cette vérification : Capri n’interroge que les applications déjà ouvertes et n’en lance aucune.',
      };
    }
    const apps = [];
    for (const app of running) {
      const probe = await probeMediaApp(exec, app.process);
      apps.push({
        app: app.label,
        status: probe.access,
        details: probe.playback?.ok ? probe.playback.details : probe.identity?.details || '',
        playbackReadable: Boolean(probe.playback?.ok),
        error: probe.access === 'granted'
          ? (probe.playback?.ok ? '' : probe.playback?.message || '')
          : probe.identity?.message || '',
      });
    }
    const granted = apps.find((entry) => entry.status === 'granted');
    if (granted) {
      const unreadable = apps.filter((entry) => entry.status === 'granted' && !entry.playbackReadable);
      return {
        id: 'automation', status: 'granted', granted: true, targetId: target.id, targetApp: granted.app,
        requestSent: true, details: granted.details, apps,
        note: unreadable.length
          ? `${unreadable.map((entry) => entry.app).join(' et ')} ${unreadable.length > 1 ? 'ont reçu' : 'a reçu'} l’Apple Event, mais ${unreadable.length > 1 ? 'ne répondent' : 'ne répond'} pas à la requête de lecture : l’autorisation est accordée, la piste en cours reste illisible.`
          : '',
      };
    }
    // Deezer's own prompt can stay hidden when the System Events switch is missing; asking
    // System Events here is what makes that dialog appear. It is a read-only query.
    const systemEvents = await runAppleEvent(exec, SYSTEM_EVENTS_PROBE);
    const denied = apps.some((entry) => entry.status === 'denied');
    return {
      id: 'automation',
      status: denied ? 'denied' : 'unknown',
      granted: false,
      targetId: target.id,
      targetApp: target.targetApp,
      requestSent: true,
      apps,
      systemEvents: {
        status: systemEvents.ok ? 'granted' : systemEvents.denied ? 'denied' : 'unknown',
        error: systemEvents.message || '',
      },
      note: '',
      error: denied
        ? automationDeniedMessage('Deezer ou Apple Music')
        : `${apps.map((entry) => entry.error).filter(Boolean).join(' ') || 'La vérification n’a pas abouti.'} Une demande Événements système a aussi été envoyée : accepte-la dans la boîte macOS, puis vérifie à nouveau.`,
    };
  }

  // Media players and browsers are probed only if already running: tell-application can launch
  // a target, which would be surprising from a permission button. System Events is queried for a
  // read-only visible-process name; browsers answer with a harmless window count.
  if (['spotify', 'deezer', 'browser'].includes(target.probe)) {
    const runningName = target.running || target.targetApp;
    const running = await processIsRunning(exec, runningName);
    if (!running) {
      return {
        id: 'automation', status: 'unknown', granted: false, targetId: target.id, targetApp: target.targetApp,
        requestSent: false,
        error: target.probe === 'browser'
          ? `Ouvrez ${target.targetApp} avant de demander l’autorisation de lire sa page active.`
          : `Lancez ${target.targetApp} avant de tester son autorisation Apple Events.`,
      };
    }
  }
  // Deezer and Spotify: the standard event asks macOS first, the playback query only says
  // whether the app can be read, never whether the permission exists.
  if (['spotify', 'deezer'].includes(target.probe)) {
    const probe = await probeMediaApp(exec, target.targetApp);
    if (probe.access === 'denied') {
      return {
        id: 'automation', status: 'denied', granted: false, targetId: target.id,
        targetApp: target.targetApp, requestSent: true,
        error: automationDeniedMessage(target.targetApp),
      };
    }
    if (probe.access === 'granted') {
      return {
        id: 'automation', status: 'granted', granted: true, targetId: target.id,
        targetApp: target.targetApp, requestSent: true,
        details: probe.playback?.ok ? probe.playback.details : probe.identity?.details || '',
        playbackReadable: Boolean(probe.playback?.ok),
        note: probe.playback?.ok
          ? ''
          : `${target.targetApp} a reçu l’Apple Event, mais ne répond pas à la requête de lecture : l’autorisation est accordée, la piste en cours reste illisible.${target.probe === 'deezer' ? DEEZER_NOT_SCRIPTABLE : ''}`,
      };
    }
    const systemEvents = await runAppleEvent(exec, SYSTEM_EVENTS_PROBE);
    return {
      id: 'automation', status: 'unknown', granted: false, targetId: target.id,
      targetApp: target.targetApp, requestSent: true,
      systemEvents: {
        status: systemEvents.ok ? 'granted' : systemEvents.denied ? 'denied' : 'unknown',
        error: systemEvents.message || '',
      },
      error: `${probe.identity?.message || 'L’Apple Event n’a pas atteint l’application.'} Une demande Événements système a aussi été envoyée : accepte-la dans la boîte macOS, puis clique sur « Vérifier à nouveau ».`,
    };
  }

  const script = target.probe === 'systemEvents'
    ? SYSTEM_EVENTS_PROBE
    : `tell application "${target.targetApp}" to count windows`;
  const outcome = await runAppleEvent(exec, script, 120000);
  if (outcome.ok) {
    return {
      id: 'automation',
      status: 'granted',
      granted: true,
      targetId: target.id,
      targetApp: target.targetApp,
      requestSent: true,
      details: outcome.details,
    };
  }
  if (outcome.denied) {
    return {
      id: 'automation',
      status: 'denied',
      granted: false,
      targetId: target.id,
      targetApp: target.targetApp,
      requestSent: true,
      error: outcome.message,
    };
  }
  // A media query that fails for another reason (a dictionary without that property, an app
  // macOS will not script) still benefits from the System Events dialog being raised once.
  const systemEvents = MEDIA_PROBES.has(target.probe) ? await runAppleEvent(exec, SYSTEM_EVENTS_PROBE) : null;
  return {
    id: 'automation',
    status: 'unknown',
    granted: false,
    targetId: target.id,
    targetApp: target.targetApp,
    requestSent: true,
    ...(systemEvents ? {
      systemEvents: {
        status: systemEvents.ok ? 'granted' : systemEvents.denied ? 'denied' : 'unknown',
        error: systemEvents.message || '',
      },
    } : {}),
    error: systemEvents
      ? `${outcome.message} Une demande Événements système a aussi été envoyée : accepte-la dans la boîte macOS, puis clique sur « Vérifier à nouveau ».`
      : outcome.message,
  };
}

async function checkAllPermissions({ systemPreferences, prompt = false, exec = cp.execFile, platform = process.platform } = {}) {
  if (platform !== 'darwin') {
    return {
      platform,
      isMac: false,
      allGranted: false,
      grantedCount: 0,
      total: 4,
      permissions: {},
    };
  }

  const [accessibility, microphone, screen, automation] = await Promise.all([
    checkAccessibility({ systemPreferences, prompt, platform }),
    checkMicrophone({ systemPreferences, platform }),
    checkScreenRecording({ systemPreferences, platform }),
    checkAutomation({ exec, platform }),
  ]);

  const permissions = {
    accessibility: { ...PERMISSIONS_META.accessibility, ...accessibility },
    microphone: { ...PERMISSIONS_META.microphone, ...microphone },
    screen: { ...PERMISSIONS_META.screen, ...screen },
    automation: { ...PERMISSIONS_META.automation, ...automation },
  };

  const list = Object.values(permissions);
  const grantedCount = list.filter((p) => p.granted).length;

  return {
    platform,
    isMac: true,
    allGranted: grantedCount === list.length,
    grantedCount,
    total: list.length,
    permissions,
  };
}

async function openMacSettings(section, { shell, platform = process.platform } = {}) {
  if (platform !== 'darwin' || !shell) return false;
  const targetUrl = SETTINGS_URLS[section] || SETTINGS_URLS.security;
  try {
    await shell.openExternal(targetUrl);
    return true;
  } catch (err) {
    console.error('[capri-mac] could not open system settings:', err.message);
    return false;
  }
}

async function requestAutomationTarget(targetId, { exec = cp.execFile, platform = process.platform } = {}) {
  if (platform !== 'darwin') return { ok: false, reason: 'unsupported', status: 'unsupported' };
  if (!Object.hasOwn(AUTOMATION_TARGETS, targetId)) return { ok: false, status: 'unknown', error: 'Cible Apple Events inconnue.' };
  const result = await checkAutomation({ targetId, exec, platform, probe: true });
  return {
    ok: result.status === 'granted',
    id: 'automation',
    targetId,
    targetApp: result.targetApp,
    status: result.status,
    granted: result.granted,
    requestSent: Boolean(result.requestSent),
    error: result.error,
    // The permission can be granted while the app cannot answer the playback query.
    playbackReadable: Boolean(result.playbackReadable),
    note: result.note || '',
    // Per-app and System Events details are kept so the panel can explain exactly which
    // switch macOS is missing.
    ...(Array.isArray(result.apps) ? { apps: result.apps } : {}),
    ...(result.systemEvents ? { systemEvents: result.systemEvents } : {}),
    message: result.status === 'granted'
      ? `Apple Event vers ${result.targetApp} réussi : autorisation vérifiée.`
      : result.status === 'denied'
        ? `La requête Apple Events vers ${result.targetApp} a été bloquée. Ouvrez Réglages Système pour modifier l’autorisation.`
        : result.requestSent
          ? result.error || `La requête Apple Events vers ${result.targetApp} a été envoyée, mais l’autorisation reste impossible à déterminer.`
          : result.error || `Aucune requête n’a été envoyée vers ${result.targetApp}.`,
  };
}

async function requestPermission(id, { systemPreferences, shell, exec = cp.execFile, platform = process.platform } = {}) {
  if (platform !== 'darwin') return { ok: false, reason: 'unsupported' };

  if (id === 'automation') return requestAutomationTarget('systemEvents', { exec, platform });

  if (id === 'accessibility') {
    if (systemPreferences?.isTrustedAccessibilityClient) {
      systemPreferences.isTrustedAccessibilityClient(true);
    }
    await openMacSettings('accessibility', { shell, platform });
    const settingsOpened = await openMacSettings('accessibility', { shell, platform });
    return { ok: true, id, status: checkAccessibility({ systemPreferences, platform }).status, settingsOpened };
  }

  if (id === 'microphone') {
    if (systemPreferences?.askForMediaAccess) {
      try {
        const granted = await systemPreferences.askForMediaAccess('microphone');
        if (!granted) {
          const settingsOpened = await openMacSettings('microphone', { shell, platform });
          return { ok: true, id, granted, status: 'denied', settingsOpened };
        }
        return { ok: true, id, granted, status: 'granted' };
      } catch {
        await openMacSettings('microphone', { shell, platform });
        return { ok: true, id, status: checkMicrophone({ systemPreferences, platform }).status };
      }
    }
    await openMacSettings('microphone', { shell, platform });
    return { ok: true, id, status: checkMicrophone({ systemPreferences, platform }).status };
  }

  if (id === 'screen') {
    await openMacSettings('screen', { shell, platform });
    return { ok: true, id, status: checkScreenRecording({ systemPreferences, platform }).status };
  }

  return { ok: false, error: 'unknown permission id' };
}

// Window management operations for macOS
function listMacWindows({ exec = cp.execFile, platform = process.platform } = {}) {
  if (platform !== 'darwin') {
    return Promise.resolve({
      ok: false,
      windows: [],
      reason: 'unsupported',
    });
  }

  const script = `
tell application "System Events"
  set output to ""
  try
    set output to "FRONT:::" & (name of first process whose frontmost is true) & "\n"
  end try
  set procList to (every process whose visible is true and background only is false)

  repeat with p in procList
    set pName to name of p

    try
      set wList to (every window of p)

      repeat with w in wList
        try
          -- Vérifier si la fenêtre est minimisée
          -- Si l'attribut est indisponible, conserver la fenêtre
          set isMinimized to false

          try
            set isMinimized to (value of attribute "AXMinimized" of w) as boolean
          on error
            set isMinimized to false
          end try

          -- Ignorer les fenêtres minimisées
          if isMinimized is false then
            set wName to name of w
            set wPos to position of w
            set wSize to size of w

            set output to output & pName & ":::" & wName & ":::" & (item 1 of wPos) & ":::" & (item 2 of wPos) & ":::" & (item 1 of wSize) & ":::" & (item 2 of wSize) & "\\n"
          end if

        on error
          -- Une fenêtre inaccessible ne bloque pas les autres
        end try
      end repeat

    on error
      -- Une application inaccessible ne bloque pas les autres
    end try
  end repeat

  return output
end tell
`;

  return new Promise((resolve) => {
    exec('osascript', ['-e', script], { timeout: 5000 }, (err, stdout) => {
      if (err) {
        const msg = String(err.message || '');
        const permissionNeeded = permissionErrorKind(err);
        const isPerm = Boolean(permissionNeeded);

        return resolve({
          ok: false,
          windows: [],
          error: isPerm
            ? 'Autorisez Capri pour Événements système dans Confidentialité et sécurité > Automatisation. Accessibilité peut aussi être nécessaire pour certaines opérations sur les fenêtres.'
            : msg,
          permissionNeeded,
        });
      }

      const lines = String(stdout || '').split('\n').filter(Boolean);
      const frontApp = lines.find((line) => line.startsWith('FRONT:::'))?.slice(8).trim() || '';
      const seenIds = new Map();

      const windows = lines.filter((line) => !line.startsWith('FRONT:::')).map((line) => {
        const [app, title, x, y, w, h] = line.split(':::');

        const key = `${(app || 'Unknown').trim()}::${(title || '').trim()}`;
        const occurrence = seenIds.get(key) || 0;

        seenIds.set(key, occurrence + 1);

        return {
          id: `${key}::${occurrence}`,
          app: (app || 'Unknown').trim(),
          title: (title || '').trim(),
          x: parseInt(x, 10) || 0,
          y: parseInt(y, 10) || 0,
          w: parseInt(w, 10) || 0,
          h: parseInt(h, 10) || 0,
        };
      });

      return resolve({
        ok: true,
        windows,
        frontApp,
      });
    });
  });
}

function moveMacWindow({ appName, windowIndex = 1, x = 100, y = 100, exec = cp.execFile, platform = process.platform } = {}) {
  if (platform !== 'darwin') return Promise.resolve({ ok: false, reason: 'unsupported' });
  if (!appName) return Promise.resolve({ ok: false, error: 'appName required' });

  const safeApp = escapeAppleScriptString(appName);
  const safeIdx = Math.max(1, parseInt(windowIndex, 10) || 1);
  const safeX = Math.round(Number(x) || 0);
  const safeY = Math.round(Number(y) || 0);

  const script = `
tell application "System Events"
  tell application process "${safeApp}"
    set position of window ${safeIdx} to {${safeX}, ${safeY}}
  end tell
end tell
`;

  return new Promise((resolve) => {
    exec('osascript', ['-e', script], { timeout: 4000 }, (err) => {
      if (err) {
        const permissionNeeded = permissionErrorKind(err);
        return resolve({
          ok: false,
          error: permissionNeeded
            ? 'macOS a bloqué le déplacement. Vérifiez Automatisation (Capri vers Événements système) et Accessibilité dans Réglages Système.'
            : err.message,
          permissionNeeded,
          details: err.message,
        });
      }
      return resolve({ ok: true });
    });
  });
}

function focusMacWindow({ appName, exec = cp.execFile, platform = process.platform } = {}) {
  if (platform !== 'darwin') return Promise.resolve({ ok: false, reason: 'unsupported' });
  if (!appName) return Promise.resolve({ ok: false, error: 'appName required' });

  const safeApp = escapeAppleScriptString(appName);
  const script = `tell application "${safeApp}" to activate`;

  return new Promise((resolve) => {
    exec('osascript', ['-e', script], { timeout: 3000 }, (err) => {
      if (err) return resolve({ ok: false, error: err.message });
      return resolve({ ok: true });
    });
  });
}

function escapeAppleScriptString(value) {
  return String(value).replace(/[\r\n\0]/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

function closeMacApp({ appName, force = false, exec = cp.execFile, platform = process.platform } = {}) {
  if (platform !== 'darwin') return Promise.resolve({ ok: false, reason: 'unsupported' });
  if (!appName) return Promise.resolve({ ok: false, error: 'appName required' });

  const safeApp = String(appName).replace(/"/g, '\\"');

  if (force) {
    return new Promise((resolve) => {
      exec('pkill', ['-9', '-f', safeApp], { timeout: 3000 }, (err) => {
        if (err) return resolve({ ok: false, error: err.message });
        return resolve({ ok: true });
      });
    });
  }

  const script = `tell application "${safeApp}" to quit`;
  return new Promise((resolve) => {
    exec('osascript', ['-e', script], { timeout: 4000 }, (err) => {
      if (err) return resolve({ ok: false, error: err.message });
      return resolve({ ok: true });
    });
  });
}

// Window controller for the MacOS Permissions panel
function createMacPermissionsWindow({
  BrowserWindow,
  ipcMain,
  shell,
  systemPreferences,
  exec = cp.execFile,
  platform = process.platform,
  screen,
  lang = () => 'fr',
  protocolUrl = 'capri://app/src/renderer/mac-permissions.html',
  getAutomationCache = () => ({}),
  setAutomationGranted = () => {},
}) {
  let win = null;
  let pendingFocus = null;
  let automationCache = {};
  try { automationCache = getAutomationCache() || {}; } catch { automationCache = {}; }
  const rememberAutomation = (targetId, granted) => {
    if (!Object.hasOwn(AUTOMATION_TARGETS, targetId)) return;
    const next = { ...automationCache };
    if (granted) next[targetId] = true;
    else delete next[targetId];
    automationCache = next;
    try { setAutomationGranted(targetId, granted); } catch { /* status still shown for this session */ }
  };
  const automationTargets = Object.fromEntries(Object.values(AUTOMATION_TARGETS).map((target) => {
    const granted = automationCache[target.id] === true;
    return [target.id, {
      targetId: target.id,
      targetApp: target.targetApp,
      nameFr: target.nameFr,
      nameEn: target.nameEn,
      descFr: target.descFr || '',
      descEn: target.descEn || '',
      browser: Boolean(target.browser),
      status: granted ? 'granted' : 'unknown',
      granted,
      cached: granted,
      requestSent: false,
    }];
  }));

  function assertPanelSender(event) {
    if (!win || win.isDestroyed() || event.sender !== win.webContents || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Unauthorized macOS permissions IPC sender');
    }
  }

  async function getFullState() {
    const check = await checkAllPermissions({ systemPreferences, exec, platform });
    // Another Capri feature (a translated page, Spotify/Deezer playback) may
    // have recorded a grant since this window was created.
    try {
      const stored = getAutomationCache();
      if (stored && typeof stored === 'object') automationCache = { ...automationCache, ...stored };
    } catch { /* the in-memory cache is still valid */ }
    for (const target of Object.values(automationTargets)) {
      if (automationCache[target.targetId] === true && !target.granted) {
        target.status = 'granted';
        target.granted = true;
        target.cached = true;
      }
    }
    const targets = Object.values(automationTargets).map((target) => ({ ...target }));
    // A target verified earlier in this app (or in a previous session, through the
    // saved cache) is already authorised: no need to send its Apple Event again
    // just to paint the window.
    const known = targets.filter((target) => target.status === 'granted' || target.status === 'denied');
    if (known.length) {
      const everyKnownGranted = known.every((target) => target.granted);
      check.permissions.automation.status = everyKnownGranted ? 'granted' : 'action_required';
      check.permissions.automation.granted = everyKnownGranted;
    }
    const list = Object.values(check.permissions);
    check.grantedCount = list.filter((permission) => permission.granted).length;
    check.allGranted = check.grantedCount === list.length;
    const currentLang = typeof lang === 'function' ? lang() : lang;
    return {
      ...check,
      automationTargets: targets,
      lang: currentLang,
    };
  }

  function sendPendingFocus() {
    if (!pendingFocus || !win || win.isDestroyed()) return;
    const focus = pendingFocus;
    pendingFocus = null;
    win.webContents.send('macPermissions:focusTarget', focus);
  }

  function show({ targetId = '', request = false } = {}) {
    if (targetId && Object.hasOwn(AUTOMATION_TARGETS, targetId)) pendingFocus = { targetId, request: Boolean(request) };
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      sendPendingFocus();
      return win;
    }

    win = new BrowserWindow({
      width: 720,
      height: 780,
      minWidth: 540,
      minHeight: 520,
      maxWidth: 1200,
      maxHeight: 1100,
      show: false,
      frame: false,
      title: 'Capri // MacOS Permissions',
      backgroundColor: '#090b12',
      resizable: true,
      movable: true,
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, '..', 'mac-permissions-preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    win.removeMenu?.();
    let loaded = false;
    let ready = false;
    const revealAndFocus = () => {
      if (!loaded || !ready || !win || win.isDestroyed()) return;
      win.show();
      sendPendingFocus();
    };
    win.loadURL(protocolUrl);
    win.once('ready-to-show', () => { ready = true; revealAndFocus(); });
    win.webContents.once?.('did-finish-load', () => { loaded = true; revealAndFocus(); });
    win.on('focus', () => {
      // Returning from System Settings is a common way permissions change.
      if (win && !win.isDestroyed()) getFullState().then((state) => win?.webContents.send('macPermissions:statusChange', state));
    });
    win.on('closed', () => { win = null; });
    return win;
  }

  function registerIpc() {
    ipcMain.handle('macPermissions:getStatus', async (event) => {
      assertPanelSender(event);
      return getFullState();
    });

    ipcMain.handle('macPermissions:request', async (event, id) => {
      assertPanelSender(event);
      if (!Object.hasOwn(PERMISSIONS_META, id)) return { ok: false, error: 'unknown permission id' };
      const res = await requestPermission(id, { systemPreferences, shell, exec, platform });
      const state = await getFullState();
      win?.webContents.send('macPermissions:statusChange', state);
      return res;
    });

    ipcMain.handle('macPermissions:automationProbe', async (event, request) => {
      assertPanelSender(event);
      if (!request || !Object.hasOwn(AUTOMATION_TARGETS, request.targetId) || typeof request.verify !== 'boolean') {
        return { ok: false, status: 'unknown', error: 'Requête de vérification Apple Events invalide.' };
      }
      const prior = automationTargets[request.targetId];
      // A denied TCC request will not prompt again. Direct the user to Settings unless
      // they explicitly selected “Vérifier à nouveau” after making a manual change.
      if (prior.status === 'denied' && !request.verify) {
        return { ok: false, id: 'automation', ...prior, requestSent: false, message: 'Autorisation déjà refusée. Modifiez-la dans Réglages Système, puis vérifiez à nouveau.' };
      }
      const result = await requestAutomationTarget(request.targetId, { exec, platform });
      Object.assign(prior, {
        status: result.status,
        granted: Boolean(result.granted),
        cached: false,
        requestSent: Boolean(result.requestSent),
        error: result.error || '',
        message: result.message || '',
      });
      if (result.status === 'granted') rememberAutomation(request.targetId, true);
      else if (result.status === 'denied') rememberAutomation(request.targetId, false);
      const state = await getFullState();
      win?.webContents.send('macPermissions:statusChange', state);
      return { ...result, automationTargets: state.automationTargets };
    });

    ipcMain.handle('macPermissions:openSettings', async (event, section) => {
      assertPanelSender(event);
      if (!Object.hasOwn(SETTINGS_URLS, section)) return false;
      return openMacSettings(section, { shell });
    });

    ipcMain.handle('macPermissions:listWindows', async (event) => {
      assertPanelSender(event);
      const result = await listMacWindows();
      if (result.ok) rememberAutomation('systemEvents', true);
      return result;
    });
    ipcMain.handle('macPermissions:focusWindow', async (event, appName) => {
      assertPanelSender(event);
      if (typeof appName !== 'string' || appName.length > 200) return { ok: false, error: 'invalid application name' };
      return focusMacWindow({ appName });
    });
    ipcMain.handle('macPermissions:moveWindow', async (event, params) => {
      assertPanelSender(event);
      if (!params || typeof params.appName !== 'string' || params.appName.length > 200) return { ok: false, error: 'invalid window request' };
      return moveMacWindow(params);
    });

    ipcMain.on('macPermissions:close', (event) => {
      if (!win || win.isDestroyed() || event.sender !== win.webContents || event.senderFrame !== event.sender.mainFrame) return;
      if (win && !win.isDestroyed()) win.close();
    });
  }

  registerIpc();

  return {
    show,
    focusTarget: (targetId, request = true) => show({ targetId, request }),
    isOpen: () => Boolean(win && !win.isDestroyed()),
    checkAll: () => checkAllPermissions({ systemPreferences, exec, platform }),
    computerControlGranted: () => Boolean(platform === 'darwin' && checkAccessibility({ systemPreferences, platform }).granted && automationTargets.systemEvents.granted),
    close: () => { if (win && !win.isDestroyed()) win.close(); },
  };
}

module.exports = {
  SETTINGS_URLS,
  PERMISSIONS_META,
  macPermissionsMenuItem,
  checkAccessibility,
  checkMicrophone,
  checkScreenRecording,
  checkAutomation,
  checkAllPermissions,
  openMacSettings,
  requestPermission,
  requestAutomationTarget,
  AUTOMATION_TARGETS,
  listMacWindows,
  moveMacWindow,
  focusMacWindow,
  closeMacApp,
  createMacPermissionsWindow,
};

