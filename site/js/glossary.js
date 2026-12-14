// Official Minecraft terms (vanilla en_us -> ko_kr), loaded from the player's own game files.
import { openZip } from './zip.js';
import { parseJsonLang } from './lang.js';

// Names worth enforcing: blocks, items, mobs, enchantments, effects, biomes.
const TERM_KEY = /^(block|item|entity|enchantment|effect|biome)\.minecraft\.[a-z0-9_]+$/;

/** Builds { terms: [[en, ko]], exact: [[en, ko]] } from the vanilla en_us and ko_kr maps. */
export function buildGlossary(en, ko) {
  const terms = new Map();
  const exact = new Map();
  for (const key of Object.keys(en).sort()) {
    const e = en[key];
    const k = ko[key];
    if (!k || !e || e === k) continue;
    if (e.length <= 200 && !exact.has(e)) exact.set(e, k);
    if (!TERM_KEY.test(key)) continue;
    if (e.length > 32 || e.split(/\s+/).length > 3 || /[%§{]/.test(e)) continue;
    const low = e.toLowerCase();
    if (!terms.has(low)) terms.set(low, [e, k]);
  }
  return { terms: [...terms.values()], exact: [...exact.entries()] };
}

/** Wraps stored glossary data with lookup helpers. */
export function glossaryIndex(data) {
  if (!data || !data.terms?.length) return null;
  const byLower = new Map(data.terms.map(([e, k]) => [e.toLowerCase(), k]));
  const sorted = [...byLower.keys()].sort((a, b) => b.length - a.length);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b(?:${sorted.map(esc).join('|')})\\b`, 'gi');
  const exact = new Map(data.exact || []);
  return {
    size: byLower.size,
    /** Terms found in an English string, each once: [{ en, ko }]. */
    find(text) {
      const seen = new Map();
      for (const m of text.matchAll(re)) {
        const low = m[0].toLowerCase();
        if (!seen.has(low)) seen.set(low, { en: m[0], ko: byLower.get(low) });
      }
      return [...seen.values()];
    },
    /** Official translation when the whole string is a vanilla string. */
    exact: (text) => exact.get(text),
    /** Terms in the source whose official Korean the translation does not use. */
    missing(source, translation) {
      if (!translation) return [];
      return this.find(source).filter((t) => !translation.includes(t.ko));
    },
  };
}

/** Reads en_us.json out of a Minecraft version jar (.minecraft/versions/<v>/<v>.jar). */
export async function enFromVersionJar(file) {
  const zip = await openZip(file);
  const entry = zip.entries.get('assets/minecraft/lang/en_us.json');
  if (!entry) throw new Error('no en_us.json in this jar');
  return parseJsonLang(await zip.readText(entry));
}

/**
 * Finds ko_kr.json in a picked .minecraft/assets folder: asset indexes name it by hash under objects/.
 * files: the FileList from a directory picker (webkitRelativePath set). Uses the newest index that has it.
 */
export async function koFromAssetsFolder(files) {
  const list = [...files];
  const byPath = new Map(list.map((f) => [f.webkitRelativePath.split('/').slice(1).join('/'), f]));
  const indexes = list
    .filter((f) => /(^|\/)indexes\/[^/]+\.json$/.test(f.webkitRelativePath))
    .sort((a, b) => b.lastModified - a.lastModified);
  for (const idx of indexes) {
    let hash;
    try {
      hash = JSON.parse(await idx.text()).objects?.['minecraft/lang/ko_kr.json']?.hash;
    } catch {
      continue;
    }
    if (!hash) continue;
    const obj = byPath.get(`objects/${hash.slice(0, 2)}/${hash}`) || list.find((f) => f.name === hash);
    if (obj) return { ko: parseJsonLang(await obj.text()), index: idx.name.replace(/\.json$/, '') };
  }
  throw new Error('ko_kr.json not found in this folder');
}
