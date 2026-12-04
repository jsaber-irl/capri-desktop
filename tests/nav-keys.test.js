'use strict';

// The keyboard of her main menu (src/renderer/js/nav-keys.js): where an arrow, Home or End moves in
// a list, what Tab and Escape mean, and what Tab can reach. The DOM helpers are exercised on the
// smallest fake of an element that has listeners, attributes and a focus, because none of this needs
// a real window to be decided.
//   node --test tests/nav-keys.test.js

const test = require('node:test');
const assert = require('node:assert/strict');

const nav = require('../src/renderer/js/nav-keys.js');

const { stepIndex, tabTarget, escapeAction, isActivation, focusables, attachGroup, attachTrap } = nav;

// ---- a page just big enough for what the module touches ----

const FOCUSABLE_TAGS = new Set(['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY']);

function fakeNode(tag, attrs = {}) {
  const handlers = new Map();
  const el = {
    tagName: tag,
    attrs: new Map(Object.entries(attrs).map(([k, v]) => [k, String(v)])),
    children: [],
    parent: null,
    hidden: false,
    disabled: false,
    className: '',
    focused: false,
    tabIndex: attrs.tabindex === undefined ? 0 : Number(attrs.tabindex),
    getAttribute: (name) => (el.attrs.has(name) ? el.attrs.get(name) : null),
    setAttribute: (name, value) => el.attrs.set(name, String(value)),
    removeAttribute: (name) => el.attrs.delete(name),
    addEventListener: (type, fn) => {
      if (!handlers.has(type)) handlers.set(type, []);
      handlers.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const list = handlers.get(type) || [];
      const at = list.indexOf(fn);
      if (at >= 0) list.splice(at, 1);
    },
    listeners: (type) => handlers.get(type) || [],
    dispatch: (type, event = {}) => {
      const detail = {
        key: '',
        shiftKey: false,
        target: el,
        defaultPrevented: false,
        stopped: false,
        preventDefault() { detail.defaultPrevented = true; },
        stopPropagation() { detail.stopped = true; },
        ...event,
      };
      for (const fn of [...(handlers.get(type) || [])]) fn(detail);
      return detail;
    },
    focus() {
      el.focused = true;
      el.dispatch('focus');
    },
    closest: (selector) => closestFrom(el, selector),
    appendChild(child) {
      child.parent = el;
      el.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parent = el;
      const at = el.children.indexOf(ref);
      el.children.splice(at < 0 ? 0 : at, 0, child);
      return child;
    },
    remove() {
      if (!el.parent) return;
      el.parent.children = el.parent.children.filter((node) => node !== el);
      el.parent = null;
    },
    querySelectorAll: () => descendants(el),
    querySelector: () => descendants(el)[0] || null,
    get firstChild() { return el.children[0] || null; },
  };
  return el;
}

function closestFrom(node, selector) {
  const matches = (oc) => {
    if (selector === '[hidden]') return oc.hidden === true;
    if (selector === 'details:not([open])') return oc.tagName === 'DETAILS' && !oc.open;
    return false;
  };
  let current = node;
  while (current) {
    if (matches(current)) return current;
    current = current.parent;
  }
  return null;
}

// everything below a node that looks focusable, whatever selector is asked for (that is all the
// module ever asks)
function descendants(root) {
  const found = [];
  const walk = (node) => {
    for (const child of node.children) {
      if (FOCUSABLE_TAGS.has(child.tagName) || child.attrs.has('tabindex')) found.push(child);
      walk(child);
    }
  };
  walk(root);
  return found;
}

function fakeDoc() {
  const handlers = new Map();
  const body = fakeNode('BODY');
  const doc = {
    body,
    activeElement: body,
    createElement: (tag) => fakeNode(String(tag).toUpperCase()),
    addEventListener: (type, fn, capture) => {
      const key = `${type}:${capture ? 'capture' : 'bubble'}`;
      if (!handlers.has(key)) handlers.set(key, []);
      handlers.get(key).push(fn);
    },
    removeEventListener: (type, fn, capture) => {
      const key = `${type}:${capture ? 'capture' : 'bubble'}`;
      const list = handlers.get(key) || [];
      const at = list.indexOf(fn);
      if (at >= 0) list.splice(at, 1);
    },
    listenerCount: (type, capture = false) => (handlers.get(`${type}:${capture ? 'capture' : 'bubble'}`) || []).length,
    press: (event) => {
      const detail = { key: '', shiftKey: false, defaultPrevented: false, stopped: false, preventDefault() { detail.defaultPrevented = true; }, stopPropagation() { detail.stopped = true; }, ...event };
      for (const fn of [...(handlers.get('keydown:capture') || [])]) fn(detail);
      return detail;
    },
  };
  body.appendChild = ((original) => (child) => {
    const node = original(child);
    return node;
  })(body.appendChild);
  return doc;
}

