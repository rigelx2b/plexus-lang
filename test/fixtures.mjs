// Small jars that copy the layouts of real mods (Fabric with nested jars, NeoForge, old Forge 1.12).
import { writeZip } from '../site/js/zip.js';

const bytes = async (blob) => new Uint8Array(await blob.arrayBuffer());

export async function fabricJar() {
  const inner = await bytes(
    await writeZip([
      { name: 'fabric.mod.json', data: JSON.stringify({ id: 'inner_api', name: 'Inner API', version: '2.0.0' }) },
      { name: 'assets/inner_api/lang/en_us.json', data: JSON.stringify({ 'inner.hello': 'Hello' }) },
    ]),
  );
  return writeZip([
    {
      name: 'fabric.mod.json',
      data: JSON.stringify({ id: 'sample', name: 'Sample Mod', version: '1.4.0', depends: { minecraft: '>=1.20.1' } }),
    },
    {
      name: 'assets/sample/lang/en_us.json',
      // A comment and a trailing comma, as some mods ship.
      data: '﻿{\n // comment\n "block.sample.redstone_lamp": "Redstone Lamp",\n "item.sample.ingot": "Iron Ingot",\n "tooltip.sample.count": "%s of %d items\\n§aReady",\n "gui.sample.title": "Crafting Table",\n}',
    },
    { name: 'assets/sample/lang/ko_kr.json', data: JSON.stringify({ 'gui.sample.title': '제작대' }) },
    { name: 'assets/sample/lang/de_de.json', data: '{}' },
    { name: 'META-INF/jars/inner-api-2.0.0.jar', data: inner },
  ]);
}

export async function neoforgeJar() {
  return writeZip([
    {
      name: 'META-INF/neoforge.mods.toml',
      data: 'modLoader="javafml"\n[[mods]]\nmodId="neo_sample"\nversion="${file.jarVersion}"\ndisplayName="Neo Sample"\n[[dependencies.neo_sample]]\nmodId="neoforge"\nversionRange="[21,)"\n[[dependencies.neo_sample]]\nmodId="minecraft"\nversionRange="[1.21.1,1.22)"\n',
    },
    { name: 'META-INF/MANIFEST.MF', data: 'Manifest-Version: 1.0\nImplementation-Version: 3.1.0\n' },
    { name: 'assets/neo_sample/lang/en_us.json', data: JSON.stringify({ 'a.one': 'One', 'a.two': 'Two' }) },
  ]);
}

export async function legacyJar() {
  return writeZip([
    { name: 'mcmod.info', data: JSON.stringify([{ modid: 'oldmod', name: 'Old Mod', version: '1.0', mcversion: '1.12.2' }]) },
    { name: 'assets/oldmod/lang/en_US.lang', data: '# comment\nitem.oldmod.gem.name=Gem\ntile.oldmod.ore.name=Gem Ore=Rare\n' },
    { name: 'assets/oldmod/lang/ko_KR.lang', data: 'item.oldmod.gem.name=보석\n' },
  ]);
}
