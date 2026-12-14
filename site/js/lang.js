// Reading Minecraft lang files and mod metadata out of mod jars.
import { openZip } from './zip.js';

const LANG_PATH = /^assets\/([^/]+)\/lang\/([^/]+)\.(json|lang)$/i;
const NESTED_JAR = /^META-INF\/(?:jars|jarjar)\/[^/]+\.jar$/i;

/** Parses a JSON lang file. Tolerates a BOM, comments and trailing commas, which some mods ship. */
export function parseJsonLang(text) {
  text = text.replace(/^﻿/, '');
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = JSON.parse(stripJsonNoise(text));
  }
  const out = {};
  if (data && typeof data === 'object' && !Array.isArray(data)) {
    for (const [k, v] of Object.entries(data)) if (typeof v === 'string') out[k] = v;
  }
  return out;
}

function stripJsonNoise(text) {
  let out = '';
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (c === '\\') out += text[++i] ?? '';
      else if (c === '"') inStr = false;
    } else if (c === '"') {
      inStr = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else out += c;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

/** Parses an old-style (1.12 and earlier) key=value lang file. */
export function parseLegacyLang(text) {
  text = text.replace(/^﻿/, '');
  const out = {};
  const escapes = /^#\s*PARSE_ESCAPES\s*$/m.test(text);
  for (const line of text.split(/\r?\n/)) {
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq <= 0) continue;
    let value = line.slice(eq + 1);
    if (escapes) value = value.replace(/\\(n|t|\\)/g, (_, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : '\\'));
    out[line.slice(0, eq)] = value;
  }
  return out;
}

export function serializeLegacyLang(obj) {
  const lines = ['# Korean translation made with lang.plexusmc.net', '#PARSE_ESCAPES'];
  for (const [k, v] of Object.entries(obj)) lines.push(`${k}=${v.replace(/\\/g, '\\\\').replace(/\n/g, '\\n')}`);
  return lines.join('\n') + '\n';
}

