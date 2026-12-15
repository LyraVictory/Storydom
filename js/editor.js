// The rich-text body editor, the [[ link picker, and link support in Field inputs.

import { escapeHtml, norm, sanitizeHtml } from './util.js';

// ---------------- Link picker popup ----------------

const picker = {
  el: null, items: [], index: 0, onPick: null, owner: null,
  ensure() {
    if (this.el) return;
    this.el = document.createElement('div');
    this.el.className = 'link-picker';
    this.el.setAttribute('role', 'listbox');
    this.el.addEventListener('mousedown', (e) => {
      e.preventDefault(); // keep focus in the editor
      const li = e.target.closest('[data-i]');
      if (li) this.pick(+li.dataset.i);
    });
    document.body.appendChild(this.el);
  },
  open(rect, items, onPick, owner = null) {
    this.ensure();
    this.items = items; this.index = 0; this.onPick = onPick; this.owner = owner;
    if (!items.length) return this.close();
    this.render();
    const top = rect.bottom + window.scrollY + 6;
    const left = Math.min(rect.left + window.scrollX, window.scrollX + document.documentElement.clientWidth - 300);
    Object.assign(this.el.style, { top: top + 'px', left: Math.max(8, left) + 'px', display: 'block' });
  },
  render() {
    this.el.innerHTML = this.items.map((it, i) => `
      <div class="lp-item ${i === this.index ? 'active' : ''} ${it.red ? 'red' : ''}" data-i="${i}" role="option">
        <span class="lp-title">${escapeHtml(it.label)}</span>
        ${it.sub ? `<span class="lp-sub">${escapeHtml(it.sub)}</span>` : ''}
      </div>`).join('');
  },
  get isOpen() { return this.el && this.el.style.display === 'block'; },
  close() { if (this.el) this.el.style.display = 'none'; this.onPick = null; this.owner = null; },
  // Close only if this element still owns the picker (another input may have opened it since).
  closeFor(owner) { setTimeout(() => { if (this.owner === owner) this.close(); }, 150); },
  pick(i) { const it = this.items[i]; const fn = this.onPick; this.close(); if (it && fn) fn(it); },
  // Returns true if the key was handled.
  key(e) {
    if (!this.isOpen) return false;
    if (e.key === 'ArrowDown') { this.index = (this.index + 1) % this.items.length; this.render(); }
    else if (e.key === 'ArrowUp') { this.index = (this.index - 1 + this.items.length) % this.items.length; this.render(); }
    else if (e.key === 'Enter' || e.key === 'Tab') this.pick(this.index);
    else if (e.key === 'Escape') this.close();
    else return false;
    e.preventDefault();
    return true;
  },
};
export const closePicker = () => picker.close();

// Suggestions for a [[query: matching pages first, then "new page" (a Red Link).
function suggestions(pages, query) {
  const q = norm(query);
  const live = pages.filter((p) => !p.deleted_at);
  const ranked = live
    .filter((p) => !q || norm(p.title).includes(q))
    .sort((a, b) => (norm(b.title).startsWith(q) - norm(a.title).startsWith(q)) || a.title.localeCompare(b.title))
    .slice(0, 8)
    .map((p) => ({ label: p.title, value: p.title, sub: typeLabel(p.type) }));
  if (query.trim() && !live.some((p) => norm(p.title) === q)) {
    ranked.push({ label: `New page: ${query.trim()}`, value: query.trim(), sub: "doesn't exist yet", red: true });
  }
  return ranked;
}
const typeLabel = (t) => ({ character: 'Character', location: 'Location', event: 'Event' }[t] || '');

// ---------------- Body editor ----------------

