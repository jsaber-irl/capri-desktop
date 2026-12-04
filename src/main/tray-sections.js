'use strict';

// The system tray menu, in the six sections the release notes name: AI, System, Interaction,
// Appearance, Personality and Tools. The caller passes one named array per section, so a feature
// has one obvious place to go and the shape can be read (and tested) without an Electron window.

const SECTION_ORDER = Object.freeze(['ai', 'system', 'interaction', 'appearance', 'personality', 'tools']);

// The label each section reads in labels.js, in every language she speaks.
const SECTION_LABELS = Object.freeze({
  ai: 'sectionAI',
  system: 'sectionSystem',
  interaction: 'sectionInteraction',
  appearance: 'sectionAppearance',
  personality: 'sectionPersonality',
  tools: 'sectionTools',
});

function usable(items) {
  return Array.isArray(items) ? items.filter((item) => item && typeof item === 'object') : [];
}

// One separator between blocks, and a section with nothing in it is left out rather than shown
// empty. An empty label falls back to the section's key so a missing translation is visible.
function trayTemplate({ t = {}, header = [], sections = {}, footer = [] } = {}) {
  const template = usable(header);
  for (const key of SECTION_ORDER) {
    const items = usable(sections[key]);
    if (!items.length) continue;
    const label = String(t[SECTION_LABELS[key]] || key);
    template.push({ type: 'separator' }, { label, submenu: items });
  }
  const tail = usable(footer);
  if (tail.length) template.push({ type: 'separator' }, ...tail);
  return template;
}

// What to show in place of a feature that does not exist here: a disabled line that says why,
// never a checkbox that fails silently.
function platformNote(label) {
  return { label: String(label || ''), enabled: false };
}

module.exports = { SECTION_ORDER, SECTION_LABELS, trayTemplate, platformNote };
