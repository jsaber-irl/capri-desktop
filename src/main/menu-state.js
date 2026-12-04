'use strict';

// Which menu entries have a real adapter on a given system. One table, because a checkbox that
// silently does nothing is worse than no entry at all: either the item is not shown, or it is
// shown disabled with the reason. A new item names its platform here before it can be shown.
const PLATFORM_FEATURES = Object.freeze({
  windowHands: Object.freeze(['win32']), // possess/move/type in other applications
  typingHands: Object.freeze(['win32']),
  musicAwareness: Object.freeze(['win32']), // knowing what the system player is playing
  tabClosing: Object.freeze(['win32']), // closing another assistant's browser page
  windowList: Object.freeze(['win32', 'darwin']), // listing windows to sit on one or stand on hands
  macPermissions: Object.freeze(['darwin']),
  deviceControl: Object.freeze(['win32']), // brightness, radio, output device
  mediaTabClose: Object.freeze(['win32', 'darwin']), // closing the browser tab that owns the media
});

// Unknown features read as unavailable: an item that forgot to declare itself cannot appear on a
// system where it might fail.
function platformAvailable(platform, feature) {
  const supported = PLATFORM_FEATURES[String(feature || '')];
  return Array.isArray(supported) && supported.includes(String(platform || ''));
}

function checkboxState(enabled, checked) {
  const available = Boolean(enabled);
  return { enabled: available, checked: available && Boolean(checked) };
}

// The same shape, with the platform deciding: an unsupported feature is disabled and unchecked,
// whatever was saved for it.
function platformCheckbox(platform, feature, checked) {
  return checkboxState(platformAvailable(platform, feature), checked);
}

module.exports = { checkboxState, platformAvailable, platformCheckbox, PLATFORM_FEATURES };
