'use strict';

// Browser-tab actions are deliberately separate from window/process closing. Each platform
// adapter must identify the frontmost browser and verify the active URL both before and after.
const path = require('node:path');
const cp = require('node:child_process');
const { refusal } = require('./refusals');

const WINDOWS_SCRIPT = path.join(__dirname, 'browser-tab-close.ps1').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
const MAC_BROWSERS = {
  safari: { app: 'Safari', bundle: 'com.apple.Safari', tab: 'current tab' },
  chrome: { app: 'Google Chrome', bundle: 'com.google.Chrome', tab: 'active tab' },
  edge: { app: 'Microsoft Edge', bundle: 'com.microsoft.edgemac', tab: 'active tab' },
};
const WINDOWS_BROWSERS = { chrome: 'chrome', edge: 'msedge', firefox: 'firefox' };

// The media tab is usually not the frontmost one, so it gets its own adapter: it finds the tab
// that really holds the address (across every window), closes that one, then re-reads the whole
// tab list to prove the address is gone. A browser/OS pair that cannot be read back this way
// advertises no adapter at all, rather than pressing Ctrl+W on whatever happens to be in front.
const MEDIA_BROWSERS = Object.freeze({
  safari: Object.freeze({ app: 'Safari', kind: 'safari' }),
  chrome: Object.freeze({ app: 'Google Chrome', kind: 'chromium' }),
  edge: Object.freeze({ app: 'Microsoft Edge', kind: 'chromium' }),
  brave: Object.freeze({ app: 'Brave Browser', kind: 'chromium' }),
  vivaldi: Object.freeze({ app: 'Vivaldi', kind: 'chromium' }),
});
const MEDIA_ALIASES = Object.freeze({
  safari: 'safari',
  'google chrome': 'chrome', chrome: 'chrome', 'chrome.exe': 'chrome',
  'microsoft edge': 'edge', msedge: 'edge', edge: 'edge', 'msedge.exe': 'edge',
  'brave browser': 'brave', brave: 'brave',
  vivaldi: 'vivaldi',
});
const WINDOWS_MEDIA_BROWSERS = Object.freeze({ chrome: 'chrome', edge: 'msedge' });
const MEDIA_TAB_LIMIT = 200;
const AI_HOSTS = Object.freeze({
  chatgpt: ['chatgpt.com', 'chat.openai.com'], claude: ['claude.ai'], codex: ['chatgpt.com', 'platform.openai.com'],
  gemini: ['gemini.google.com'], copilot: ['copilot.microsoft.com', 'bing.com'], perplexity: ['perplexity.ai'],
  deepseek: ['deepseek.com'], grok: ['grok.com', 'x.com'], lechat: ['mistral.ai'],
  characterai: ['character.ai'], metaai: ['meta.ai'],
});

function browserKey(value) {
  const app = String(value || '').toLowerCase();
  if (/safari/.test(app)) return 'safari';
  if (/msedge|microsoft edge|edge/.test(app)) return 'edge';
  if (/firefox|mozilla/.test(app)) return 'firefox';
  if (/google chrome|chrome/.test(app)) return 'chrome';
  return null;
}

function mediaBrowserKey(value) {
  return MEDIA_ALIASES[String(value || '').trim().toLowerCase()] || null;
}

function browserCloseCapability(platform, app) {
  const key = browserKey(app);
  if (platform === 'darwin' && key && MAC_BROWSERS[key]) {
    return { available: true, browser: key, mechanism: 'AppleScript+Automation permission', reason: null };
  }
  if (platform === 'win32' && key && WINDOWS_BROWSERS[key]) {
    return { available: true, browser: key, mechanism: 'Windows UI Automation + verified Ctrl+W', reason: null };
  }
  return {
    available: false,
    browser: key,
    mechanism: null,
    reason: platform === 'linux'
      ? 'Linux: aucun adaptateur sûr ne peut vérifier l’URL active sans interface de débogage du navigateur.'
      : key === 'firefox' && platform === 'darwin'
        ? 'Firefox macOS ne fournit pas ici d’interface officielle de contrôle des onglets.'
        : `La fermeture vérifiée des onglets n’est pas prise en charge pour ${key || 'ce navigateur'} sur ${platform}.`,
  };
}

function execFileAsync(execFile, file, args, options = {}) {
  return new Promise((resolve, reject) => execFile(file, args, {
    timeout: 7000, maxBuffer: 128 * 1024, windowsHide: true, ...options,
  }, (error, stdout, stderr) => {
    if (error) { error.stderr = String(stderr || ''); reject(error); }
    else resolve(String(stdout || '').trim());
  }));
}

