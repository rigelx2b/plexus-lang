// Page logic. Everything runs in the browser; files never leave it.
import { t, setLang, getLang } from './i18n.js';
import { readModJar, tokensMatch, protect, sourceHash, versionHint, parseJsonLang } from './lang.js';
import { openZip } from './zip.js';
import { readOldPack, buildPack, PACK_VERSIONS, formatForVersion } from './pack.js';
import { buildGlossary, glossaryIndex, enFromVersionJar, koFromAssetsFolder } from './glossary.js';

const $ = (s) => document.querySelector(s);
const root = document.documentElement;
const KEY = {
  work: 'plexus-lang.work.v1',
  gloss: 'plexus-lang.glossary.v1',
  theme: 'plexus-lang.theme',
  lang: 'plexus-lang.lang',
};
const PAGE = 100;

function loadJSON(key) {
  try {
    return JSON.parse(localStorage.getItem(key) || 'null');
  } catch {
    return null;
  }
}
function saveJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

const state = {
  mods: [],
  rows: [],
  rowById: new Map(),
  seenFiles: new Set(),
  old: null,
  // Saved translations: id -> { k: korean, s: 'mt' | 'v' | undefined, h: hash of the English it was made from }.
  work: loadJSON(KEY.work) || {},
  gloss: null,
  glossLabel: '',
  pendingEn: null,
  pendingKo: null,
  filter: 'empty',
  mod: 'all',
  q: '',
  list: [],
  shown: 0,
  translator: null,
  stop: false,
  busy: false,
  versionTouched: false,
  nameTouched: false,
  mtAvailability: 'checking',
  nodes: new Map(),
};

/* ---------- Helpers ---------- */

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) node.append(c);
  return node;
}
const fmt = (n) => n.toLocaleString(getLang() === 'ko' ? 'ko-KR' : 'en-US');

function setProgress(node, done, total, label) {
  node.hidden = false;
  node.querySelector('i').style.setProperty('--p', `${total ? Math.round((done / total) * 100) : 0}%`);
  node.querySelector('span').textContent = label;
}

/* ---------- Row model ---------- */

function isTodo(row) {
  const k = row.modKo;
  // Some mods ship a ko_kr that just repeats the English; count those lines as untranslated.
  return k === undefined || k === '' || (k === row.en && /[A-Za-z]/.test(k));
}
function workOf(row) {
  return state.work[row.id];
}
function valueOf(row) {
  const w = workOf(row);
  if (w) return w.k;
  return row.oldKo ?? '';
}
function sourceOf(row) {
  const w = workOf(row);
  if (w) return w.k ? w.s || 'me' : '';
  return row.oldKo ? 'old' : '';
}
function flagsOf(row) {
  const v = valueOf(row);
  const cacheKey = `${v}\u0000${state.gloss ? state.glossLabel : ''}`;
  if (row.fk === cacheKey) return row.flags;
  const flags = [];
  if (v && !tokensMatch(row.en, v)) flags.push('tokens');
  if (v && state.gloss && state.gloss.missing(row.en, v).length) flags.push('terms');
  if (row.oldHash && row.oldHash !== row.hash && workOf(row)?.h !== row.hash) flags.push('changed');
  row.fk = cacheKey;
  row.flags = flags;
  return flags;
}

function rebuildRows() {
  const rows = [];
  const byId = new Map();
  for (const mod of state.mods) {
    for (const lang of mod.langs) {
      const oldKo = state.old?.ko.get(lang.ns);
      const oldHash = state.old?.hashes.get(lang.ns);
      for (const [key, en] of Object.entries(lang.en)) {
        const id = `${lang.ns}\u0000${key}`;
        if (byId.has(id)) continue;
        const row = { id, ns: lang.ns, key, en, hash: sourceHash(en), mod, modKo: lang.ko[key], oldKo: oldKo?.[key], oldHash: oldHash?.[key] };
        rows.push(row);
        byId.set(id, row);
      }
    }
  }
  state.rows = rows;
  state.rowById = byId;
}

