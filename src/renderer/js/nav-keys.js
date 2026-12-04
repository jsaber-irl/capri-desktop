'use strict';

// The keyboard, in one place: what a key does to a group of controls (the services in her main
// menu), what Escape means while the window is open, and the two DOM pieces that window needs — a
// list the arrows walk through, and a trap that keeps Tab inside the page.
//
// The decisions are pure and exported on their own, so they can be tested without a window. The DOM
// helpers touch only what an element already has (addEventListener, setAttribute, focus), never a
// framework, and every one of them degrades to doing nothing when it is handed something else.
(function (root) {
  const ARROWS = Object.freeze(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']);
  // Everything Tab can reach: the native controls, the summary of a panel, and whatever asked for
  // its own place in the order.
  const FOCUSABLE = 'a[href], button, input, select, textarea, summary, [tabindex]';

  // Where a key moves inside a list of `count` items. Arrows go round (or stop at the ends), Home
  // and End go to the ends, and any other key — or a list with nothing in it — changes nothing.
  // `index` may be -1 (nothing focused): a forward key then starts at the first item.
  function stepIndex(index, count, key, { orientation = 'both', loop = true } = {}) {
    const total = Math.max(0, Math.floor(Number(count) || 0));
    if (!total) return -1;
    if (key === 'Home') return 0;
    if (key === 'End') return total - 1;
    const current = Number.isFinite(index) ? Math.trunc(index) : -1;
    const at = current >= 0 && current < total ? current : -1;
    const forward = key === 'ArrowRight' || key === 'ArrowDown';
    const back = key === 'ArrowLeft' || key === 'ArrowUp';
    if (!forward && !back) return at;
    // a group laid out one way ignores the arrows of the other way
    if (orientation === 'horizontal' && !(key === 'ArrowLeft' || key === 'ArrowRight')) return at;
    if (orientation === 'vertical' && !(key === 'ArrowUp' || key === 'ArrowDown')) return at;
    if (at < 0) return forward ? 0 : total - 1;
    if (forward) return at + 1 >= total ? (loop ? 0 : total - 1) : at + 1;
    return at - 1 < 0 ? (loop ? total - 1 : 0) : at - 1;
  }

  // Where Tab (or Shift+Tab) lands in a list of `count` items: round the other end.
  function tabTarget(index, count, shift = false) {
    const total = Math.max(0, Math.floor(Number(count) || 0));
    if (!total) return -1;
    const at = Number.isFinite(index) ? Math.trunc(index) : 0;
    return ((at + (shift ? -1 : 1)) % total + total) % total;
  }

  // What Escape means while the window is open. A confirmation waiting for its second press is
  // cancelled first — closing the window then would leave the user unsure whether it went through —
  // then an open panel is closed, and only then does the window itself close.
  function escapeAction({ armed = false, openPanel = false } = {}) {
    if (armed) return 'cancel-confirm';
    if (openPanel) return 'close-panel';
    return 'close-window';
  }

  function isActivation(key) {
    return key === 'Enter' || key === ' ' || key === 'Spacebar';
  }

  // Nothing on screen: hidden itself, inside something hidden, or inside a panel that is closed.
  function isHidden(node) {
    if (!node) return true;
    if (node.hidden === true) return true;
    if (node.getAttribute && node.getAttribute('aria-hidden') === 'true') return true;
    if (node.closest && node.closest('[hidden]')) return true;
    if (node.closest && node.closest('details:not([open])')) return true;
    return false;
  }

  // Everything Tab can reach, in document order.
  function focusables(container) {
    if (!container || typeof container.querySelectorAll !== 'function') return [];
    return [...container.querySelectorAll(FOCUSABLE)].filter((node) => node.disabled !== true
      && node.tabIndex !== -1
      && node.getAttribute('tabindex') !== '-1'
      && !isHidden(node));
  }

  // The arrows walk through a list of controls without choosing one: Enter and Space do that, through
  // the control's own click. Returns a function that takes the listeners off again.
  function attachGroup(elements, { orientation = 'both', loop = true, onMove = null } = {}) {
    const list = [...(elements || [])].filter(Boolean);
    const onKey = (event) => {
      if (!ARROWS.includes(event.key)) return;
      const at = list.indexOf(event.target);
      if (at < 0) return;
      const next = stepIndex(at, list.length, event.key, { orientation, loop });
      if (next < 0 || next === at) return;
      event.preventDefault();
      list[next].focus();
      onMove?.(next, list[next]);
    };
    for (const node of list) node.addEventListener('keydown', onKey);
    return () => {
      for (const node of list) node.removeEventListener('keydown', onKey);
    };
  }

  // Tab stays inside the window. Two empty stops — one before the first control, one after the last
  // — send the focus to the other end; this works with native radio groups, whose members the
  // browser counts as one stop but which are several elements here. `onEscape` is asked what Escape
  // means; it may return false to let the key through untouched.
  function attachTrap(doc, { onEscape = null, className = 'focus-guard' } = {}) {
    if (!doc || typeof doc.createElement !== 'function' || !doc.body) return () => {};
    const guard = () => {
      const node = doc.createElement('span');
      node.className = className;
      node.setAttribute('tabindex', '0');
      node.setAttribute('aria-hidden', 'true');
      return node;
    };
    const before = guard();
    const after = guard();
    doc.body.insertBefore(before, doc.body.firstChild);
    doc.body.appendChild(after);
    const content = () => focusables(doc.body).filter((node) => node !== before && node !== after);
    const toFirst = () => {
      const list = content();
      list[0]?.focus();
    };
    const toLast = () => {
      const list = content();
      list[list.length - 1]?.focus();
    };
    before.addEventListener('focus', toLast);
    after.addEventListener('focus', toFirst);
    const onKey = (event) => {
      if (event.key !== 'Escape' || typeof onEscape !== 'function') return;
      if (onEscape() === false) return;
      event.preventDefault();
      event.stopPropagation();
    };
    doc.addEventListener('keydown', onKey, true);
    return () => {
      doc.removeEventListener('keydown', onKey, true);
      before.remove();
      after.remove();
    };
  }

  const api = {
    ARROWS, FOCUSABLE,
    stepIndex, tabTarget, escapeAction, isActivation,
    isHidden, focusables, attachGroup, attachTrap,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.NavKeys = api;
})(typeof window !== 'undefined' ? window : globalThis);
