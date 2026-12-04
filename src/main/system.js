'use strict';

// What her chat can do to your PC itself (Windows): open one of its settings, say what's left of
// its battery's charge, disk and memory and what its IP is, set its sound, start a snip, get its
// windows out of the way or side by side, switch it dark or light, and lock it, put it to sleep,
// shut it down or restart it (those only after your click in her chat). Keeping it in shape is in
// unkeep.js, its sound and devices in devices.js, your windows' routines in setups.js.

const fs = require('node:fs');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { shell, screen } = require('electron');

const { refusedResult } = require('./refusals');
const { createJobRegistry } = require('./job-cancel');
const apps = require('./apps');
const upkeep = require('./unkeep');
const devices = require('./devices');
const setups = require('./setups');

const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';

// The PC-care jobs running right now. The global stop cancels them all (main.js): a job that has
// not finished is interrupted between two steps, and stays cancelled.
const jobs = createJobRegistry();

// What a stopped user may not have Capri do: anything that changes something. Reading still
// answers (what weighs on it, room to make, what starts with Windows, the network): it changes
// nothing, and it is often why she was stopped in the first place.
const CHANGES = new Set([
  'clean', 'trash', 'setStartup', 'updateAll', 'trashDuplicates', 'useOutput', 'mic', 'radio',
  'eject', 'brightness', 'gameBar', 'rescue', 'toScreen', 'remember', 'launchSetup', 'gameMode',
  'gameClose', 'snip', 'tidy', 'arrange', 'theme', 'power', 'volume',
]);

// The ones that run for a while: they hold a token, and the stop ends them between two steps.
const LONG = new Set(['clean', 'updateAll', 'trashDuplicates', 'launchSetup', 'rescue', 'gameMode']);

// What the journal says the job touched: a short label, never a path or a file name from the disk.
const LABELS = Object.freeze({
  clean: 'nettoyage',
  trash: 'corbeille',
  setStartup: 'démarrage',
  updateAll: 'mises à jour',
  trashDuplicates: 'doublons',
  useOutput: 'sortie audio',
  mic: 'micro',
  radio: 'radio',
  eject: 'usb',
  brightness: 'luminosité',
  gameBar: 'game bar',
  rescue: 'fenêtres',
  toScreen: 'fenêtre',
  remember: 'setups',
  launchSetup: 'setups',
  gameMode: 'mode jeu',
  gameClose: 'mode jeu',
  snip: 'capture',
  tidy: 'fenêtres',
  arrange: 'fenêtre',
  theme: 'thème',
  power: 'alimentation',
  volume: 'volume',
});

const labelOf = (req) => LABELS[req?.action] || String(req?.action || 'pc').slice(0, 20);

// A PC-care refusal: the guard's own sentences (refusals.js), and one line in the action journal —
// what she touched, never what she read.
function refuse(options, req, reason, outcome = 'refused') {
  try {
    options.journal?.({ kind: 'system', origin: 'care', target: labelOf(req), outcome, reason });
  } catch {
    // the journal is diagnostic: it never keeps an action from answering
  }
  return refusedResult(reason, options.lang);
}

// Her words for them -> Windows' own settings pages (ms-settings:)
const SETTINGS = {
  bluetooth: 'bluetooth',
  sound: 'sound',
  wifi: 'network-wifi',
  network: 'network-status',
  update: 'windowsupdate',
  display: 'display',
  notifications: 'notifications',
  mouse: 'mousetouchpad',
  power: 'powersleep',
  battery: 'batterysaver',
  gaming: 'gaming-gamedvr',
  background: 'personalization-background',
  storage: 'storagesense',
};

const run = (file, args) => new Promise((resolve) => {
  execFile(file, args, {
    windowsHide: true,
    timeout: 15000,
  }, (err) => resolve(!err));
});

const output = (file, args) => new Promise((resolve) => {
  execFile(file, args, {
    windowsHide: true,
    timeout: 15000,
    encoding: 'utf8',
  }, (err, stdout) => resolve(err ? '' : stdout));
});

