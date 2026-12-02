'use strict';

// Voice timbre settings, validated once for the hub IPC and reused by its
// tests. The renderer applies the same limits in speech.js; values outside a
// range are clamped instead of failing a whole save.

const LIMITS = Object.freeze({
  voicePitch: Object.freeze({ min: 0.6, max: 1.6, step: 0.05 }),
  ttsRate: Object.freeze({ min: 0.5, max: 2, step: 0.05 }),
  voiceRobot: Object.freeze({ min: 0, max: 1, step: 0.05 }),
  voiceGlitch: Object.freeze({ min: 0, max: 1, step: 0.05 }),
});
const SWITCHES = Object.freeze(['voiceEffects', 'voiceLayers']);

function normalizeVoicePatch(patch = {}) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return {};
  const next = {};
  for (const [key, limits] of Object.entries(LIMITS)) {
    if (!Object.hasOwn(patch, key)) continue;
    const number = Number(patch[key]);
    if (!Number.isFinite(number)) continue;
    const clamped = Math.min(limits.max, Math.max(limits.min, number));
    next[key] = Number((Math.round(clamped / limits.step) * limits.step).toFixed(2));
  }
  for (const key of SWITCHES) {
    if (Object.hasOwn(patch, key) && typeof patch[key] === 'boolean') next[key] = patch[key];
  }
  return next;
}

module.exports = { LIMITS, SWITCHES, normalizeVoicePatch };