export function mountBodyEditor(root, { initialHtml, getPages, onChange }) {
  const area = root.querySelector('.rte-area');
  area.innerHTML = initialHtml || '<p><br></p>';
  try { document.execCommand('defaultParagraphSeparator', false, 'p'); } catch {}

  const changed = () => { onChange?.(); updateToolbar(); };

  function caretContext() {
    const sel = getSelection();
    if (!sel.rangeCount) return null;
    const r = sel.getRangeAt(0);
    if (!r.collapsed || !area.contains(r.startContainer)) return null;
    const node = r.startContainer;
    if (node.nodeType !== 3 || node.parentElement.closest('a.wl')) return null;
    const before = node.data.slice(0, r.startOffset);
    return { node, offset: r.startOffset, before, range: r };
  }

  function insertLinkAt(node, start, end, title, shown, addSpace = true) {
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    range.deleteContents();
    const a = document.createElement('a');
    a.className = 'wl';
    a.setAttribute('data-title', title);
    a.textContent = shown || title;
    range.insertNode(a);
    // Put the caret in a text node after the link so further typing isn't part of it.
    let rest = a.nextSibling;
    if (addSpace) {
      rest = document.createTextNode('\u00a0');
      a.after(rest);
    } else {
      // An invisible placeholder keeps the browser from growing the link as you type; removed on save.
      rest = document.createTextNode('\u200b');
      a.after(rest);
    }
    const sel = getSelection();
    const after = document.createRange();
    after.setStart(rest, 1);
    after.collapse(true);
    sel.removeAllRanges();
    sel.addRange(after);
    changed();
  }

  function onInput() {
    const ctx = caretContext();
    if (!ctx) { picker.close(); changed(); return; }
    // A finished [[Title]] or [[Title|text]] typed by hand becomes a Link right away.
    const done = ctx.before.match(/\[\[([^\[\]\n|]+?)(?:\|([^\[\]\n]+))?\]\]$/);
    if (done) {
      picker.close();
      insertLinkAt(ctx.node, ctx.offset - done[0].length, ctx.offset, done[1].trim(), done[2]?.trim(), false);
      return;
    }
    const open = ctx.before.match(/\[\[([^\[\]\n|]{0,60})$/);
    if (open) {
      const start = ctx.offset - open[0].length;
      let rect = ctx.range.getBoundingClientRect();
      if (!rect.width && !rect.height) rect = ctx.node.parentElement.getBoundingClientRect();
      const { node, offset } = ctx;
      picker.open(rect, suggestions(getPages(), open[1]), (it) => insertLinkAt(node, start, offset, it.value), area);
    } else picker.close();
    changed();
  }

  area.addEventListener('input', onInput);
  area.addEventListener('keydown', (e) => {
    if (picker.key(e)) return;
    // Ctrl/Cmd+B/I/U work natively; keep Enter inside headings from carrying the heading on.
  });
  area.addEventListener('blur', () => picker.closeFor(area));
  area.addEventListener('paste', (e) => {
    e.preventDefault();
    const htmlData = e.clipboardData.getData('text/html');
    if (htmlData) document.execCommand('insertHTML', false, sanitizeHtml(htmlData));
    else document.execCommand('insertText', false, e.clipboardData.getData('text/plain'));
    changed();
  });
  // Links in the editor shouldn't navigate.
  area.addEventListener('click', (e) => { if (e.target.closest('a')) e.preventDefault(); });

  // ----- Toolbar -----
  const toolbar = root.querySelector('.rte-toolbar');
  function updateToolbar() {
    let block = 'p';
    const sel = getSelection();
    if (sel.rangeCount && area.contains(sel.anchorNode)) {
      const el = (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement).closest('h2,h3,blockquote,p,li');
      if (el) block = el.tagName.toLowerCase();
    }
    const select = toolbar.querySelector('select[data-block]');
    if (select && ['p', 'h2', 'h3'].includes(block)) select.value = block;
    for (const b of toolbar.querySelectorAll('[data-cmd]')) {
      try { b.classList.toggle('on', document.queryCommandState(b.dataset.cmd)); } catch {}
    }
  }
  document.addEventListener('selectionchange', () => { if (document.activeElement === area) updateToolbar(); });

  toolbar.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
  toolbar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    area.focus();
    if (b.dataset.cmd) document.execCommand(b.dataset.cmd, false, null);
    if (b.dataset.action === 'quote') {
      const inQuote = getSelection().anchorNode?.parentElement?.closest('blockquote');
      document.execCommand('formatBlock', false, inQuote ? 'p' : 'blockquote');
    }
    if (b.dataset.action === 'link') linkSelection();
    if (b.dataset.action === 'unlink') unlinkSelection();
    changed();
  });
  toolbar.querySelector('select[data-block]')?.addEventListener('change', (e) => {
    area.focus();
    document.execCommand('formatBlock', false, e.target.value);
    changed();
  });

  // Turns the selected text into a Link (asks which Page), or starts a [[ at the caret.
  function linkSelection() {
    const sel = getSelection();
    if (!sel.rangeCount || !area.contains(sel.anchorNode)) return;
    const range = sel.getRangeAt(0);
    if (range.collapsed) {
      document.execCommand('insertText', false, '[[');
      onInput();
      return;
    }
    const text = range.toString().trim();
    const rect = range.getBoundingClientRect();
    const saved = range.cloneRange();
    picker.open(rect, suggestions(getPages(), text), (it) => {
      area.focus();
      sel.removeAllRanges();
      sel.addRange(saved);
      const a = document.createElement('a');
      a.className = 'wl';
      a.setAttribute('data-title', it.value);
      a.textContent = saved.toString();
      saved.deleteContents();
      saved.insertNode(a);
      changed();
    });
  }
  function unlinkSelection() {
    const sel = getSelection();
    const a = sel.anchorNode?.parentElement?.closest('a.wl');
    if (a && area.contains(a)) { a.replaceWith(...a.childNodes); changed(); }
  }

  return {
    getHtml() {
      // Drop empty trailing whitespace-only paragraphs but keep empty section placeholders.
      return sanitizeHtml(area.innerHTML.replace(/\u200b/g, ''));
    },
  };
}