/** Formatting tokens a translation must keep: printf placeholders, section-sign colour codes, {0}-style slots. */
const TOKEN = /%(?:\d+\$)?[-#+ 0,(]*\d*(?:\.\d+)?[sdfxXcbheoEgGaA%]|§[0-9a-fk-orA-FK-OR]|\{\d+\}/g;

export function formatTokens(text) {
  return (text.match(TOKEN) || []).map((t) => t.toLowerCase()).sort();
}

/** True when the translation carries the same formatting tokens (and the same number of line breaks). */
export function tokensMatch(source, translation) {
  const a = formatTokens(source);
  const b = formatTokens(translation);
  if (a.length !== b.length || a.some((t, i) => t !== b[i])) return false;
  return source.split('\n').length === translation.split('\n').length;
}

/** Swaps formatting tokens for [[n]] markers before machine translation; restore() puts them back. */
export function protect(text) {
  const tokens = [];
  const masked = text.replace(TOKEN, (t) => `[[${tokens.push(t) - 1}]]`);
  return {
    masked,
    restore: (out) => out.replace(/\[\[\s*(\d+)\s*\]\]/g, (m, n) => tokens[Number(n)] ?? m),
  };
}

/** Short, stable hash of a source string (FNV-1a, 32 bit), stored in packs to spot changed English later. */
export function sourceHash(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function lenientJson(text) {
  try {
    return JSON.parse(text.replace(/^﻿/, ''));
  } catch {
    try {
      return JSON.parse(stripJsonNoise(text.replace(/^﻿/, '')));
    } catch {
      return null;
    }
  }
}

function tomlValue(block, key) {
  const m = block.match(new RegExp(`^\\s*${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'm'));
  return m ? (m[1] ?? m[2]) : undefined;
}

function readToml(text) {
  const modsBlock = text.split(/^\s*\[\[mods\]\]\s*$/m)[1] ?? '';
  const first = modsBlock.split(/^\s*\[/m)[0];
  let mc;
  for (const block of text.split(/^\s*\[\[dependencies\.[^\]]+\]\]\s*$/m).slice(1)) {
    if (tomlValue(block, 'modId') === 'minecraft') {
      mc = tomlValue(block, 'versionRange');
      break;
    }
  }
  return { id: tomlValue(first, 'modId'), name: tomlValue(first, 'displayName'), version: tomlValue(first, 'version'), mc };
}

function mcOf(dep) {
  if (!dep) return undefined;
  if (Array.isArray(dep)) return dep.map(String).join(' ');
  if (typeof dep === 'object') return dep.versions ? mcOf(dep.versions) : undefined;
  return String(dep);
}

async function readMeta(zip, fileName) {
  const meta = { id: undefined, name: undefined, version: undefined, mc: undefined };
  const get = (n) => zip.entries.get(n);
  try {
    if (get('fabric.mod.json')) {
      const j = lenientJson(await zip.readText(get('fabric.mod.json')));
      if (j) Object.assign(meta, { id: j.id, name: j.name, version: j.version, mc: mcOf(j.depends?.minecraft) });
    } else if (get('quilt.mod.json')) {
      const q = lenientJson(await zip.readText(get('quilt.mod.json')))?.quilt_loader;
      if (q) {
        const dep = (q.depends || []).find((d) => d === 'minecraft' || d?.id === 'minecraft');
        Object.assign(meta, { id: q.id, name: q.metadata?.name, version: q.version, mc: mcOf(dep) });
      }
    } else if (get('META-INF/neoforge.mods.toml') || get('META-INF/mods.toml')) {
      Object.assign(meta, readToml(await zip.readText(get('META-INF/neoforge.mods.toml') || get('META-INF/mods.toml'))));
    } else if (get('mcmod.info')) {
      const j = lenientJson(await zip.readText(get('mcmod.info')));
      const m = Array.isArray(j) ? j[0] : j?.modList?.[0];
      if (m) Object.assign(meta, { id: m.modid, name: m.name, version: m.version, mc: m.mcversion });
    }
  } catch {
    // Unreadable metadata: fall back to the file name below.
  }
  if (!meta.version || meta.version.includes('${')) {
    const mf = get('META-INF/MANIFEST.MF');
    if (mf) {
      const v = (await zip.readText(mf)).match(/^Implementation-Version:\s*(.+)$/m)?.[1]?.trim();
      meta.version = v || (meta.version?.includes('${') ? undefined : meta.version);
    }
  }
  meta.name = meta.name || meta.id || fileName.replace(/\.jar$/i, '');
  return meta;
}

/**
 * Reads one mod jar. Returns a list of mods (the jar itself, then any nested jars that carry English text).
 * Each mod: { file, id, name, version, mc, parent, langs: [{ ns, format, en, ko }] }.
 */
export async function readModJar(source, fileName, { parent, depth = 0 } = {}) {
  const zip = await openZip(source);
  // The game's own version jar is not a mod: its Korean lives in the assets folder, not in the jar.
  if (zip.entries.has('version.json') && zip.entries.has('net/minecraft/client/main/Main.class')) return [];
  const meta = await readMeta(zip, fileName);
  const byNs = new Map();
  const nested = [];
  for (const entry of zip.entries.values()) {
    const m = entry.name.match(LANG_PATH);
    if (m) {
      const locale = m[2].toLowerCase();
      if (locale !== 'en_us' && locale !== 'ko_kr') continue;
      const ns = m[1];
      const format = m[3].toLowerCase();
      if (!byNs.has(ns)) byNs.set(ns, { ns, format, en: null, ko: null });
      const slot = byNs.get(ns);
      let parsed;
      try {
        const text = await zip.readText(entry);
        parsed = format === 'json' ? parseJsonLang(text) : parseLegacyLang(text);
      } catch {
        slot.broken = true;
        continue;
      }
      const key = locale === 'en_us' ? 'en' : 'ko';
      // A jar can hold both .json and .lang; prefer JSON, and merge if both exist.
      slot[key] = { ...(slot[key] || {}), ...parsed };
      if (format === 'json') slot.format = 'json';
    } else if (depth === 0 && NESTED_JAR.test(entry.name)) {
      nested.push(entry);
    }
  }
  const langs = [...byNs.values()].filter((l) => l.en && Object.keys(l.en).length).map((l) => ({ ...l, ko: l.ko || {} }));
  const mods = [{ file: fileName, ...meta, parent, langs }];
  for (const entry of nested) {
    try {
      const inner = await readModJar(await zip.read(entry), entry.name.split('/').pop(), { parent: meta.name, depth: 1 });
      mods.push(...inner.filter((m) => m.langs.length));
    } catch {
      // A broken nested jar does not stop the outer one.
    }
  }
  return mods;
}

/** Picks the first Minecraft version number out of a dependency string like ">=1.20.1" or "[1.21,1.22)". */
export function versionHint(mc) {
  if (!mc) return undefined;
  const m = String(mc).match(/\b(\d+\.\d+(?:\.\d+)?)\b/);
  return m ? m[1] : undefined;
}