function matches(row) {
  if (state.mod !== 'all' && row.mod.uid !== state.mod) return false;
  const todo = isTodo(row);
  switch (state.filter) {
    case 'empty':
      if (!todo || valueOf(row)) return false;
      break;
    case 'todo':
      if (!todo) return false;
      break;
    case 'check':
      if (!todo || !flagsOf(row).length) return false;
      break;
    case 'mt':
      if (workOf(row)?.s !== 'mt' || !workOf(row)?.k) return false;
      break;
  }
  if (state.q) {
    const q = state.q;
    if (!row.key.toLowerCase().includes(q) && !row.en.toLowerCase().includes(q) && !valueOf(row).toLowerCase().includes(q)) return false;
  }
  return true;
}

/* ---------- Saving ---------- */

let saveTimer = 0;
let statsTimer = 0;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    if (!saveJSON(KEY.work, state.work) && !state.storageWarned) {
      state.storageWarned = true;
      note(t('storageFull'), 'warn');
    }
  }, 400);
}
function scheduleStats() {
  clearTimeout(statsTimer);
  statsTimer = setTimeout(() => {
    renderStats();
    renderMods();
    renderAssistCounts();
  }, 300);
}

function setWork(row, value, source) {
  if (!value && !row.oldKo) delete state.work[row.id];
  else state.work[row.id] = source ? { k: value, s: source, h: row.hash } : { k: value, h: row.hash };
}

/* ---------- Reading files ---------- */

function note(text, kind = '') {
  $('#log').append(el('li', { class: kind, text }));
}

async function collectFromItems(items) {
  const files = [];
  const walk = async (entry) => {
    if (entry.isFile) {
      files.push(await new Promise((res, rej) => entry.file(res, rej)));
    } else if (entry.isDirectory) {
      const reader = entry.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const e of batch) await walk(e);
      }
    }
  };
  const entries = [...items].map((i) => i.webkitGetAsEntry?.()).filter(Boolean);
  for (const e of entries) await walk(e);
  return files;
}

async function addFiles(fileList) {
  const files = [...fileList].filter((f) => /\.(jar|zip)$/i.test(f.name));
  if (!files.length || state.busy) return;
  state.busy = true;
  const prog = $('#read-progress');
  let skipped = 0;
  let uid = state.mods.length;
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    setProgress(prog, i, files.length, t('reading', { done: i, total: files.length }));
    const sig = `${f.name}\u0000${f.size}\u0000${f.lastModified}`;
    if (state.seenFiles.has(sig)) continue;
    state.seenFiles.add(sig);
    try {
      if (/\.zip$/i.test(f.name)) {
        const zip = await openZip(f);
        if (zip.entries.has('pack.mcmeta')) {
          const old = await readOldPack(f);
          state.old = mergeOld(state.old, old);
          const count = [...old.ko.values()].reduce((s, o) => s + Object.keys(o).length, 0);
          note(`${f.name} · ${t('oldPackLoaded', { count: fmt(count) })}`, 'ok');
          continue;
        }
      }
      const mods = await readModJar(f, f.name);
      const useful = mods.filter((m) => m.langs.length);
      if (!useful.length) skipped++;
      for (const m of useful) state.mods.push({ ...m, uid: `m${uid++}` });
    } catch (e) {
      note(t('readFailed', { file: f.name, error: e.message || e }), 'warn');
    }
  }
  setProgress(prog, files.length, files.length, t('reading', { done: files.length, total: files.length }));
  setTimeout(() => (prog.hidden = true), 600);
  if (skipped) note(t('noLang', { file: `${fmt(skipped)} × .jar` }));
  state.mods.sort((a, b) => (a.parent ? 1 : 0) - (b.parent ? 1 : 0) || a.name.localeCompare(b.name));
  state.busy = false;
  rebuildRows();
  guessVersion();
  refreshAll();
}

function mergeOld(a, b) {
  if (!a) return b;
  for (const [ns, obj] of b.ko) a.ko.set(ns, { ...(a.ko.get(ns) || {}), ...obj });
  for (const [ns, obj] of b.hashes) a.hashes.set(ns, { ...(a.hashes.get(ns) || {}), ...obj });
  return a;
}

/* ---------- Rendering ---------- */

