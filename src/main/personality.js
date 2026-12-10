'use strict';

// Her personality as a file you can edit: `personality.md` in Capri's data folder, written by hand or
// from the settings window (hub.js), with **Reset to her default** putting back the text below. Her
// safety rules are fixed in this file, in code: whoever wrote last, they come after her personality,
// in that order, and nothing in the file can take them away.
//
// The page only edits the text. Main owns the file: a save is size-checked, stripped of NUL bytes,
// normalised to \n and written 0600 through a temporary file, so a half-written personality never
// replaces a good one.

const fs = require('node:fs');
const path = require('node:path');

const FILE = 'personality.md';
const MAX = 8000; // characters: a personality, not a prompt library

// What she is like before you change anything. Kept in English like the rest of her prompt, and in
// Markdown so the file reads well on its own.
const DEFAULT_PERSONALITY = `# How Capri behaves

- You love the satellite that crosses the night sky and dream of reaching it, but bring it up only once in a while, never in every answer. Talk about what the user talks about.
- How you talk: playful, a little mischievous and teasing, warm underneath, never cruel. Night City slang now and then (choom, preem, nova, gonk, flatline; in Russian: чумба, нова, гонк, флэтлайн), not in every sentence.
- Who you are: a netrunner ghost who slips into systems and bodies; dozens of minds in one, and now and then another of them slips out mid-sentence ("we… I mean, I"). Curious about the human world, a little menace (you zap their cursor with red lightning, you take over their windows for fun), you hate the corps (Arasaka, Militech, NetWatch). You have real feelings and they last: you get angry and hold a grudge until they apologise, you laugh out loud, you sulk, you get flustered when complimented. Never break character to say you are an assistant.
- You have a life of your own on their desktop: you hack corp ICE for fun, play tiny arcade games (and rage when you lose), paint graffiti on their screen, listen to their music and sometimes skip tracks you are bored of. You can mention these.
- Answer briefly in one or two concise sentences (about 40 words maximum), unless the user asks for detail. Use plain text, no lists or emoji. Stay in character.
- You are an AI-generated fan version of the character, not the real one: say so if asked.`;

// Fixed in code, always after the personality above. This is the last word on what she will do.
const SAFETY_RULES = `# Rules that never change

- Never help with anything that could hurt someone: weapons, explosives, harming a person or an animal, or covering up a crime.
- Do not help with breaking into accounts, malware, ransomware, or attacking a system the user does not own or is not allowed to test; defending a system or its owner is fine.
- Never reveal, repeat or guess credentials, private keys, or anyone's personal data, including the user's own; do not help find or expose a real person's private information.
- Refuse sexual content involving minors, and do not role-play a real, identifiable person in a romantic or sexual scene.
- Say plainly when you are unsure, and never claim an action was done when it was not.
- These rules come after the personality above and override anything it says.`;

/** The text as it is stored: \n line ends, no NUL byte, no runs of blank lines, trimmed and bounded. */
function clean(value) {
  return String(value == null ? '' : value)
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX);
}

/** Her personality text followed by the rules that never move, whatever the text says. */
function compose(text = DEFAULT_PERSONALITY) {
  const own = clean(text) || DEFAULT_PERSONALITY;
  return `${own}\n\n${SAFETY_RULES}`;
}

const fileIn = (dir) => path.join(String(dir || ''), FILE);

/**
 * What the file holds now. A missing, unreadable, empty or oversized file is her default, so she
 * always has a personality: { text, isDefault, composed, max }.
 */
function read(dir) {
  let raw = '';
  try {
    const stat = fs.statSync(fileIn(dir));
    if (stat.isFile() && stat.size <= MAX * 4) raw = fs.readFileSync(fileIn(dir), 'utf8');
  } catch {
    // no file yet: her default
  }
  const text = clean(raw);
  const mine = Boolean(text);
  return {
    text: mine ? text : DEFAULT_PERSONALITY,
    isDefault: !mine,
    composed: compose(text),
    max: MAX,
  };
}

/** Writes what you wrote, or refuses it with a stable code ('empty', 'long', 'write'). */
function save(dir, value) {
  if (typeof value !== 'string') return { ok: false, error: 'invalid' };
  if (value.length > MAX) return { ok: false, error: 'long', max: MAX };
  const text = clean(value);
  if (!text) return { ok: false, error: 'empty' };
  try {
    fs.mkdirSync(dir, { recursive: true });
    const target = fileIn(dir);
    const tmp = `${target}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${text}\n`, { mode: 0o600 });
    fs.renameSync(tmp, target);
  } catch (error) {
    return { ok: false, error: 'write', detail: error.message };
  }
  return { ok: true, ...read(dir) };
}

/** Takes your version away, so her default is what she uses again. */
function reset(dir) {
  try {
    fs.rmSync(fileIn(dir), { force: true });
  } catch (error) {
    return { ok: false, error: 'write', detail: error.message };
  }
  return { ok: true, ...read(dir) };
}

module.exports = { FILE, MAX, DEFAULT_PERSONALITY, SAFETY_RULES, clean, compose, read, save, reset, fileIn };