function safeHttpUrl(value) {
  try {
    const url = new URL(String(value || ''));
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

function aiHostsFor(key) { return [...(AI_HOSTS[key] || [])]; }

// What a media tab's close really rests on, per platform. It is deliberately narrower than the
// AI-tab path: on macOS the whole tab list is read before and after, which is what makes closing
// "that tab, and only that tab" verifiable. Windows can only verify the foreground tab, so the
// address has to be the active one there.
function mediaCloseCapability(platform, value, lang = 'fr') {
  const key = mediaBrowserKey(value);
  if (platform === 'darwin' && key && MEDIA_BROWSERS[key]) {
    return {
      available: true,
      browser: key,
      app: MEDIA_BROWSERS[key].app,
      mechanism: 'AppleScript front-window + tab-list re-read',
      reason: null,
    };
  }
  if (platform === 'win32' && key && WINDOWS_MEDIA_BROWSERS[key]) {
    return {
      available: true,
      browser: key,
      app: MEDIA_BROWSERS[key].app,
      mechanism: 'Windows UI Automation on the foreground tab + tab-count re-read',
      reason: null,
    };
  }
  return {
    available: false,
    browser: key,
    app: key ? MEDIA_BROWSERS[key]?.app || null : null,
    mechanism: null,
    // The user-facing sentence is the shared refusal vocabulary, so this refusal reads like every
    // other one Capri gives; the detail after it names the pair that has no adapter.
    reason: refusal('unsupported-platform', lang),
    detail: platform === 'linux'
      ? 'Linux : un onglet de navigateur ne peut pas être refermé et vérifié sans interface de débogage.'
      : `Fermeture vérifiée des onglets média indisponible pour ${key || 'ce navigateur'} sur ${platform}.`,
  };
}

// The tab list of a browser, as AppleScript sees it: window index, tab index, address. Read once
// before closing and once after, so nothing is ever taken on trust.
const MEDIA_TAB_SCRIPT = (app) => `tell application "${app}"
  set out to ""
  set wi to 0
  repeat with w in windows
    set wi to wi + 1
    set ti to 0
    repeat with t in tabs of w
      set ti to ti + 1
      try
        set out to out & wi & "¦" & ti & "¦" & (URL of t) & linefeed
      end try
    end repeat
  end repeat
  return out
end tell`;

// Chromium browsers do not answer `close` on a tab (error -1708); their scripting dictionary
// removes a tab through `delete`. Safari closes its tabs directly.
function mediaCloseScript(key, windowIndex, tabIndex) {
  const target = MEDIA_BROWSERS[key];
  const verb = target.kind === 'safari'
    ? `close tab ${tabIndex} of window ${windowIndex}`
    : `delete tab ${tabIndex} of window ${windowIndex}`;
  return `tell application "${target.app}"\n  ${verb}\n  return "closed"\nend tell`;
}

function parseMediaTabs(output) {
  return String(output || '').split(/\r?\n/).flatMap((line) => {
    const [windowIndex, tabIndex, url] = line.split('¦');
    const windowNumber = Number(windowIndex);
    const tabNumber = Number(tabIndex);
    if (!Number.isInteger(windowNumber) || !Number.isInteger(tabNumber) || !url) return [];
    return [{ windowIndex: windowNumber, tabIndex: tabNumber, url: String(url) }];
  });
}

const defaultWait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function createBrowserTabCloser({
  platform = process.platform, execFile = cp.execFile, language = 'fr', wait = defaultWait,
} = {}) {
  // The shared refusal vocabulary is asked in the language the app is speaking; a static value
  // keeps every caller that does not pass one working.
  const languageOf = () => (typeof language === 'function' ? language() : language) || 'fr';

  async function close({ browser, app, url, hosts = [] } = {}) {
    const capability = browserCloseCapability(platform, browser || app);
    if (!capability.available) return { ok: false, status: 'unsupported', reason: capability.reason, capability };
    const expectedUrl = url ? safeHttpUrl(url) : null;
    const expectedHosts = Array.isArray(hosts) ? hosts.filter((host) => /^[a-z0-9.-]+$/i.test(host)) : [];
    if (!expectedUrl && !expectedHosts.length) return { ok: false, status: 'invalid_target', reason: 'Adresse ou domaine HTTP(S) cible manquant ou invalide.', capability };

    try {
      let output;
      if (platform === 'darwin') output = await closeMac({ execFile, browser: capability.browser, expectedUrl, expectedHosts });
      else output = await closeWindows({ execFile, browser: capability.browser, expectedUrl });
      if (output === 'closed') return { ok: true, status: 'closed', browser: capability.browser, url: expectedUrl || null, capability };
      const reasons = {
        'wrong-browser': 'Le navigateur ciblé n’est pas au premier plan.',
        'target-mismatch': 'L’onglet actif ne correspond plus à l’adresse demandée.',
        'not-verified': 'Le navigateur n’a pas confirmé que l’onglet ciblé a disparu.',
        'no-window': 'Aucune fenêtre de navigateur active.',
        'permission': 'Autorisation Automation/Accessibilité refusée ou requise.',
      };
      return { ok: false, status: output === 'permission' ? 'permission_required' : 'not_closed', reason: reasons[output] || 'La fermeture de l’onglet n’a pas pu être vérifiée.', capability };
    } catch (error) {
      const permission = /(-1743|-25211|not authorized|not permitted|access denied|permission)/i.test(`${error.message} ${error.stderr || ''}`);
      return { ok: false, status: permission ? 'permission_required' : 'error', reason: permission ? 'Autorisation Automation/Accessibilité requise pour contrôler le navigateur.' : String(error.message || error).slice(0, 300), capability };
    }
  }
  // Closing the tab that owns the music: the address is matched exactly, in every window; the tab
  // is closed by its own position, then the whole list is read again. Two tabs on the same address
  // are refused (which one is the player cannot be known), and a missing adapter is refused with
  // the shared sentence instead of a silent failure.
  async function closeMedia({ browser, app, url } = {}) {
    const capability = mediaCloseCapability(platform, browser || app, languageOf());
    if (!capability.available) {
      return {
        ok: false, status: 'unsupported', reason: capability.reason, detail: capability.detail || null, capability,
      };
    }
    const expectedUrl = safeHttpUrl(url);
    if (!expectedUrl) {
      return { ok: false, status: 'invalid_target', reason: 'Adresse HTTP(S) de l’onglet manquante ou invalide.', capability };
    }
    try {
      if (platform === 'darwin') {
        const output = await closeMacMediaTab({
          execFile, wait, browser: capability.browser, expectedUrl,
        });
        const reasons = {
          'target-mismatch': 'Cet onglet n’est plus ouvert : rien n’a été fermé.',
          ambiguous: 'Deux onglets ont la même adresse : Capri ne peut pas savoir lequel joue.',
          'not-verified': 'Le navigateur n’a pas confirmé que l’onglet a disparu.',
          permission: 'Autorisation Automation refusée ou requise pour contrôler le navigateur.',
          error: 'Le navigateur a refusé de fermer cet onglet.',
        };
        if (output === 'closed') {
          return {
            ok: true, status: 'closed', browser: capability.browser, url: expectedUrl, capability,
          };
        }
        return {
          ok: false,
          status: output === 'permission' ? 'permission_required' : output === 'ambiguous' ? 'ambiguous' : 'not_closed',
          reason: reasons[output] || 'La fermeture de l’onglet n’a pas pu être vérifiée.',
          capability,
        };
      }
      const output = await closeWindows({ execFile, browser: capability.browser, expectedUrl });
      if (output === 'closed') {
        return {
          ok: true, status: 'closed', browser: capability.browser, url: expectedUrl, capability,
        };
      }
      const reasons = {
        'wrong-browser': 'Le navigateur ciblé n’est pas au premier plan : active son onglet, puis réessaie.',
        'target-mismatch': 'Cet onglet n’est pas celui du premier plan : active-le, puis réessaie.',
        'not-verified': 'Le navigateur n’a pas confirmé que l’onglet a disparu.',
        permission: 'Autorisation Accessibilité refusée ou requise pour contrôler le navigateur.',
        'keys-held': 'Une touche est maintenue : rien n’a été fermé.',
      };
      return {
        ok: false,
        status: output === 'permission' ? 'permission_required' : 'not_closed',
        reason: reasons[output] || 'La fermeture de l’onglet n’a pas pu être vérifiée.',
        capability,
      };
    } catch (error) {
      const permission = /(-1743|-25211|not authorized|not permitted|access denied|permission)/i.test(`${error.message} ${error.stderr || ''}`);
      return {
        ok: false,
        status: permission ? 'permission_required' : 'error',
        reason: permission
          ? 'Autorisation Automation/Accessibilité requise pour contrôler le navigateur.'
          : String(error.message || error).slice(0, 300),
        capability,
      };
    }
  }

  return {
    close,
    closeMedia,
    capability: (app) => browserCloseCapability(platform, app),
    mediaCapability: (app) => mediaCloseCapability(platform, app, languageOf()),
  };
}

async function closeMacMediaTab({
  execFile, wait = defaultWait, browser, expectedUrl,
}) {
  const target = MEDIA_BROWSERS[browser];
  const listed = async () => parseMediaTabs(await execFileAsync(
    execFile, 'osascript', ['-e', MEDIA_TAB_SCRIPT(target.app)], { timeout: 10000 },
  ));
  const before = (await listed()).slice(0, MEDIA_TAB_LIMIT);
  const matches = before.filter((tab) => tab.url === expectedUrl);
  if (!matches.length) return 'target-mismatch';
  if (matches.length > 1) return 'ambiguous';
  const [tab] = matches;
  try {
    await execFileAsync(execFile, 'osascript', ['-e', mediaCloseScript(browser, tab.windowIndex, tab.tabIndex)], { timeout: 10000 });
  } catch (error) {
    return /(-1743|-25211|not authorized|not permitted|access denied)/i.test(`${error.message} ${error.stderr || ''}`)
      ? 'permission'
      : 'error';
  }
  await wait(450);
  let after;
  try {
    after = await listed();
  } catch {
    // A browser that cannot be read back has not proven anything.
    return 'not-verified';
  }
  return after.some((entry) => entry.url === expectedUrl) ? 'not-verified' : 'closed';
}

async function closeMac({ execFile, browser, expectedUrl, expectedHosts = [] }) {
  const target = MAC_BROWSERS[browser];
  const script = `on run argv\n` +
    `set expectedURL to item 1 of argv\n` +
    `set expectedHosts to {}\nif (count of argv) > 1 then set expectedHosts to items 2 thru -1 of argv\n` +
    `tell application "System Events" to set frontBundle to bundle identifier of first application process whose frontmost is true\n` +
    `if frontBundle is not "${target.bundle}" then return "wrong-browser"\n` +
    `tell application "${target.app}"\n` +
    `if (count of windows) is 0 then return "no-window"\n` +
    `set beforeURL to URL of ${target.tab} of front window\n` +
    `set beforeWindowCount to count of windows\nset beforeTabCount to count of tabs of front window\n` +
    `if expectedURL is not "" then\nif beforeURL is not expectedURL then return "target-mismatch"\n` +
    `else\nset hostMatch to false\nrepeat with targetHost in expectedHosts\nset h to contents of targetHost\nif beforeURL is "https://" & h or beforeURL is "http://" & h or beforeURL starts with "https://" & h & "/" or beforeURL starts with "http://" & h & "/" or beforeURL starts with "https://" & h & "?" or beforeURL starts with "http://" & h & "?" then set hostMatch to true\nend repeat\nif hostMatch is false then return "target-mismatch"\nend if\n` +
    `close ${target.tab} of front window\n` +
    `delay 0.35\n` +
    `try\nif (count of windows) < beforeWindowCount then return "closed"\n` +
    `if (count of windows) is 0 then return "closed"\n` +
    `if (count of tabs of front window) < beforeTabCount then return "closed"\n` +
    `end try\nreturn "not-verified"\nend tell\nend run`;
  const output = await execFileAsync(execFile, 'osascript', ['-e', script, '--', expectedUrl || '', ...expectedHosts], { timeout: 10000 });
  return output.split(/\r?\n/).at(-1).trim();
}

async function closeWindows({ execFile, browser, expectedUrl }) {
  const output = await execFileAsync(execFile, 'powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', WINDOWS_SCRIPT,
    '-Browser', WINDOWS_BROWSERS[browser], '-Url', expectedUrl,
  ], { timeout: 8000 });
  let result;
  try { result = JSON.parse(output); } catch { throw new Error('Réponse invalide de l’adaptateur Windows.'); }
  if (result.permission) return 'permission';
  return result.status || 'not-verified';
}

module.exports = {
  browserKey,
  browserCloseCapability,
  mediaBrowserKey,
  mediaCloseCapability,
  mediaCloseScript,
  parseMediaTabs,
  createBrowserTabCloser,
  safeHttpUrl,
  aiHostsFor,
};
