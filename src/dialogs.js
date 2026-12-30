/**
 * Shared modal helpers. Electron disables window.prompt() in renderers, so
 * anything that needs typed input must go through here.
 */
(function () {
  'use strict';

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');

  /** Open a modal. `body` and `foot` are HTML: escape user text with esc(). */
  function open({ id = 'ui-dialog', title, eyebrow = '', sub = '', body = '', foot = '', width = 460, onClose }) {
    document.getElementById(id)?.remove();
    const el = document.createElement('div');
    el.id = id;
    el.className = 'aq-overlay';
    el.innerHTML = `
      <div class="aq-modal" role="dialog" aria-modal="true" style="max-width:min(${width}px, 94vw)">
        <div class="aq-head">
          <div>
            ${eyebrow ? `<div class="aq-eyebrow">${esc(eyebrow)}</div>` : ''}
            <h3>${esc(title)}</h3>
            ${sub ? `<div class="sub" style="margin-top:4px">${esc(sub)}</div>` : ''}
          </div>
          <button class="aq-close" data-close aria-label="Close dialog">&times;</button>
        </div>
        <div class="aq-body">${body}</div>
        <div class="aq-foot">${foot}</div>
      </div>`;
    let done = false;
    const close = () => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey, true);
      el.remove();
      onClose?.();
    };
    // Capture phase, and stop there: app.js has its own Escape handler that
    // tears out "stuck" overlays without telling them.
    const onKey = (e) => {
      if (!el.isConnected) return close();      // removed by someone else: just tidy up
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
    };
    document.addEventListener('keydown', onKey, true);
    el.addEventListener('mousedown', (e) => { if (e.target === el) close(); });
    el.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
    document.body.appendChild(el);
    return { el, close, $: (s) => el.querySelector(s), $$: (s) => [...el.querySelectorAll(s)] };
  }

  /** Ask for one value. Resolves to the string, or null when cancelled. */
  function ask({ title, sub, label, value = '', type = 'text', hint = '', ok = 'Save', multiline = false }) {
    return new Promise((resolve) => {
      let answer = null;
      const d = open({
        id: 'ui-ask', title, sub, onClose: () => resolve(answer),
        body: `<label for="ui-ask-in">${esc(label || '')}</label>
          ${multiline
            ? `<textarea id="ui-ask-in" class="ui-note" rows="6">${esc(value)}</textarea>`
            : `<input id="ui-ask-in" type="${type}" step="any" value="${esc(value)}" />`}
          ${hint ? `<div class="aq-hint">${esc(hint)}</div>` : ''}`,
        foot: `<button class="btn ghost" data-close>Cancel</button><button class="btn" id="ui-ask-ok">${esc(ok)}</button>`,
      });
      const input = d.$('#ui-ask-in');
      const submit = () => { answer = input.value; d.close(); };
      d.$('#ui-ask-ok').addEventListener('click', submit);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && (!multiline || e.ctrlKey || e.metaKey)) { e.preventDefault(); submit(); }
      });
      input.focus();
      if (!multiline) input.select();
    });
  }

  const askNote = (what, value) => ask({
    title: value ? 'Edit note' : 'Add note', sub: what, value, multiline: true,
    label: 'Why you opened it, your plan, what would change your mind',
    hint: 'Included when you export your journal. Ctrl+Enter saves.', ok: 'Save note',
  });

  window.UIDialog = { open, ask, askNote, esc };
})();