// Open the appropriate system settings on each platform. A page with no adapter here is refused by
// name (her chat says the shared sentence) instead of a silent `false`.
async function settings(page, { lang = 'fr' } = {}) {
  if (WIN && SETTINGS[page]) {
    await shell.openExternal(`ms-settings:${SETTINGS[page]}`);
    return { ok: true };
  }

  const macSettings = {
    bluetooth: 'x-apple.systempreferences:com.apple.BluetoothSettings',
    sound: 'x-apple.systempreferences:com.apple.Sound-Settings.extension',
    network: 'x-apple.systempreferences:com.apple.Network-Settings.extension',
    display: 'x-apple.systempreferences:com.apple.Displays-Settings.extension',
    notifications: 'x-apple.systempreferences:com.apple.Notifications-Settings.extension',
    mouse: 'x-apple.systempreferences:com.apple.Mouse-Settings.extension',
    power: 'x-apple.systempreferences:com.apple.Battery-Settings.extension',
    battery: 'x-apple.systempreferences:com.apple.Battery-Settings.extension',
    background: 'x-apple.systempreferences:com.apple.Wallpaper-Settings.extension',
  };

  if (MAC && macSettings[page]) {
    await shell.openExternal(macSettings[page]);
    return { ok: true };
  }

  if (process.platform === 'linux') {
    const linuxSettings = {
      sound: 'pavucontrol',
      network: 'nm-connection-editor',
      bluetooth: 'blueman-manager',
    };

    if (linuxSettings[page]) {
      return (await run(linuxSettings[page], [])) ? { ok: true } : refusedResult('helper-failed', lang);
    }
  }

  return refusedResult('unsupported-platform', lang);
}

// Battery, disk, RAM and local IP information.
async function info(what) {
  if (what === 'battery') {
    const out = WIN
      && await apps.powershell(
        'Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining, BatteryStatus | ConvertTo-Json -Compress'
      ).catch(() => '');

    if (!out) return { none: true };

    try {
      const b = JSON.parse(out);

      return {
        percent: b.EstimatedChargeRemaining,
        charging: [2, 3, 6, 7, 8, 9].includes(b.BatteryStatus),
      };
    } catch {
      return { none: true };
    }
  }

  if (what === 'disk') {
    const drive = WIN
      ? `${process.env.SystemDrive || 'C:'}\\`
      : os.homedir();

    try {
      const s = fs.statfsSync(drive);

      return {
        drive: WIN ? drive.slice(0, 2) : drive,
        free: s.bavail * s.bsize,
        total: s.blocks * s.bsize,
      };
    } catch {
      return null;
    }
  }

  if (what === 'ram') {
    return {
      total: os.totalmem(),
      used: os.totalmem() - os.freemem(),
    };
  }

  if (what === 'ip') {
    const local = Object.entries(os.networkInterfaces())
      .filter(([name]) => !/virtual|vethernet|vmware|loopback|vbox|wsl|hyper-v/i.test(name))
      .flatMap(([, list]) => list || [])
      .find((a) =>
        a.family === 'IPv4'
        && !a.internal
        && !a.address.startsWith('169.254.')
      );

    return { ip: local?.address || null };
  }

  return null;
}

// Windows Core Audio interfaces.
const AUDIO = `Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

[Guid("5CDF2C82-841E-4546-9722-0CF74078229A"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioEndpointVolume {
    int f(); int g(); int h(); int i();
    int SetMasterVolumeLevelScalar(float level, Guid context);
    int j();
    int GetMasterVolumeLevelScalar(out float level);
    int k(); int l(); int m(); int n();
    int SetMute([MarshalAs(UnmanagedType.Bool)] bool mute, Guid context);
    int GetMute(out bool mute);
}

[Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice {
    int Activate(ref Guid id, int ctx, int p, out IAudioEndpointVolume volume);
}

[Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator {
    int f();
    int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class DeviceEnumerator { }

public static class CapriAudio {
    static IAudioEndpointVolume Volume() {
        IMMDevice device;
        Marshal.ThrowExceptionForHR(
            ((IMMDeviceEnumerator)new DeviceEnumerator()).GetDefaultAudioEndpoint(0, 1, out device)
        );

        IAudioEndpointVolume volume;
        var id = typeof(IAudioEndpointVolume).GUID;

        Marshal.ThrowExceptionForHR(device.Activate(ref id, 23, 0, out volume));
        return volume;
    }

    public static int Level {
        get {
            float v;
            Marshal.ThrowExceptionForHR(Volume().GetMasterVolumeLevelScalar(out v));
            return (int)Math.Round(v * 100);
        }
    }

    public static void Set(int level) {
        Marshal.ThrowExceptionForHR(
            Volume().SetMasterVolumeLevelScalar(level / 100f, Guid.Empty)
        );
    }

    public static void Mute(bool mute) {
        Marshal.ThrowExceptionForHR(Volume().SetMute(mute, Guid.Empty));
    }
}
"@
`;

