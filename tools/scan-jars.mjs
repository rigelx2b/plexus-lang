// Reads real mod jars with the same code the page uses and prints what it found: name, version, lines, Korean coverage.
// Usage: node tools/scan-jars.mjs <mods-folder-or-jar> [...]
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { readModJar, versionHint } from '../site/js/lang.js';

async function jars(path) {
  const s = await stat(path);
  if (!s.isDirectory()) return [path];
  const out = [];
  for (const name of await readdir(path)) if (/\.jar$/i.test(name)) out.push(join(path, name));
  return out;
}

let total = 0;
let missing = 0;
for (const arg of process.argv.slice(2)) {
  for (const file of await jars(arg)) {
    try {
      const mods = await readModJar(new Blob([await readFile(file)]), file.split(/[\\/]/).pop());
      for (const m of mods) {
        let en = 0;
        let ko = 0;
        for (const l of m.langs) {
          en += Object.keys(l.en).length;
          ko += Object.keys(l.en).filter((k) => l.ko[k] && l.ko[k] !== l.en[k]).length;
        }
        total += en;
        missing += en - ko;
        const pct = en ? Math.floor((ko / en) * 100) : 100;
        console.log(`${m.parent ? '  ↳ ' : ''}${m.name} ${m.version ?? ''} [mc ${versionHint(m.mc) ?? '?'}] lines=${en} korean=${pct}% ns=${m.langs.map((l) => `${l.ns}(${l.format})`).join(',') || '-'}`);
      }
    } catch (e) {
      console.log(`FAILED ${file}: ${e.message}`);
    }
  }
}
console.log(`total lines=${total} without Korean=${missing}`);
