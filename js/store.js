// Storydom data layer. One Store, two interchangeable backends:
//   SupabaseBackend - the real thing, saved to your Supabase project.
//   LocalBackend    - demo mode, saved only in this browser.

import { CONFIG } from './config.js';
import { uid, now, norm, rewriteLinks, CHARACTER_FIELDS, CHARACTER_BODY, addAppearanceDetails, addHairStyle,
  BOOK_FIELDS, BOOK_BODY, renameFirstAppearance, addAppearsIn } from './util.js';

export const demoMode = !CONFIG.supabaseUrl || !CONFIG.supabaseAnonKey;
const TRASH_DAYS = 30;
const TABLES = ['stories', 'pages', 'page_versions', 'relationships', 'images'];

// ---------------- Backends ----------------

class SupabaseBackend {
  constructor() {
    if (!window.supabase) throw new Error('Could not load the Supabase library. Check your internet connection.');
    this.sb = window.supabase.createClient(CONFIG.supabaseUrl, CONFIG.supabaseAnonKey);
  }
  async currentUser() {
    const { data } = await this.sb.auth.getSession();
    return data.session?.user ?? null;
  }
  onAuthChange(fn) { this.sb.auth.onAuthStateChange((event, session) => fn(session?.user ?? null, event)); }
  async resetPassword(email) {
    check(await this.sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname }));
  }
  async updatePassword(password) { check(await this.sb.auth.updateUser({ password })); }
  async signIn(email, password) { check(await this.sb.auth.signInWithPassword({ email, password })); }
  async signUp(email, password) {
    const { data, error } = await this.sb.auth.signUp({ email, password });
    if (error) throw error;
    return { needsConfirm: !data.session };
  }
  async signInGoogle() {
    check(await this.sb.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: location.origin + location.pathname },
    }));
  }
  async signOut() { await this.sb.auth.signOut(); }

  async select(table, filter = {}) {
    let q = this.sb.from(table).select('*');
    for (const [k, v] of Object.entries(filter)) {
      if (Array.isArray(v)) q = q.in(k, v);
      else if (v === null) q = q.is(k, null);
      else q = q.eq(k, v);
    }
    return check(await q) ?? [];
  }
  async insert(table, rows) { check(await this.sb.from(table).insert(rows)); }
  async update(table, id, patch) { check(await this.sb.from(table).update(patch).eq('id', id)); }
  async remove(table, id) { check(await this.sb.from(table).delete().eq('id', id)); }
}

function check({ data, error }) {
  if (error) throw new Error(error.message || String(error));
  return data;
}

class LocalBackend {
  constructor() {
    this.key = 'storydom-demo';
    try { this.db = JSON.parse(localStorage.getItem(this.key)) || {}; } catch { this.db = {}; }
    for (const t of TABLES) this.db[t] ||= [];
  }
  persist() {
    try { localStorage.setItem(this.key, JSON.stringify(this.db)); } catch (e) {
      throw new Error('This browser has run out of demo storage (usually from large images). Connect Supabase to keep going.');
    }
  }
  async currentUser() { return { id: 'demo', email: 'demo mode' }; }
  onAuthChange() {}
  async signIn() {} async signUp() { return {}; } async signInGoogle() {} async signOut() {}
  async resetPassword() {} async updatePassword() {}

  async select(table, filter = {}) {
    return structuredClone(this.db[table].filter((r) => Object.entries(filter).every(([k, v]) =>
      Array.isArray(v) ? v.includes(r[k]) : v === null ? r[k] == null : r[k] === v)));
  }
  async insert(table, rows) {
    for (const r of [].concat(rows)) this.db[table].push(structuredClone({ owner_id: 'demo', ...r }));
    this.persist();
  }
  async update(table, id, patch) {
    const r = this.db[table].find((x) => x.id === id);
    if (r) Object.assign(r, structuredClone(patch));
    this.persist();
  }
  async remove(table, id) {
    // Mirror the database's "on delete cascade" rules.
    const drop = (t, pred) => { this.db[t] = this.db[t].filter((r) => !pred(r)); };
    drop(table, (r) => r.id === id);
    if (table === 'stories') {
      for (const t of ['pages', 'page_versions', 'relationships']) drop(t, (r) => r.story_id === id);
    }
    if (table === 'pages') {
      drop('page_versions', (r) => r.page_id === id);
      drop('relationships', (r) => r.a_id === id || r.b_id === id);
    }
    this.persist();
  }
}