const clearFocus = (nodes) => { for (const node of nodes) node.focused = false; };

// ---- where a key moves ----

test('arrows go round a list, Home and End go to its ends, and anything else stays put', () => {
  assert.equal(stepIndex(0, 3, 'ArrowRight'), 1);
  assert.equal(stepIndex(2, 3, 'ArrowRight'), 0, 'the last one goes back to the first');
  assert.equal(stepIndex(0, 3, 'ArrowLeft'), 2, 'and the first one to the last');
  assert.equal(stepIndex(1, 3, 'ArrowDown'), 2);
  assert.equal(stepIndex(1, 3, 'ArrowUp'), 0);
  assert.equal(stepIndex(1, 3, 'Home'), 0);
  assert.equal(stepIndex(1, 3, 'End'), 2);
  assert.equal(stepIndex(1, 3, 'Enter'), 1, 'Enter chooses, it does not move the focus');
  assert.equal(stepIndex(1, 3, 'Tab'), 1);
  assert.equal(stepIndex(0, 1, 'ArrowRight'), 0, 'one item: nowhere to go');
  assert.equal(stepIndex(5, 3, 'ArrowRight'), 0, 'an index from an older list is not trusted');
  assert.equal(stepIndex(-1, 3, 'ArrowRight'), 0, 'nothing focused yet: the first item');
  assert.equal(stepIndex(-1, 3, 'ArrowLeft'), 2, 'or the last one, going back');
  assert.equal(stepIndex(0, 0, 'ArrowRight'), -1, 'an empty list');
  assert.equal(stepIndex(0, NaN, 'ArrowRight'), -1);
});

test('a group laid out one way ignores the arrows of the other way, and loop can be turned off', () => {
  assert.equal(stepIndex(0, 3, 'ArrowDown', { orientation: 'horizontal' }), 0);
  assert.equal(stepIndex(0, 3, 'ArrowRight', { orientation: 'horizontal' }), 1);
  assert.equal(stepIndex(0, 3, 'ArrowRight', { orientation: 'vertical' }), 0);
  assert.equal(stepIndex(0, 3, 'ArrowDown', { orientation: 'vertical' }), 1);
  assert.equal(stepIndex(2, 3, 'ArrowRight', { loop: false }), 2);
  assert.equal(stepIndex(0, 3, 'ArrowLeft', { loop: false }), 0);
  assert.equal(stepIndex(1, 3, 'Home', { orientation: 'vertical' }), 0, 'Home is not an arrow');
});

test('Tab in a list goes round the other end', () => {
  assert.equal(tabTarget(0, 3), 1);
  assert.equal(tabTarget(2, 3), 0);
  assert.equal(tabTarget(0, 3, true), 2);
  assert.equal(tabTarget(1, 3, true), 0);
  assert.equal(tabTarget(0, 0), -1);
});

// ---- what the keys mean ----

test('Escape cancels a confirmation first, then closes the panel, then the window', () => {
  assert.equal(escapeAction({ armed: true, openPanel: true }), 'cancel-confirm', 'a delete waiting for its second press');
  assert.equal(escapeAction({ armed: false, openPanel: true }), 'close-panel');
  assert.equal(escapeAction({ armed: false, openPanel: false }), 'close-window');
  assert.equal(escapeAction(), 'close-window', 'nothing told: the window closes');
});

test('Enter and Space activate a control, the arrows do not', () => {
  assert.equal(isActivation('Enter'), true);
  assert.equal(isActivation(' '), true);
  assert.equal(isActivation('Spacebar'), true);
  assert.equal(isActivation('ArrowRight'), false);
  assert.equal(isActivation('Escape'), false);
});

// ---- what Tab can reach ----

