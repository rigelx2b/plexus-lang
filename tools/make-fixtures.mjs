// Writes the test jars (and a tiny stand-in vanilla jar and ko_kr.json) to a folder, for trying the page by hand.
// Usage: node tools/make-fixtures.mjs <out-dir>
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { writeZip } from '../site/js/zip.js';
import { fabricJar, neoforgeJar, legacyJar } from '../test/fixtures.mjs';

const out = process.argv[2] || 'build/fixtures';
await mkdir(out, { recursive: true });
const save = async (name, blob) => writeFile(join(out, name), new Uint8Array(await blob.arrayBuffer()));
await save('sample-1.4.0.jar', await fabricJar());
await save('neo-sample-3.1.0.jar', await neoforgeJar());
await save('oldmod-1.0.jar', await legacyJar());
// Stand-ins for the player's own game files (made-up subset, not Mojang's files).
const en = { 'block.minecraft.redstone_lamp': 'Redstone Lamp', 'item.minecraft.iron_ingot': 'Iron Ingot', 'block.minecraft.crafting_table': 'Crafting Table', 'item.minecraft.redstone': 'Redstone Dust' };
const ko = { 'block.minecraft.redstone_lamp': '레드스톤 램프', 'item.minecraft.iron_ingot': '철 주괴', 'block.minecraft.crafting_table': '제작대', 'item.minecraft.redstone': '레드스톤 가루' };
await save('fake-version.jar', await writeZip([{ name: 'assets/minecraft/lang/en_us.json', data: JSON.stringify(en) }]));
await writeFile(join(out, 'ko_kr.json'), JSON.stringify(ko));
console.log(`wrote fixtures to ${out}`);