function refreshAll() {
  const has = state.mods.length > 0;
  $('#s-mods').hidden = !has;
  $('#s-tr').hidden = !has;
  $('#s-pack').hidden = !has;
  $('#btn-clear').hidden = !has && !state.old;
  renderStats();
  renderMods();
  renderModSelect();
  renderFilters();
  renderList();
  renderAssistCounts();
}

function counts(rows) {
  let todo = 0;
  let left = 0;
  let mine = 0;
  let translated = 0;
  for (const r of rows) {
    const v = valueOf(r);
    if (isTodo(r)) {
      todo++;
      if (!v) left++;
    }
    if (!isTodo(r) || v) translated++;
    if (workOf(r)?.k) mine++;
  }
  return { todo, left, mine, translated, total: rows.length };
}

function renderStats() {
  const c = counts(state.rows);
  const mods = state.mods.filter((m) => !m.parent).length;
  const dl = $('#stats');
  dl.replaceChildren(
    ...[
      [t('statMods'), mods],
      [t('statTodo'), c.todo],
      [t('statLeft'), c.left],
      [t('statDone'), c.mine],
    ].map(([k, v]) => el('div', {}, el('dt', { text: k }), el('dd', { text: fmt(v) }))),
  );
}

function modRows(mod) {
  return state.rows.filter((r) => r.mod === mod);
}

function renderMods() {
  const tbody = $('#mod-rows');
  const all = counts(state.rows);
  const mk = (uid, name, sub, c) => {
    const pct = c.total ? Math.floor((c.translated / c.total) * 100) : 100;
    const bar = el('i');
    bar.style.setProperty('--w', `${pct}%`);
    return el(
      'tr',
      { 'data-uid': uid, 'aria-selected': String(state.mod === uid), tabindex: '0' },
      el('td', {}, el('span', { class: 'name', text: name }), sub ? el('small', { text: sub }) : null),
      el('td', { class: 'n', text: fmt(c.total) }),
      el('td', {}, el('div', { class: 'rate' }, el("span", { class: "meter" }, bar), el('b', { text: `${pct}%` }))),
      el('td', { class: 'n', text: fmt(c.left) }),
    );
  };
  const trs = [mk('all', t('allMods'), '', all)];
  for (const m of state.mods) {
    const sub = [m.version, m.parent ? t('nestedIn', { parent: m.parent }) : m.file].filter(Boolean).join(' · ');
    trs.push(mk(m.uid, m.name, sub, counts(modRows(m))));
  }
  tbody.replaceChildren(...trs);
}

function renderModSelect() {
  const sel = $('#mod-select');
  const opts = [el('option', { value: 'all', text: t('allMods') })];
  for (const m of state.mods) opts.push(el('option', { value: m.uid, text: m.parent ? `↳ ${m.name}` : m.name }));
  sel.replaceChildren(...opts);
  sel.value = state.mod;
}

function renderFilters() {
  for (const b of $('#filters').querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.f === state.filter));
}

function renderList() {
  state.list = state.rows.filter(matches);
  state.shown = 0;
  state.nodes = new Map();
  $('#rows').replaceChildren();
  if (!state.list.length) {
    const done = state.filter === 'empty' && state.mod !== 'all' && !state.q;
    $('#rows').append(el('li', { class: 'empty', text: done ? t('noRowsDone') : t('noRows') }));
  }
  showMore();
}

function showMore() {
  const next = state.list.slice(state.shown, state.shown + PAGE);
  $('#rows').append(...next.map(rowNode));
  state.shown += next.length;
  const rest = state.list.length - state.shown;
  $('#more').hidden = rest <= 0;
  $('#more').textContent = t('showMore', { count: fmt(Math.min(rest, PAGE)) });
  $('#count').textContent = state.list.length ? t('showing', { shown: fmt(state.shown), total: fmt(state.list.length) }) : '';
}