// { level } (0 to 100, unmuted too), { mute: true | false }, or neither: current level.
async function volume({ level = null, mute = null } = {}) {
  if (MAC) {
    if (Number.isFinite(level)) {
      const value = Math.round(Math.min(100, Math.max(0, level)));

      const ok = await run('osascript', [
        '-e',
        `set volume output volume ${value}`,
      ]);

      return ok ? { level: value } : null;
    }

    if (mute === true || mute === false) {
      const ok = await run('osascript', [
        '-e',
        `set volume output muted ${mute ? 'true' : 'false'}`,
      ]);

      return ok ? { level: null } : null;
    }

    const out = await output('osascript', [
      '-e',
      'output volume of (get volume settings)',
    ]);

    const now = Number.parseInt(out, 10);

    return Number.isFinite(now) ? { level: now } : null;
  }

  if (!WIN) return null;

  let line = '';

  if (Number.isFinite(level)) {
    const value = Math.round(Math.min(100, Math.max(0, level)));

    line = `[CapriAudio]::Set(${value}); [CapriAudio]::Mute($false); `;
  } else if (typeof mute === 'boolean') {
    line = `[CapriAudio]::Mute($${mute}); `;
  }

  const out = await apps.powershell(
    `${AUDIO}${line}[CapriAudio]::Level`
  ).catch(() => null);

  const now = Number.parseInt(out, 10);

  return Number.isFinite(now) ? { level: now } : null;
}

// Screenshot / snipping tool.
async function snip({ lang = 'fr' } = {}) {
  if (WIN) {
    await shell.openExternal('ms-screenclip:');
    return { ok: true };
  }

  if (MAC) {
    return (await run('screencapture', ['-i', '-c'])) ? { ok: true } : refusedResult('helper-failed', lang);
  }

  return (await run('gnome-screenshot', ['-a'])) ? { ok: true } : refusedResult('unsupported-platform', lang);
}

// Minimize or restore every window. Windows' own UndoMinimizeAll is the inverse of the minimize,
// so either way hands back the way to the other.
async function tidy(back = false, { lang = 'fr', win = WIN, powershell = apps.powershell } = {}) {
  if (!win) return refusedResult('unsupported-platform', lang);

  const ok = await powershell(
    `(New-Object -ComObject Shell.Application).${back ? 'UndoMinimizeALL' : 'MinimizeAll'}()`
  ).then(() => true, () => false);
  if (!ok) return refusedResult('helper-failed', lang);
  return {
    ok: true,
    back: Boolean(back),
    undo: () => tidy(!back, { lang, win, powershell }).then((r) => r.ok === true, () => false),
    undoLabel: back ? 'fenêtres réduites' : 'fenêtres restaurées',
  };
}

// Moves an application's main window and reports where it was, so the placement
// can be undone. Everything happens in the helper: reading the old rectangle and
// setting the new one must not race with another move.
const PLACE = 'Add-Type -TypeDefinition \''
  + 'using System; using System.Runtime.InteropServices; '
  + 'public static class CapriPlace { '
  + '[StructLayout(LayoutKind.Sequential)] public struct RECT { public int Left, Top, Right, Bottom; } '
  + '[DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v); '
  + '[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd); '
  + '[DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint flags); '
  + '[DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r); '
  + 'public static string Move(IntPtr hwnd, int x, int y, int w, int h, int ex, int ey, int ew, int eh) { '
  + 'RECT r; if (!GetWindowRect(hwnd, out r)) return "none"; '
  + 'int cw = r.Right - r.Left, ch = r.Bottom - r.Top; '
  + 'if (ex >= 0 && (Math.Abs(r.Left - ex) > 3 || Math.Abs(r.Top - ey) > 3 || Math.Abs(cw - ew) > 3 || Math.Abs(ch - eh) > 3)) return "moved"; '
  + 'if (!SetWindowPos(hwnd, IntPtr.Zero, x, y, w, h, 0x0040)) return "denied"; '
  + 'return "ok " + r.Left + " " + r.Top + " " + cw + " " + ch; } }\'; ';