// ---------------- Link picking in plain text inputs (Fields) ----------------

export function attachFieldLinking(input, getPages, onChange) {
  input.addEventListener('input', () => {
    const pos = input.selectionStart;
    const before = input.value.slice(0, pos);
    const m = before.match(/\[\[([^\[\]|]{0,60})$/);
    if (!m) { picker.close(); return; }
    const start = pos - m[0].length;
    picker.open(input.getBoundingClientRect(), suggestions(getPages(), m[1]), (it) => {
      const insert = `[[${it.value}]]`;
      input.value = input.value.slice(0, start) + insert + input.value.slice(pos);
      const caret = start + insert.length;
      input.focus();
      input.setSelectionRange(caret, caret);
      onChange?.();
    }, input);
  });
  input.addEventListener('keydown', (e) => picker.key(e));
  input.addEventListener('blur', () => picker.closeFor(input));
}

// "First appearance" / "Appears in": focusing or typing shows the Story's Books; picking one links it.
// With multiple, each pick is added to a comma-separated list instead of replacing it.
export function attachBookPicker(input, getBooks, onChange, { multiple = false } = {}) {
  const linked = () => [...input.value.matchAll(/\[\[([^\[\]|]+)/g)].map((m) => norm(m[1]));
  const typed = () => (multiple
    ? input.value.replace(/\[\[[^\]]*\]\]/g, '').replace(/[,\s]+/g, ' ')
    : input.value.replace(/\[\[|\]\]/g, '').split('|')[0]).trim();
  const show = () => {
    const q = typed();
    const books = multiple ? getBooks().filter((p) => !linked().includes(norm(p.title))) : getBooks();
    const exact = !multiple && getBooks().some((p) => norm(p.title) === norm(q));
    const items = suggestions(books, exact ? '' : q).map((it) => (it.red ? { ...it, label: `New book: ${it.value}` } : it));
    picker.open(input.getBoundingClientRect(), items, (it) => {
      if (multiple) {
        const kept = input.value.match(/\[\[[^\]]*\]\]/g) || [];
        input.value = [...kept, `[[${it.value}]]`].join(', ');
        input.focus();
        setTimeout(show, 0);
      } else input.value = `[[${it.value}]]`;
      onChange?.();
    }, input);
  };
  input.addEventListener('focus', show);
  input.addEventListener('input', show);
  input.addEventListener('keydown', (e) => picker.key(e));
  input.addEventListener('blur', () => picker.closeFor(input));
}

// Same picker, used to choose a Character by name (relationship adding).
export function attachPagePicker(input, getPages, onPick) {
  const show = () => {
    const items = suggestions(getPages(), input.value);
    picker.open(input.getBoundingClientRect(), items, (it) => onPick(it), input);
  };
  input.addEventListener('input', show);
  input.addEventListener('focus', show);
  input.addEventListener('keydown', (e) => picker.key(e));
  input.addEventListener('blur', () => picker.closeFor(input));
}
