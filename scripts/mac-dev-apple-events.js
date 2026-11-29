'use strict';

// Electron's development bundle declares no NSAppleEventsUsageDescription, so macOS refuses the
// Apple Events Capri sends from `npm start` without ever showing its prompt (error -1743). That
// is what made the Deezer permission look impossible to request. This adds the declaration to the
// local Electron.app and re-signs it ad hoc, because editing Info.plist breaks its signature.
//
// The new signature changes the app's identity for the macOS Keychain: the next launch asks once
// for access to "Electron Safe Storage" (a cancelled dialog logs `keychain_password_mac ... -128`).
// To go back to the untouched bundle: `rm -rf node_modules/electron/dist && node node_modules/electron/install.js`.
// The packaged application (`npm run dist:mac`) needs none of this: its Info.plist declares the
// usage and its entitlement is in build/entitlements.mac.plist.

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const DESCRIPTION = 'Capri reads the playback state of music apps you already opened, and controls the windows you ask it to.';
const bundle = path.join(__dirname, '..', 'node_modules', 'electron', 'dist', 'Electron.app');
const plist = path.join(bundle, 'Contents', 'Info.plist');
const backup = path.join(path.dirname(bundle), 'Electron.Info.plist.capri-backup');

function run(command, args) {
  return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
}

if (process.platform !== 'darwin') {
  console.log('Ce script ne concerne que macOS.');
  process.exit(0);
}

if (!fs.existsSync(plist)) {
  console.error(`Electron est introuvable : ${bundle}`);
  process.exit(1);
}

if (fs.readFileSync(plist, 'latin1').includes('NSAppleEventsUsageDescription')) {
  console.log('Le bundle de développement déclare déjà NSAppleEventsUsageDescription.');
  process.exit(0);
}

if (!fs.existsSync(backup)) fs.copyFileSync(plist, backup);
run('/usr/libexec/PlistBuddy', ['-c', `Add :NSAppleEventsUsageDescription string ${DESCRIPTION}`, plist]);
run('codesign', ['--force', '--deep', '--sign', '-', bundle]);

console.log('Electron.app peut maintenant demander l’accès Automatisation à macOS.');
console.log(`Info.plist d’origine conservé : ${backup}`);