function rowNode(row) {
  const v = valueOf(row);
  const ta = el('textarea', { lang: 'ko', rows: '1', placeholder: t('placeholderKo'), 'aria-label': `${row.key} · ${t('placeholderKo')}`, spellcheck: 'false' });
  ta.value = v;
  const li = el(
    'li',
    { class: 'tr', 'data-id': row.id },
    el('div', { class: 'meta' }, el('span', { class: 'key', text: row.key }), el('span', { class: 'tag mod', text: row.mod.name }), el('span', { class: 'srcs' })),
    el('p', { class: 'src', lang: 'en', text: row.en }),
    ta,
    !isTodo(row) ? el('p', { class: 'has', text: t('modHasKo', { ko: row.modKo }) }) : null,
    el('div', { class: 'extra' }),
  );
  decorate(li, row);
  state.nodes.set(row.id, li);
  return li;
}

function decorate(li, row) {
  const v = valueOf(row);
  const flags = flagsOf(row);
  li.classList.toggle('filled', Boolean(v) && !flags.length);
  li.classList.toggle('flagged', flags.length > 0);
  const src = sourceOf(row);
  const srcTag = { mt: ['mt', t('flagMt')], v: ['ok', t('flagVanilla')], old: ['info', t('flagOld')] }[src];
  li.querySelector('.srcs').replaceChildren(srcTag ? el('span', { class: `tag ${srcTag[0]}`, text: srcTag[1] }) : '');
  const extra = [];
  if (flags.includes('tokens')) extra.push(el('span', { class: 'tag warn', title: t('flagTokensTip'), text: t('flagTokens') }));
  if (flags.includes('changed')) extra.push(el('span', { class: 'tag warn', title: t('flagChangedTip'), text: t('flagChanged') }));
  if (state.gloss) {
    const missing = new Set(v ? state.gloss.missing(row.en, v).map((x) => x.ko) : []);
    if (missing.size) extra.push(el('span', { class: 'tag warn', text: t('flagTerms') }));
    for (const term of state.gloss.find(row.en)) {
      extra.push(el('button', { type: 'button', class: `tag term${missing.has(term.ko) ? ' miss' : ''}`, 'data-term': term.ko, text: t('useTerm', term) }));
    }
  }
  li.querySelector('.extra').replaceChildren(...extra);
}

function decorateById(id) {
  const li = state.nodes.get(id);
  if (!li?.isConnected) return;
  const row = state.rowById.get(id);
  li.querySelector('textarea').value = valueOf(row);
  decorate(li, row);
}

/* ---------- Machine draft (Chrome's on-device Translator API) ---------- */

const MT_OPTS = { sourceLanguage: 'en', targetLanguage: 'ko' };

async function checkTranslator() {
  if (!('Translator' in self)) state.mtAvailability = 'unavailable';
  else {
    try {
      state.mtAvailability = await self.Translator.availability(MT_OPTS);
    } catch {
      state.mtAvailability = 'unavailable';
    }
  }
  renderAssistCounts();
}

function emptyRowsInScope() {
  return state.rows.filter((r) => (state.mod === 'all' || r.mod.uid === state.mod) && isTodo(r) && !valueOf(r));
}

function renderAssistCounts() {
  const a = state.mtAvailability;
  const status = { checking: 'mtChecking', available: 'mtReady', downloadable: 'mtDownload', downloading: 'mtDownload' }[a] || 'mtNone';
  $('#mt-status').textContent = t(status);
  const empty = emptyRowsInScope();
  const run = $('#mt-run');
  run.hidden = !['available', 'downloadable', 'downloading'].includes(a) || state.translating;
  run.disabled = !empty.length;
  run.textContent = t('mtRun', { count: fmt(empty.length) });
  // Lines that are exactly a vanilla string.
  const vbtn = $('#vanilla-run');
  if (state.gloss) {
    const n = empty.filter((r) => state.gloss.exact(r.en)).length;
    vbtn.hidden = false;
    vbtn.disabled = !n;
    vbtn.textContent = t('vanillaRun', { count: fmt(n) });
  } else vbtn.hidden = true;
  renderGlossStatus();
}

async function translateOne(translator, text) {
  const parts = text.split('\n');
  const out = [];
  for (const part of parts) {
    if (!/[A-Za-z]/.test(part)) {
      out.push(part);
      continue;
    }
    const p = protect(part);
    out.push(p.restore(await translator.translate(p.masked)));
  }
  return out.join('\n');
}

