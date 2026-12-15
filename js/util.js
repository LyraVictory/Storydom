// Small shared helpers: HTML escaping/templating, links, sanitising, dates, images.

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

class Raw {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
export const raw = (s) => new Raw(String(s ?? ''));

function fmt(v) {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(fmt).join('');
  return escapeHtml(String(v));
}

// Tagged template: interpolated values are escaped unless wrapped in raw() or html``.
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < vals.length) out += fmt(vals[i]);
  });
  return new Raw(out);
}

export const uid = () =>
  (crypto.randomUUID ? crypto.randomUUID() : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16);
  }));

export const now = () => new Date().toISOString();
export const norm = (t) => String(t ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

export const PAGE_TYPES = {
  book: { label: 'Book', plural: 'Books' },
  character: { label: 'Character', plural: 'Characters' },
  location: { label: 'Location', plural: 'Locations' },
  event: { label: 'Event', plural: 'Events' },
  note: { label: 'Note', plural: 'Notes' },
};

export const CHARACTER_FIELDS = [
  'Full name', 'Also known as', 'Age', 'Gender', 'Occupation', 'Lives in', 'Status', 'First appearance', 'Appears in',
];

export const BOOK_FIELDS = ['Number in series'];
export const BOOK_BODY = '<h2>Synopsis</h2><p><br></p>';

// The Character Field that names the Book they first appear in.
export const isFirstAppearance = (label) => ['first appearance', 'first appears in'].includes(norm(label));

// The Character Field listing every Book the Character appears in.
export const isAppearsIn = (label) => norm(label) === 'appears in';

// Normalised titles linked from the Fields whose label passes the test.
export function fieldLinkTitles(page, test) {
  const set = new Set();
  for (const f of page.fields || []) {
    if (!test(f.label)) continue;
    for (const m of String(f.value || '').matchAll(FIELD_LINK_RE)) set.add(norm(m[1]));
  }
  return set;
}

// Adds an empty "Appears in" Field (after First appearance) to Characters made before it existed.
export function addAppearsIn(fields) {
  const list = fields || [];
  if (list.some((f) => isAppearsIn(f.label))) return null;
  const at = list.findIndex((f) => isFirstAppearance(f.label));
  const out = [...list];
  out.splice(at >= 0 ? at + 1 : out.length, 0, { label: 'Appears in', value: '' });
  return out;
}

// Sorts Books by "Number in series" (then title); other Pages by title.
export function sortPages(list) {
  const num = (p) => {
    const f = (p.fields || []).find((x) => norm(x.label) === 'number in series');
    const n = parseFloat(String(f?.value || '').replace(/[^\d.]/g, ''));
    return Number.isFinite(n) ? n : Infinity;
  };
  return [...list].sort((a, b) =>
    (a.type === 'book' && b.type === 'book' ? num(a) - num(b) : 0) || a.title.localeCompare(b.title));
}

// Renames the old "First appears in" Field to "First appearance". Returns new fields or null.
export function renameFirstAppearance(fields) {
  if (!(fields || []).some((f) => norm(f.label) === 'first appears in')) return null;
  return fields.map((f) => (norm(f.label) === 'first appears in' ? { ...f, label: 'First appearance' } : f));
}

// Ready-made labels under a Character's Appearance Section. Lines left blank are hidden when reading.
export const APPEARANCE_DETAILS = ['Hair color', 'Hair style', 'Eye color', 'Height', 'Build', 'Distinguishing features'];
const appearanceList = () =>
  '<ul>' + APPEARANCE_DETAILS.map((d) => `<li><b>${d}:</b>&nbsp;</li>`).join('') + '</ul>';

export const CHARACTER_BODY =
  '<h2>Appearance</h2>' + appearanceList() + '<p><br></p><h2>Personality</h2><p><br></p><h2>Backstory</h2><p><br></p>';

// Adds the Appearance labels to an existing Character body that has an Appearance
// Section but none of the labels yet. Returns the new body, or null if nothing to do.
export function addAppearanceDetails(body) {
  const t = document.createElement('template');
  t.innerHTML = body || '';
  const h = [...t.content.querySelectorAll('h2')].find((x) => norm(x.textContent) === 'appearance');
  if (!h) return null;
  const text = norm(t.content.textContent);
  if (APPEARANCE_DETAILS.some((d) => text.includes(norm(d) + ':'))) return null;
  h.insertAdjacentHTML('afterend', appearanceList());
  // Drop a lone empty paragraph that only held the place under the heading.
  const after = h.nextElementSibling?.nextElementSibling;
  if (after && after.tagName === 'P' && !after.textContent.trim() && after.nextElementSibling?.tagName === 'H2') after.remove();
  return t.innerHTML;
}

// Adds a "Hair style:" line after "Hair color:" on pages that got the labels before Hair style existed.
// Returns the new body, or null if nothing to do.
export function addHairStyle(body) {
  const t = document.createElement('template');
  t.innerHTML = body || '';
  const label = (li) => norm(li.querySelector('b, strong')?.textContent || '');
  const items = [...t.content.querySelectorAll('li')];
  if (items.some((li) => label(li) === 'hair style:')) return null;
  const hair = items.find((li) => label(li) === 'hair color:');
  if (!hair) return null;
  hair.insertAdjacentHTML('afterend', '<li><b>Hair style:</b>&nbsp;</li>');
  return t.innerHTML;
}

// True for a line that is only a bold label like "Hair color:" with nothing written after it.
export function isEmptyLabelLine(el) {
  const first = el.firstElementChild;
  if (!first || !['B', 'STRONG'].includes(first.tagName) || !first.textContent.trim().endsWith(':')) return false;
  const clone = el.cloneNode(true);
  clone.firstElementChild.remove();
  return !clone.textContent.trim();
}

// ---------- Links ----------

// [[Title]] or [[Title|shown text]] inside Field values.
export const FIELD_LINK_RE = /\[\[([^\[\]|]+?)(?:\|([^\[\]]*))?\]\]/g;

function bodyLinkTitles(body) {
  const t = document.createElement('template');
  t.innerHTML = body || '';
  return [...t.content.querySelectorAll('a.wl')].map((a) => a.getAttribute('data-title') || '');
}

const linkCache = new Map();
// All link targets (normalised titles) on a page, from body and Fields.
export function pageLinkTitles(page) {
  const key = page.id + '|' + page.updated_at + '|' + page.title;
  const hit = linkCache.get(key);
  if (hit) return hit;
  const set = new Set(bodyLinkTitles(page.body).map(norm));
  for (const f of page.fields || []) {
    for (const m of String(f.value || '').matchAll(FIELD_LINK_RE)) set.add(norm(m[1]));
  }
  linkCache.set(key, set);
  return set;
}

// Rewrites links to oldTitle so they point at newTitle. Returns a patch or null.
export function rewriteLinks(page, oldTitle, newTitle) {
  const o = norm(oldTitle);
  let changed = false;
  let body = page.body || '';
  if (body) {
    const t = document.createElement('template');
    t.innerHTML = body;
    for (const a of t.content.querySelectorAll('a.wl')) {
      if (norm(a.getAttribute('data-title')) === o) {
        a.setAttribute('data-title', newTitle);
        if (norm(a.textContent) === o) a.textContent = newTitle;
        changed = true;
      }
    }
    if (changed) body = t.innerHTML;
  }
  let fieldsChanged = false;
  const fields = (page.fields || []).map((f) => {
    const value = String(f.value || '').replace(FIELD_LINK_RE, (all, title, shown) => {
      if (norm(title) !== o) return all;
      fieldsChanged = true;
      return shown != null ? `[[${newTitle}|${shown}]]` : `[[${newTitle}]]`;
    });
    return { ...f, value };
  });
  if (!changed && !fieldsChanged) return null;
  const patch = {};
  if (changed) patch.body = body;
  if (fieldsChanged) patch.fields = fields;
  return patch;
}

// ---------- Sanitising rich text ----------

const ALLOWED = new Set(['P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'S', 'H2', 'H3', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'A']);
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'META', 'LINK', 'TITLE', 'HEAD', 'svg', 'SVG', 'IMG', 'VIDEO', 'AUDIO', 'FORM', 'INPUT', 'BUTTON', 'TEXTAREA', 'SELECT']);
const RENAME = { DIV: 'P', H1: 'H2', H4: 'H3', H5: 'H3', H6: 'H3' };

export function sanitizeHtml(input) {
  const t = document.createElement('template');
  t.innerHTML = input || '';
  const walk = (parent) => {
    for (const node of [...parent.childNodes]) {
      if (node.nodeType === 8) { node.remove(); continue; }
      if (node.nodeType !== 1) continue;
      let el = node;
      if (DROP.has(el.tagName)) { el.remove(); continue; }
      if (RENAME[el.tagName]) {
        const n = document.createElement(RENAME[el.tagName]);
        while (el.firstChild) n.appendChild(el.firstChild);
        el.replaceWith(n);
        el = n;
      }
      if (el.tagName === 'A' && !(el.classList.contains('wl') && el.getAttribute('data-title'))) {
        walk(el);
        el.replaceWith(...el.childNodes);
        continue;
      }
      if (!ALLOWED.has(el.tagName)) {
        walk(el);
        el.replaceWith(...el.childNodes);
        continue;
      }
      for (const attr of [...el.attributes]) {
        const keep = el.tagName === 'A' && (attr.name === 'data-title');
        if (!keep) el.removeAttribute(attr.name);
      }
      if (el.tagName === 'A') el.className = 'wl';
      walk(el);
    }
  };
  walk(t.content);
  return t.innerHTML;
}

export function htmlToText(body) {
  const t = document.createElement('template');
  t.innerHTML = (body || '').replace(/<\/(p|h2|h3|li|blockquote)>/g, '</$1> ');
  for (const el of t.content.querySelectorAll('li, p')) if (isEmptyLabelLine(el)) el.remove();
  return (t.content.textContent || '').replace(/\s+/g, ' ').trim();
}

// ---------- Dates ----------

const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
export function timeAgo(iso) {
  const diff = (new Date(iso).getTime() - Date.now()) / 1000;
  const abs = Math.abs(diff);
  if (abs < 60) return 'just now';
  if (abs < 3600) return rtf.format(Math.round(diff / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diff / 3600), 'hour');
  if (abs < 86400 * 30) return rtf.format(Math.round(diff / 86400), 'day');
  return formatDate(iso);
}
export function formatDate(iso, withTime = false) {
  return new Date(iso).toLocaleString(undefined, withTime
    ? { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }
    : { month: 'short', day: 'numeric', year: 'numeric' });
}

// ---------- Images ----------

// Reads an image file and shrinks it to a JPEG data URL so it stays small.
export function resizeImage(file, maxSide = 900, quality = 0.85) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('That file is not an image Storydom can read.'));
      img.onload = () => {
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ---------- Colour ----------

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return [122, 63, 209];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
const toHex = (rgb) => '#' + rgb.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
function lum([r, g, b]) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
const contrast = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
function mix(rgb, target, t) { return rgb.map((v, i) => v + (target[i] - v) * t); }

// Accent colour plus readable variants for links and text on top of it.
export function accentPalette(hex) {
  const base = hexToRgb(hex);
  let light = base;
  for (let t = 0; contrast(light, [255, 255, 255]) < 4.6 && t <= 1; t += 0.05) light = mix(base, [0, 0, 0], t);
  let dark = base;
  for (let t = 0; contrast(dark, [24, 24, 32]) < 5 && t <= 1; t += 0.05) dark = mix(base, [255, 255, 255], t);
  const onAccent = contrast(base, [255, 255, 255]) >= 3 ? '#ffffff' : '#16161d';
  return { accent: toHex(base), linkLight: toHex(light), linkDark: toHex(dark), onAccent };
}

export const ACCENT_SWATCHES = ['#7a3fd1', '#c2185b', '#d84315', '#b8860b', '#2e7d32', '#00838f', '#1565c0', '#37474f'];