// `expect` (where Capri left the window): the move is refused if it is no longer
// there, so an undo never drags back a window the user moved in the meantime.
function placeScript(ids, rect, expect = null) {
  const box = (r) => [r.x, r.y, r.w, r.h].map((n) => Math.round(Number(n))).join(', ');
  return PLACE + '[void][CapriPlace]::SetProcessDpiAwarenessContext([IntPtr](-4)); '
    + `$h = (Get-Process -Id ${ids.join(',')} -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1).MainWindowHandle; `
    + 'if (-not $h) { "none"; exit }; '
    + `[void][CapriPlace]::ShowWindow($h, 9); [CapriPlace]::Move($h, ${box(rect)}, ${expect ? box(expect) : '-1, -1, -1, -1'})`;
}

// Arrange an application on the left or right half of the selected screen. `undo`
// closes over the rectangle the window had before, read by the same call that moved it.
async function arrange(name, side, display, {
  win = WIN, find = apps.find, powershell = apps.powershell, screen: sc = screen,
} = {}) {
  if (!win || !['left', 'right'].includes(side)) return null;

  const app = await find(name).catch(() => null);

  if (!app?.ids?.length) {
    return { found: false };
  }

  const work = sc.dipToScreenRect(null, display.workArea);
  const edge = Math.round(7 * display.scaleFactor);
  const half = Math.floor(work.width / 2);
  const x = (side === 'left' ? work.x : work.x + half) - edge;
  const placed = { x, y: work.y, w: half + edge * 2, h: work.height + edge };
  const out = (await powershell(placeScript(app.ids, placed)).catch(() => '')).trim().split(/\s+/);

  if (out[0] !== 'ok') return { found: false, name: app.name };

  const previous = { x: Number(out[1]), y: Number(out[2]), w: Number(out[3]), h: Number(out[4]) };
  const undo = [previous.x, previous.y, previous.w, previous.h].every(Number.isFinite)
    ? () => powershell(placeScript(app.ids, previous, placed)).then((r) => r.trim().startsWith('ok'), () => false)
    : null;

  return { found: true, name: app.name, ...(undo ? { undo } : {}) };
}

// Windows dark/light theme. The theme in use is read first, so switching it can be put back.
async function theme(dark, { lang = 'fr', win = WIN, powershell = apps.powershell } = {}) {
  if (!win) return refusedResult('unsupported-platform', lang);

  const v = dark ? 0 : 1;
  const key = '$k = "HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize"; ';
  const was = Number.parseInt(
    (await powershell(`${key}(Get-ItemProperty -Path $k -Name AppsUseLightTheme -ErrorAction SilentlyContinue).AppsUseLightTheme`)
      .catch(() => '')).trim(),
    10,
  );

  const ok = await powershell(
    key
    + `Set-ItemProperty -Path $k -Name AppsUseLightTheme -Value ${v} -Type DWord; `
    + `Set-ItemProperty -Path $k -Name SystemUsesLightTheme -Value ${v} -Type DWord; `
    + 'Add-Type -Namespace Capri -Name Msg -MemberDefinition \'[DllImport("user32.dll", CharSet = CharSet.Unicode)] '
    + 'public static extern IntPtr SendMessageTimeout(IntPtr h, uint m, UIntPtr w, string l, uint f, uint t, out UIntPtr r);\'; '
    + '$r = [UIntPtr]::Zero; [void][Capri.Msg]::SendMessageTimeout([IntPtr]0xffff, 0x1A, [UIntPtr]::Zero, "ImmersiveColorSet", 2, 3000, [ref]$r)'
  ).then(() => true, () => false);
  if (!ok) return refusedResult('helper-failed', lang);

  return {
    ok: true,
    dark: Boolean(dark),
    // (0 is the dark theme in this key, 1 the light one)
    ...(Number.isFinite(was) ? {
      undo: () => theme(was === 0, { lang, win, powershell }).then((r) => r.ok === true, () => false),
      undoLabel: was === 0 ? 'thème sombre' : 'thème clair',
    } : {}),
  };
}