async function runMt() {
  const rows = emptyRowsInScope();
  if (!rows.length) return;
  state.translating = true;
  state.stop = false;
  $('#mt-stop').hidden = false;
  $('#mt-msg').textContent = '';
  renderAssistCounts();
  const prog = $('#mt-progress');
  let done = 0;
  try {
    if (!state.translator) {
      state.translator = await self.Translator.create({
        ...MT_OPTS,
        monitor(m) {
          m.addEventListener('downloadprogress', (e) => setProgress(prog, e.loaded, 1, t('mtModel', { pct: Math.round(e.loaded * 100) })));
        },
      });
      state.mtAvailability = 'available';
    }
    const cache = new Map();
    for (const row of rows) {
      if (state.stop) break;
      if (valueOf(row)) continue;
      let ko = cache.get(row.en);
      if (ko === undefined) {
        ko = await translateOne(state.translator, row.en);
        cache.set(row.en, ko);
      }
      setWork(row, ko, 'mt');
      done++;
      decorateById(row.id);
      if (done % 10 === 0 || done === rows.length) {
        setProgress(prog, done, rows.length, t('mtProgress', { done: fmt(done), total: fmt(rows.length) }));
        scheduleSave();
      }
    }
    $('#mt-msg').textContent = t('mtDone', { count: fmt(done) });
  } catch (e) {
    $('#mt-msg').textContent = t('mtFailed', { error: e.message || e });
  } finally {
    state.translating = false;
    $('#mt-stop').hidden = true;
    setTimeout(() => (prog.hidden = true), 800);
    scheduleSave();
    renderStats();
    renderMods();
    renderAssistCounts();
  }
}

function fillVanilla() {
  let n = 0;
  for (const row of emptyRowsInScope()) {
    const ko = state.gloss.exact(row.en);
    if (!ko) continue;
    setWork(row, ko, 'v');
    decorateById(row.id);
    n++;
  }
  scheduleSave();
  $('#vanilla-msg').textContent = t('vanillaDone', { count: fmt(n) });
  renderStats();
  renderMods();
  renderAssistCounts();
}

/* ---------- Glossary ---------- */

function loadGlossary() {
  const data = loadJSON(KEY.gloss);
  if (data?.terms) useGlossary(data, false);
}

function useGlossary(data, persist) {
  state.gloss = glossaryIndex(data);
  state.glossLabel = data.label || '';
  if (persist && !saveJSON(KEY.gloss, data)) {
    // Too big to keep: it still works until the page closes.
  }
  for (const r of state.rows) r.fk = undefined;
}

function renderGlossStatus() {
  const s = $('#gloss-status');
  const pill = $('#gloss-pill');
  if (state.gloss) {
    s.textContent = t('glossReady', { count: fmt(state.gloss.size), label: state.glossLabel });
    pill.hidden = false;
    pill.textContent = fmt(state.gloss.size);
    $('#gloss-clear').hidden = false;
  } else {
    pill.hidden = true;
    $('#gloss-clear').hidden = true;
    s.textContent = state.pendingEn ? t('glossNeedKo') : state.pendingKo ? t('glossNeedEn') : '';
  }
}

async function glossInput(kind, input) {
  try {
    if (kind === 'en') {
      const f = input.files[0];
      if (!f) return;
      state.pendingEn = { map: await enFromVersionJar(f), label: f.name.replace(/\.jar$/i, '') };
    } else if (kind === 'dir') {
      if (!input.files.length) return;
      const r = await koFromAssetsFolder(input.files);
      state.pendingKo = { map: r.ko, label: r.index };
    } else {
      const f = input.files[0];
      if (!f) return;
      state.pendingKo = { map: parseJsonLang(await f.text()), label: f.name };
    }
    if (state.pendingEn && state.pendingKo) {
      const data = buildGlossary(state.pendingEn.map, state.pendingKo.map);
      data.label = state.pendingEn.label;
      useGlossary(data, true);
      state.pendingEn = state.pendingKo = null;
      renderList();
    }
    renderAssistCounts();
  } catch (e) {
    $('#gloss-status').textContent = t('glossFailed', { error: e.message || e });
  } finally {
    input.value = '';
  }
}

/* ---------- Pack ---------- */