// ---------------- Store ----------------

class Store {
  constructor() {
    this.backend = demoMode ? new LocalBackend() : new SupabaseBackend();
    this.images = new Map(); // id -> data URL
  }

  // ----- Auth -----
  currentUser() { return this.backend.currentUser(); }
  onAuthChange(fn) { this.backend.onAuthChange(fn); }
  signIn(e, p) { return this.backend.signIn(e, p); }
  signUp(e, p) { return this.backend.signUp(e, p); }
  signInGoogle() { return this.backend.signInGoogle(); }
  signOut() { return this.backend.signOut(); }
  resetPassword(email) { return this.backend.resetPassword(email); }
  updatePassword(pw) { return this.backend.updatePassword(pw); }

  // ----- Stories -----
  async listStories() {
    const rows = await this.backend.select('stories');
    return rows.sort((a, b) => a.title.localeCompare(b.title));
  }
  async createStory({ title, accent }) {
    const story = { id: uid(), title: title.trim(), accent, header_image_id: null, created_at: now(), updated_at: now() };
    await this.backend.insert('stories', story);
    return story;
  }
  async updateStory(story, patch) {
    Object.assign(patch, { updated_at: now() });
    await this.backend.update('stories', story.id, patch);
    Object.assign(story, patch);
  }
  deleteStory(id) { return this.backend.remove('stories', id); }

  // Loads everything for one Story: { story, pages, rels }. Empties old Trash on the way.
  async openStory(id) {
    const [stories, pages, rels] = await Promise.all([
      this.backend.select('stories', { id }),
      this.backend.select('pages', { story_id: id }),
      this.backend.select('relationships', { story_id: id }),
    ]);
    if (!stories[0]) return null;
    const cutoff = Date.now() - TRASH_DAYS * 86400000;
    const expired = pages.filter((p) => p.deleted_at && new Date(p.deleted_at).getTime() < cutoff);
    for (const p of expired) await this.backend.remove('pages', p.id);
    const gone = new Set(expired.map((p) => p.id));
    await this.upgradeAppearance(id, pages.filter((p) => !gone.has(p.id)));
    return {
      story: stories[0],
      pages: pages.filter((p) => !gone.has(p.id)),
      rels: rels.filter((r) => !gone.has(r.a_id) && !gone.has(r.b_id)),
    };
  }

  // One-time upgrades for Characters made before newer Appearance labels existed.
  // Each is saved as a new Version, so History can undo it, and runs once per Story per browser.
  async upgradeAppearance(storyId, pages) {
    const bodyStep = (fn) => (p) => { const body = fn(p.body); return body && { body }; };
    const steps = [
      ['storydom-appearance-v1-', bodyStep(addAppearanceDetails)],
      ['storydom-appearance-v2-', bodyStep(addHairStyle)],
      ['storydom-first-appearance-v1-', (p) => { const fields = renameFirstAppearance(p.fields); return fields && { fields }; }],
      ['storydom-appears-in-v1-', (p) => { const fields = addAppearsIn(p.fields); return fields && { fields }; }],
    ];
    for (const [prefix, upgrade] of steps) {
      const key = prefix + storyId;
      try { if (localStorage.getItem(key)) continue; } catch { return; }
      for (const p of pages) {
        if (p.type !== 'character' || p.deleted_at) continue;
        const change = upgrade(p);
        if (!change) continue;
        const patch = { ...change, updated_at: now() };
        await this.backend.update('pages', p.id, patch);
        Object.assign(p, patch);
        await this.addVersion(p);
      }
      try { localStorage.setItem(key, '1'); } catch {}
    }
  }