test('what Tab reaches: the controls, not the disabled, the hidden, the closed panels or the tabindex="-1"', () => {
  const body = fakeNode('BODY');
  const shown = body.appendChild(fakeNode('BUTTON'));
  const input = body.appendChild(fakeNode('INPUT', { tabindex: '-1' }));
  const disabled = body.appendChild(fakeNode('BUTTON'));
  disabled.disabled = true;
  const hiddenBox = body.appendChild(fakeNode('DIV'));
  hiddenBox.hidden = true;
  const hiddenButton = hiddenBox.appendChild(fakeNode('BUTTON'));
  const closed = body.appendChild(fakeNode('DETAILS'));
  const inClosed = closed.appendChild(fakeNode('BUTTON'));
  const open = body.appendChild(fakeNode('DETAILS', { open: '' }));
  open.open = true;
  const inOpen = open.appendChild(fakeNode('BUTTON'));
  const summary = body.appendChild(fakeNode('SUMMARY'));
  const aria = body.appendChild(fakeNode('BUTTON', { 'aria-hidden': 'true' }));

  const list = focusables(body);
  assert.ok(list.includes(shown));
  assert.ok(list.includes(inOpen));
  assert.ok(list.includes(summary));
  assert.ok(!list.includes(input), 'taken out of the tab order');
  assert.ok(!list.includes(disabled));
  assert.ok(!list.includes(hiddenButton), 'inside something hidden');
  assert.ok(!list.includes(inClosed), 'inside a panel that is closed');
  assert.ok(!list.includes(aria), 'hidden from a screen reader');
  assert.deepEqual(focusables(null), []);
});

// ---- the two DOM helpers ----

test('the arrows walk a group without choosing anything, and the listeners come off again', () => {
  const one = fakeNode('BUTTON');
  const two = fakeNode('BUTTON');
  const three = fakeNode('BUTTON');
  const moved = [];
  const detach = attachGroup([one, two, three], { onMove: (at) => moved.push(at) });

  one.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(two.focused, true, 'the arrow moved the focus, it did not click');
  assert.deepEqual(moved, [1]);
  two.dispatch('keydown', { key: 'End' });
  assert.equal(three.focused, true);
  clearFocus([one, two, three]);
  three.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(one.focused, true, 'round the end');
  three.dispatch('keydown', { key: 'Enter' });
  assert.equal(moved.length, 3, 'Enter is not the group\'s business');

  detach();
  assert.equal(one.listeners('keydown').length, 0);
  clearFocus([one, two, three]);
  one.dispatch('keydown', { key: 'ArrowRight' });
  assert.equal(two.focused, false, 'detached: nothing moves');
});

test('Tab stays in the window: the two empty stops send the focus to the other end', () => {
  const doc = fakeDoc();
  const first = doc.body.appendChild(fakeNode('BUTTON'));
  const middle = doc.body.appendChild(fakeNode('INPUT'));
  const last = doc.body.appendChild(fakeNode('BUTTON'));
  const detach = attachTrap(doc, {});

  const guards = doc.body.children.filter((node) => node.className === 'focus-guard');
  assert.equal(guards.length, 2, 'one before the content, one after');
  assert.equal(doc.body.children[0], guards[0]);
  assert.equal(doc.body.children.at(-1), guards[1]);
  assert.equal(guards[0].getAttribute('tabindex'), '0');

  guards[0].focus(); // Shift+Tab from the first control
  assert.equal(last.focused, true, 'the focus went to the last control, not out of the page');
  clearFocus([first, middle, last]);
  guards[1].focus(); // Tab from the last control
  assert.equal(first.focused, true, 'and back to the first one');

  detach();
  assert.equal(doc.body.children.some((node) => node.className === 'focus-guard'), false, 'the page is left as it was');
});

test('Escape is the window\'s, unless the window says otherwise', () => {
  const doc = fakeDoc();
  doc.body.appendChild(fakeNode('BUTTON'));
  let asked = 0;
  let answer;
  const detach = attachTrap(doc, { onEscape: () => { asked += 1; return answer; } });

  const handled = doc.press({ key: 'Escape' });
  assert.equal(asked, 1);
  assert.equal(handled.defaultPrevented, true, 'Escape does not also reach the page');
  assert.equal(handled.stopped, true);

  const other = doc.press({ key: 'Tab' });
  assert.equal(asked, 1, 'only Escape is the trap\'s');
  assert.equal(other.defaultPrevented, false);

  answer = false;
  const passed = doc.press({ key: 'Escape' });
  assert.equal(passed.defaultPrevented, false, 'the window kept the key for itself');

  detach();
  assert.equal(doc.listenerCount('keydown', true), 0);
});

test('the trap does nothing at all without a page', () => {
  assert.equal(typeof attachTrap(null, {}), 'function');
  assert.equal(typeof attachTrap({}, {}), 'function');
});