function renderVersionSelect() {
  const sel = $('#pack-version');
  const keep = sel.value;
  sel.replaceChildren(...PACK_VERSIONS.map(([label, format]) => el('option', { value: String(format), text: label })));
  sel.value = keep || '15';
}

function guessVersion() {
  if (state.versionTouched) return;
  const tally = new Map();
  for (const m of state.mods) {
    const f = formatForVersion(versionHint(m.mc));
    if (f) tally.set(f, (tally.get(f) || 0) + 1);
  }
  const best = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
  if (best) $('#pack-version').value = String(best[0]);
}

async function packIcon() {
  try {
    const img = new Image();
    img.src = 'favicon.svg';
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    g.imageSmoothingEnabled = false;
    g.drawImage(img, 0, 0, 128, 128);
    const blob = await new Promise((res) => c.toBlob(res, 'image/png'));
    return blob ? new Uint8Array(await blob.arrayBuffer()) : undefined;
  } catch {
    return undefined;
  }
}

async function downloadPack() {
  const translations = new Map();
  const hashes = new Map();
  if (state.old) {
    for (const [ns, obj] of state.old.ko) translations.set(ns, { ...obj });
    for (const [ns, obj] of state.old.hashes) hashes.set(ns, { ...obj });
  }
  const put = (map, ns, key, value) => {
    if (!map.has(ns)) map.set(ns, {});
    map.get(ns)[key] = value;
  };
  for (const row of state.rows) {
    const w = workOf(row);
    if (!w) continue;
    if (w.k) {
      put(translations, row.ns, row.key, w.k);
      put(hashes, row.ns, row.key, row.hash);
    } else {
      delete translations.get(row.ns)?.[row.key];
      delete hashes.get(row.ns)?.[row.key];
    }
  }
  const count = [...translations.values()].reduce((s, o) => s + Object.keys(o).length, 0);
  if (!count) {
    $('#pack-msg').textContent = t('packEmpty');
    return;
  }
  const name = $('#pack-name').value.trim() || t('packNameDefault');
  const blob = await buildPack({
    translations,
    hashes,
    format: Number($('#pack-version').value),
    description: `${name} · lang.plexusmc.net`,
    icon: await packIcon(),
  });
  // ASCII file name: some browsers drop non-ASCII download names. The pack's own name stays in pack.mcmeta.
  const slug = name.normalize('NFKD').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48);
  const a = el('a', { href: URL.createObjectURL(blob), download: `${slug || 'ko_kr-mod-pack'}.zip` });
  document.body.append(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 1000);
  $('#pack-msg').textContent = t('packMade', { count: fmt(count) });
}

/* ---------- Language and theme ---------- */

function applyLang(lang) {
  setLang(lang);
  root.lang = lang;
  for (const n of document.querySelectorAll('[data-i18n]')) n.textContent = t(n.dataset.i18n);
  for (const n of document.querySelectorAll('[data-i18n-placeholder]')) n.placeholder = t(n.dataset.i18nPlaceholder);
  for (const n of document.querySelectorAll('[data-i18n-aria]')) n.setAttribute('aria-label', t(n.dataset.i18nAria));
  $('#lang-toggle').lang = lang === 'ko' ? 'en' : 'ko';
  if (!state.nameTouched) $('#pack-name').value = t('packNameDefault');
  document.title = `${t('title')} · lang.plexusmc.net`;
  applyThemeLabel();
  if (state.mods.length) refreshAll();
  else renderAssistCounts();
}

function applyThemeLabel() {
  const dark = root.dataset.theme === 'dark';
  $('#theme-toggle').setAttribute('aria-label', dark ? t('themeLight') : t('themeDark'));
  $('#theme-toggle').title = dark ? t('themeLight') : t('themeDark');
}

/* ---------- Events ---------- */