  // ----- Pages -----
  findByTitle(bundle, title, exceptId) {
    const t = norm(title);
    return bundle.pages.find((p) => !p.deleted_at && p.id !== exceptId && norm(p.title) === t);
  }

  newPageData(type, title) {
    const blank = (labels) => labels.map((label) => ({ label, value: label === 'Full name' ? title : '' }));
    const fields = type === 'character' ? blank(CHARACTER_FIELDS) : type === 'book' ? blank(BOOK_FIELDS) : [];
    const body = type === 'character' ? CHARACTER_BODY : type === 'book' ? BOOK_BODY : '';
    return { type, title, fields, body, portrait_id: null };
  }

  async createPage(bundle, data) {
    const title = data.title.trim();
    if (!title) throw new Error('Give the page a title.');
    if (this.findByTitle(bundle, title)) throw new Error(`There's already a page called “${title}”.`);
    const page = { id: uid(), story_id: bundle.story.id, deleted_at: null, created_at: now(), updated_at: now(), ...data, title };
    await this.backend.insert('pages', page);
    await this.addVersion(page);
    bundle.pages.push(page);
    return page;
  }

  async addVersion(page) {
    await this.backend.insert('page_versions', {
      id: uid(), page_id: page.id, story_id: page.story_id, type: page.type, title: page.title,
      fields: page.fields, body: page.body, portrait_id: page.portrait_id, created_at: now(),
    });
  }

  // Saves a Writer's edit: checks the title, keeps a Version, and if the title changed
  // updates every Link to it across the Story.
  async savePage(bundle, page, patch) {
    if (patch.title != null) {
      patch.title = patch.title.trim();
      if (!patch.title) throw new Error('Give the page a title.');
      if (this.findByTitle(bundle, patch.title, page.id)) throw new Error(`There's already a page called “${patch.title}”.`);
    }
    const oldTitle = page.title;
    Object.assign(patch, { updated_at: now() });
    await this.backend.update('pages', page.id, patch);
    Object.assign(page, patch);
    await this.addVersion(page);
    if (patch.title != null && patch.title !== oldTitle) {
      await this.relinkStory(bundle, oldTitle, patch.title);
    }
  }

  async relinkStory(bundle, oldTitle, newTitle) {
    for (const p of bundle.pages) {
      const fix = rewriteLinks(p, oldTitle, newTitle);
      if (!fix) continue;
      await this.backend.update('pages', p.id, fix);
      Object.assign(p, fix);
    }
  }

  async trashPage(page) {
    const patch = { deleted_at: now() };
    await this.backend.update('pages', page.id, patch);
    Object.assign(page, patch);
  }
  async restorePage(bundle, page) {
    let title = page.title;
    if (this.findByTitle(bundle, title, page.id)) {
      let n = 1;
      title = `${page.title} (restored)`;
      while (this.findByTitle(bundle, title, page.id)) title = `${page.title} (restored ${++n})`;
    }
    const patch = { deleted_at: null, title, updated_at: now() };
    await this.backend.update('pages', page.id, patch);
    Object.assign(page, patch);
  }
  async purgePage(bundle, page) {
    await this.backend.remove('pages', page.id);
    bundle.pages = bundle.pages.filter((p) => p.id !== page.id);
    bundle.rels = bundle.rels.filter((r) => r.a_id !== page.id && r.b_id !== page.id);
  }

  async listVersions(pageId) {
    const rows = await this.backend.select('page_versions', { page_id: pageId });
    return rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
  }