// Lock, sleep, shutdown or restart. Each one answers done or refused: a shutdown Windows did not
// accept (a policy, a helper that did not start) is said, never shown as scheduled.
async function power(action, seconds = 60, { lang = 'fr' } = {}) {
  if (!WIN) return refusedResult('unsupported-platform', lang);

  const s = String(
    Math.round(Math.min(315360000, Math.max(0, seconds)))
  );
  const done = async (promise) => ((await promise) ? { ok: true } : refusedResult('helper-failed', lang));

  if (action === 'lock') {
    return done(run('rundll32.exe', ['user32.dll,LockWorkStation']));
  }

  if (action === 'sleep') {
    return done(apps.powershell(
      'Add-Type -AssemblyName System.Windows.Forms; '
      + '[void][System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false)'
    ).then(() => true, () => false));
  }

  if (action === 'shutdown') {
    return done(run('shutdown.exe', ['/s', '/t', s]));
  }

  if (action === 'restart') {
    return done(run('shutdown.exe', ['/r', '/t', s]));
  }

  if (action === 'cancel') {
    return done(run('shutdown.exe', ['/a']));
  }

  return refusedResult('invalid', lang);
}

// Summarize duplicate files for Capri's chat.
const shortly = (groups) => ({
  copies: groups.reduce(
    (n, g) => n + g.files.length - 1,
    0
  ),
  wasted: groups.reduce(
    (n, g) => n + g.size * (g.files.length - 1),
    0
  ),
  first: groups[0]?.files[1] || null,
});

// Numeric validation helper.
const num = (v) => (
  Number.isFinite(v) ? v : null
);

// Supported locations for file operations.
const WHERE = new Set([
  'pictures',
  'videos',
  'downloads',
  'documents',
  'desktop',
]);

// What this platform can really do. A missing adapter is a refusal the user can read, never a
// silent `false` that her chat would have to guess at.
const WINDOWS_ONLY = new Set(['tidy', 'theme', 'power', 'arrange']);

function supported(action) {
  if (WINDOWS_ONLY.has(action)) return WIN;
  if (action === 'volume') return WIN || MAC;
  return true;
}

// Main entry point from her chat (main.js).
// progress(p) reports long-running operations to the renderer, lang picks the refusal's language,
// stopped is the guard's global stop, journal writes the one line an action leaves behind.
//
// A long job (clean, updates, duplicates, a setup, game mode) holds a cancellation token: the stop
// cancels it between two steps and the answer is the shared `stopped` sentence, never a success.
async function act(req = {}, options = {}) {
  const opts = {
    display: options.display,
    progress: typeof options.progress === 'function' ? options.progress : () => {},
    lang: options.lang || 'fr',
    stopped: options.stopped === true,
    journal: typeof options.journal === 'function' ? options.journal : null,
  };
  if (!supported(req.action)) {
    try {
      opts.journal?.({ kind: 'system', origin: 'care', target: labelOf(req), outcome: 'refused', reason: 'unsupported-platform' });
    } catch {}
    return refusedResult('unsupported-platform', opts.lang);
  }
  if (opts.stopped && CHANGES.has(req.action)) return refuse(opts, req, 'stopped');

  const job = LONG.has(req.action) ? jobs.begin() : null;
  try {
    const result = await runAction(req, { ...opts, token: job });
    if (job?.cancelled) return refuse(opts, req, 'stopped', 'cancelled');
    return result;
  } finally {
    if (job) jobs.end(job);
  }
}