function wire() {
  $('#lang-toggle').addEventListener('click', () => {
    const next = getLang() === 'ko' ? 'en' : 'ko';
    try {
      localStorage.setItem(KEY.lang, next);
    } catch {}
    applyLang(next);
  });
  $('#theme-toggle').addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    try {
      localStorage.setItem(KEY.theme, next);
    } catch {}
    applyThemeLabel();
  });

  const drop = $('#drop');
  $('#pick-files').addEventListener('change', (e) => {
    addFiles(e.target.files);
    e.target.value = '';
  });
  $('#btn-files').addEventListener('click', () => $('#pick-files').click());
  $('#btn-folder').addEventListener('click', () => $('#pick-folder').click());
  $('#pick-folder').addEventListener('change', (e) => {
    addFiles(e.target.files);
    e.target.value = '';
  });
  for (const ev of ['dragenter', 'dragover']) {
    document.addEventListener(ev, (e) => {
      if (!e.dataTransfer?.types?.includes('Files')) return;
      e.preventDefault();
      drop.classList.add('over');
    });
  }
  document.addEventListener('dragleave', (e) => {
    if (!e.relatedTarget) drop.classList.remove('over');
  });
  document.addEventListener('drop', async (e) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    drop.classList.remove('over');
    const items = e.dataTransfer.items;
    const files = items && items[0]?.webkitGetAsEntry ? await collectFromItems(items) : e.dataTransfer.files;
    addFiles(files);
  });
  $('#btn-clear').addEventListener('click', () => {
    state.mods = [];
    state.old = null;
    state.seenFiles.clear();
    state.mod = 'all';
    $('#log').replaceChildren();
    rebuildRows();
    refreshAll();
  });

  $('#mod-rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-uid]');
    if (!tr) return;
    state.mod = tr.dataset.uid;
    $('#mod-select').value = state.mod;
    renderMods();
    renderList();
    renderAssistCounts();
    $('#s-tr').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  $('#mod-rows').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.target.closest('tr[data-uid]')?.click();
    }
  });
  $('#mod-select').addEventListener('change', (e) => {
    state.mod = e.target.value;
    renderMods();
    renderList();
    renderAssistCounts();
  });
  $('#filters').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-f]');
    if (!b) return;
    state.filter = b.dataset.f;
    renderFilters();
    renderList();
  });
  let qTimer = 0;
  $('#q').addEventListener('input', (e) => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => {
      state.q = e.target.value.trim().toLowerCase();
      renderList();
    }, 200);
  });
  $('#more').addEventListener('click', showMore);

  $('#rows').addEventListener('input', (e) => {
    if (e.target.tagName !== 'TEXTAREA') return;
    const li = e.target.closest('li[data-id]');
    const row = state.rowById.get(li.dataset.id);
    setWork(row, e.target.value);
    decorate(li, row);
    scheduleSave();
    scheduleStats();
  });
  $('#rows').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-term]');
    if (!b) return;
    const ta = b.closest('li').querySelector('textarea');
    const s = ta.selectionStart ?? ta.value.length;
    const end = ta.selectionEnd ?? s;
    ta.setRangeText(b.dataset.term, s, end, 'end');
    ta.focus();
    ta.dispatchEvent(new Event('input', { bubbles: true }));
  });

  $('#mt-run').addEventListener('click', runMt);
  $('#mt-stop').addEventListener('click', () => (state.stop = true));
  $('#vanilla-run').addEventListener('click', fillVanilla);
  $('#gloss-en').addEventListener('change', (e) => glossInput('en', e.target));
  $('#gloss-ko-dir').addEventListener('change', (e) => glossInput('dir', e.target));
  $('#gloss-ko-file').addEventListener('change', (e) => glossInput('file', e.target));
  $('#gloss-clear').addEventListener('click', () => {
    state.gloss = null;
    try {
      localStorage.removeItem(KEY.gloss);
    } catch {}
    for (const r of state.rows) r.fk = undefined;
    renderList();
    renderAssistCounts();
  });

  $('#pack-version').addEventListener('change', () => (state.versionTouched = true));
  $('#pack-name').addEventListener('input', () => (state.nameTouched = true));
  $('#pack-dl').addEventListener('click', downloadPack);
  $('#reset-work').addEventListener('click', () => {
    if (!confirm(t('resetConfirm'))) return;
    state.work = {};
    try {
      localStorage.removeItem(KEY.work);
    } catch {}
    refreshAll();
  });
}

renderVersionSelect();
loadGlossary();
wire();
applyLang(root.lang === 'en' ? 'en' : 'ko');
checkTranslator();
