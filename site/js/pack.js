// Building the Korean resource pack, and reading one made earlier.
import { openZip, writeZip } from './zip.js';
import { parseJsonLang, parseLegacyLang, serializeLegacyLang } from './lang.js';

/** Minecraft versions and their resource pack formats (Java Edition). */
export const PACK_VERSIONS = [
  ['26.4', 104],
  ['26.3', 97],
  ['26.2', 88],
  ['26.1 – 26.1.2', 84],
  ['1.21.11', 75],
  ['1.21.9 – 1.21.10', 69],
  ['1.21.7 – 1.21.8', 64],
  ['1.21.6', 63],
  ['1.21.5', 55],
  ['1.21.4', 46],
  ['1.21.2 – 1.21.3', 42],
  ['1.21 – 1.21.1', 34],
  ['1.20.5 – 1.20.6', 32],
  ['1.20.3 – 1.20.4', 22],
  ['1.20.2', 18],
  ['1.20 – 1.20.1', 15],
  ['1.19.4', 13],
  ['1.19.3', 12],
  ['1.19 – 1.19.2', 9],
  ['1.18 – 1.18.2', 8],
  ['1.17 – 1.17.1', 7],
  ['1.16.2 – 1.16.5', 6],
  ['1.15 – 1.16.1', 5],
  ['1.13 – 1.14.4', 4],
  ['1.11 – 1.12.2', 3],
];

function versionNumbers(label) {
  return label.split(/\s*–\s*/).map((v) => v.split('.').map(Number));
}
function cmp(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Pack format for a version string such as "1.20.1" (undefined when unknown). */
export function formatForVersion(v) {
  if (!v) return undefined;
  const want = v.split('.').map(Number);
  if (want.some(Number.isNaN)) return undefined;
  for (const [label, format] of PACK_VERSIONS) {
    const [lo, hi = lo] = versionNumbers(label);
    if (cmp(want, lo) >= 0 && cmp(want, hi) <= 0) return format;
  }
  // Newer than the newest listed version: use the newest format.
  if (cmp(want, versionNumbers(PACK_VERSIONS[0][0])[0]) > 0) return PACK_VERSIONS[0][1];
  return undefined;
}

/** pack.mcmeta for one format: pack_format up to 64, min_format/max_format from 69 (1.21.9) on. */
export function packMeta(format, description) {
  const pack = format >= 65 ? { min_format: format, max_format: format, description } : { pack_format: format, description };
  return JSON.stringify({ pack }, null, 2) + '\n';
}

/**
 * Builds the pack zip.
 * translations: Map<ns, { [key]: korean }>, hashes: Map<ns, { [key]: sourceHash }>.
 */
export async function buildPack({ translations, hashes, format, description, icon }) {
  const legacy = format <= 3;
  const files = [{ name: 'pack.mcmeta', data: packMeta(format, description) }];
  if (icon) files.push({ name: 'pack.png', data: icon });
  const sources = {};
  for (const ns of [...translations.keys()].sort()) {
    const entries = translations.get(ns);
    const keys = Object.keys(entries).sort();
    if (!keys.length) continue;
    const sorted = Object.fromEntries(keys.map((k) => [k, entries[k]]));
    files.push(
      legacy
        ? { name: `assets/${ns}/lang/ko_kr.lang`, data: serializeLegacyLang(sorted) }
        : { name: `assets/${ns}/lang/ko_kr.json`, data: JSON.stringify(sorted, null, 2) + '\n' },
    );
    const h = hashes.get(ns);
    if (h) {
      const kept = Object.fromEntries(keys.filter((k) => h[k]).map((k) => [k, h[k]]));
      if (Object.keys(kept).length) sources[ns] = kept;
    }
  }
  // Short hashes of the English each line was translated from, so the next update can show what changed.
  files.push({ name: 'plexus-lang.json', data: JSON.stringify({ tool: 'lang.plexusmc.net', version: 1, sources }) + '\n' });
  return writeZip(files);
}

/** Reads a Korean resource pack made earlier: { ko: Map<ns, obj>, hashes: Map<ns, obj> }. */
export async function readOldPack(source) {
  const zip = await openZip(source);
  const ko = new Map();
  const hashes = new Map();
  for (const entry of zip.entries.values()) {
    const m = entry.name.match(/^assets\/([^/]+)\/lang\/ko_kr\.(json|lang)$/i);
    if (!m) continue;
    const text = await zip.readText(entry);
    const parsed = m[2].toLowerCase() === 'json' ? parseJsonLang(text) : parseLegacyLang(text);
    ko.set(m[1], { ...(ko.get(m[1]) || {}), ...parsed });
  }
  const meta = zip.entries.get('plexus-lang.json');
  if (meta) {
    try {
      const j = JSON.parse(await zip.readText(meta));
      for (const [ns, obj] of Object.entries(j.sources || {})) hashes.set(ns, obj);
    } catch {
      // A broken metadata file only loses the "English changed" marks.
    }
  }
  return { ko, hashes };
}