// The actions themselves: each one answers with its own shape (or a refusal from refusals.js).
function runAction(req, { display, progress, lang, token }) {
  const where = WHERE.has(req.where)
    ? req.where
    : 'pictures';

  switch (req.action) {

    // ==========================================
    // PC MAINTENANCE (unkeep.js)
    // ==========================================

    case 'heavy':
      return upkeep.heavy();

    case 'space':
      return upkeep.space();

    case 'clean':
      return upkeep.clean({ token });

    case 'trash':
      return upkeep.trash(String(req.path || ''), { lang });

    case 'startup':
      return upkeep.startup();

    case 'setStartup':
      return upkeep.setStartup(
        String(req.name || ''),
        Boolean(req.on),
        { lang }
      );

    case 'updates':
      return upkeep.updates();

    case 'updateAll':
      return upkeep.updateAll(
        (p) => progress({
          kind: 'update',
          ...p,
        }),
        { token }
      );

    case 'duplicates':
      return upkeep.duplicates(
        where,
        (p) => progress({
          kind: 'duplicates',
          ...p,
        }),
        { token }
      ).then(shortly);

    case 'trashDuplicates':
      return upkeep.trashDuplicates(where, { token });

    case 'internet':
      return upkeep.internet();


    // ==========================================
    // SOUND AND DEVICES (devices.js)
    // ==========================================

    case 'outputs':
      return devices.outputs();

    case 'useOutput':
      return devices.useOutput(
        String(req.id || ''),
        { lang }
      );

    case 'mic':
      return devices.mic(
        typeof req.mute === 'boolean'
          ? req.mute
          : null,
        { lang }
      );

    case 'radio':
      return devices.radio(
        req.kind === 'wifi' ? 'wifi' : 'bluetooth',
        typeof req.on === 'boolean'
          ? req.on
          : null,
        { lang }
      );

    case 'usb':
      return devices.usbDrives();

    case 'eject':
      return devices.eject(
        String(req.letter || ''),
        { lang }
      );

    case 'brightness':
      return devices.brightness({
        level: num(req.level),
        by: num(req.by),
      }, { lang });

    case 'gameBar':
      return devices.gameBar(
        req.what === 'record' ? 'record' : 'clip',
        { lang }
      );


    // ==========================================
    // WINDOWS AND SAVED SETUPS (setups.js)
    // ==========================================

    case 'rescue':
      return setups.rescue(display, { token });

    case 'toScreen':
      return setups.toScreen(
        String(req.name || '').slice(0, 80),
        Number.isInteger(req.index) ? req.index : null,
        { lang }
      );

    case 'remember':
      return volume().then((v) =>
        setups.remember(
          String(req.name || ''),
          v?.level ?? null
        )
      );

    case 'launchSetup':
      return setups.launchSetup(
        String(req.name || ''),
        { lang, token }
      ).then(async (r) => {
        if (Number.isFinite(r.volume)) {
          await volume({
            level: r.volume,
          });
        }

        return r;
      });

    case 'setups':
      return {
        names: setups.setupNames(),
      };

    case 'gameMode':
      return setups.gameMode(
        Boolean(req.on),
        { token }
      );

    case 'gameClose':
      return setups.setGameClose(
        Array.isArray(req.apps) ? req.apps : []
      );


    // ==========================================
    // SYSTEM SETTINGS
    // ==========================================

    case 'settings':
      return settings(
        String(req.page),
        { lang }
      );

    case 'info':
      return info(
        String(req.what)
      );

    case 'volume':
      return volume({
        level: Number.isFinite(req.level)
          ? req.level
          : null,
        mute: typeof req.mute === 'boolean'
          ? req.mute
          : null,
      });

    case 'snip':
      return snip({ lang });

    case 'tidy':
      return tidy(
        Boolean(req.back),
        { lang }
      );

    case 'arrange':
      return arrange(
        String(req.name || '').slice(0, 80),
        req.side,
        display
      );

    case 'theme':
      return theme(
        Boolean(req.dark),
        { lang }
      );

    case 'power':
      return power(
        String(req.what),
        Number(req.seconds) || 0,
        { lang }
      );

    default:
      return null;
  }
}

// The global stop (main.js): every PC-care job running now is cancelled between two steps. Returns
// how many were actually stopped, so the tray can say whether anything was interrupted.
function cancelJobs(reason = 'stopped') {
  return jobs.cancelAll(reason);
}

// A long job started outside her chat (the main menu's "remove everything she installed") gets the
// same token as the ones act() opens, so the one global stop reaches it too.
function beginJob() {
  return jobs.begin();
}

function endJob(token) {
  return jobs.end(token);
}

module.exports = {
  act, runAction, arrange, tidy, theme, cancelJobs, beginJob, endJob, CHANGES, LONG, LABELS, SETTINGS,
};