  // ----- Relationships -----
  async createRel(bundle, { a_id, b_id, a_label, b_label }) {
    const rel = { id: uid(), story_id: bundle.story.id, a_id, b_id, a_label, b_label, created_at: now() };
    await this.backend.insert('relationships', rel);
    bundle.rels.push(rel);
    return rel;
  }
  async updateRel(rel, patch) {
    await this.backend.update('relationships', rel.id, patch);
    Object.assign(rel, patch);
  }
  async deleteRel(bundle, rel) {
    await this.backend.remove('relationships', rel.id);
    bundle.rels = bundle.rels.filter((r) => r.id !== rel.id);
  }

  // ----- Images -----
  async saveImage(dataUrl) {
    const id = uid();
    await this.backend.insert('images', { id, data: dataUrl, created_at: now() });
    this.images.set(id, dataUrl);
    return id;
  }
  async loadImages(ids) {
    const missing = [...new Set(ids.filter((id) => id && !this.images.has(id)))];
    if (!missing.length) return;
    for (const row of await this.backend.select('images', { id: missing })) this.images.set(row.id, row.data);
  }
  image(id) { return id ? this.images.get(id) : null; }

  // ----- Export / Import -----
  async exportAll() {
    const stories = await this.backend.select('stories');
    const out = { app: 'storydom', format: 1, exported_at: now(), stories: [], images: {} };
    const imageIds = [];
    for (const s of stories) {
      const bundle = await this.openStory(s.id);
      const pages = bundle.pages.filter((p) => !p.deleted_at);
      const live = new Set(pages.map((p) => p.id));
      out.stories.push({
        story: bundle.story,
        pages,
        relationships: bundle.rels.filter((r) => live.has(r.a_id) && live.has(r.b_id)),
      });
      imageIds.push(bundle.story.header_image_id, ...pages.map((p) => p.portrait_id));
    }
    await this.loadImages(imageIds.filter(Boolean));
    for (const id of imageIds) if (id && this.images.has(id)) out.images[id] = this.images.get(id);
    return out;
  }

  // Adds every Story in an Export as new Stories (never overwrites existing ones).
  async importAll(data) {
    if (!data || data.app !== 'storydom' || !Array.isArray(data.stories)) {
      throw new Error("That file isn't a Storydom export.");
    }
    const existing = new Set((await this.listStories()).map((s) => norm(s.title)));
    const imageMap = new Map();
    const newImage = async (oldId) => {
      if (!oldId || !data.images?.[oldId]) return null;
      if (!imageMap.has(oldId)) imageMap.set(oldId, await this.saveImage(data.images[oldId]));
      return imageMap.get(oldId);
    };
    let count = 0;
    for (const entry of data.stories) {
      let title = entry.story.title;
      if (existing.has(norm(title))) title += ' (imported)';
      existing.add(norm(title));
      const story = {
        id: uid(), title, accent: entry.story.accent || '#7a3fd1',
        header_image_id: await newImage(entry.story.header_image_id),
        created_at: entry.story.created_at || now(), updated_at: now(),
      };
      await this.backend.insert('stories', story);
      const idMap = new Map();
      const pages = [];
      for (const p of entry.pages || []) {
        const np = {
          id: uid(), story_id: story.id, type: p.type, title: p.title, fields: p.fields || [], body: p.body || '',
          portrait_id: await newImage(p.portrait_id), deleted_at: null,
          created_at: p.created_at || now(), updated_at: p.updated_at || now(),
        };
        idMap.set(p.id, np.id);
        pages.push(np);
      }
      if (pages.length) await this.backend.insert('pages', pages);
      for (const np of pages) await this.addVersion(np);
      const rels = (entry.relationships || [])
        .filter((r) => idMap.has(r.a_id) && idMap.has(r.b_id))
        .map((r) => ({ id: uid(), story_id: story.id, a_id: idMap.get(r.a_id), b_id: idMap.get(r.b_id),
          a_label: r.a_label || '', b_label: r.b_label || '', created_at: r.created_at || now() }));
      if (rels.length) await this.backend.insert('relationships', rels);
      count++;
    }
    return count;
  }
}

let instance;
export function getStore() {
  instance ||= new Store();
  return instance;
}
