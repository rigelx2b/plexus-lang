import test from 'node:test';
import assert from 'node:assert/strict';
import { openZip, writeZip, crc32 } from '../site/js/zip.js';
import { readModJar, tokensMatch, protect, parseLegacyLang, serializeLegacyLang, versionHint, sourceHash } from '../site/js/lang.js';
import { buildGlossary, glossaryIndex } from '../site/js/glossary.js';
import { buildPack, readOldPack, packMeta, formatForVersion } from '../site/js/pack.js';
import { fabricJar, neoforgeJar, legacyJar } from './fixtures.mjs';

test('zip round trip keeps names and bytes', async () => {
  const blob = await writeZip([{ name: 'a/한글.txt', data: '안녕 hello'.repeat(100) }, { name: 'b.bin', data: new Uint8Array([0, 1, 2]) }]);
  const zip = await openZip(blob);
  assert.deepEqual([...zip.entries.keys()], ['a/한글.txt', 'b.bin']);
  assert.equal(await zip.readText(zip.entries.get('a/한글.txt')), '안녕 hello'.repeat(100));
  assert.deepEqual([...(await zip.read(zip.entries.get('b.bin')))], [0, 1, 2]);
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('fabric jar: metadata, lenient json, nested jar', async () => {
  const mods = await readModJar(await fabricJar(), 'sample-1.4.0.jar');
  assert.equal(mods.length, 2);
  const [m, inner] = mods;
  assert.equal(m.name, 'Sample Mod');
  assert.equal(m.version, '1.4.0');
  assert.equal(versionHint(m.mc), '1.20.1');
  assert.equal(m.langs.length, 1);
  assert.equal(Object.keys(m.langs[0].en).length, 4);
  assert.deepEqual(m.langs[0].ko, { 'gui.sample.title': '제작대' });
  assert.equal(inner.name, 'Inner API');
  assert.equal(inner.parent, 'Sample Mod');
});

test('neoforge jar: toml metadata and manifest version', async () => {
  const [m] = await readModJar(await neoforgeJar(), 'neo.jar');
  assert.equal(m.name, 'Neo Sample');
  assert.equal(m.version, '3.1.0');
  assert.equal(versionHint(m.mc), '1.21.1');
  assert.deepEqual(m.langs[0].ko, {});
});

test('legacy .lang jar', async () => {
  const [m] = await readModJar(await legacyJar(), 'old.jar');
  assert.equal(m.name, 'Old Mod');
  assert.equal(m.langs[0].format, 'lang');
  assert.equal(m.langs[0].en['tile.oldmod.ore.name'], 'Gem Ore=Rare');
  assert.equal(m.langs[0].ko['item.oldmod.gem.name'], '보석');
  const round = parseLegacyLang(serializeLegacyLang({ a: '줄1\n줄2', b: 'x\\y' }));
  assert.deepEqual(round, { a: '줄1\n줄2', b: 'x\\y' });
});

test('format tokens', () => {
  assert.ok(tokensMatch('%s of %d items', '%d개 중 %s'));
  assert.ok(!tokensMatch('%s of %d items', '아이템'));
  assert.ok(!tokensMatch('§aReady', '준비'));
  assert.ok(!tokensMatch('a\nb', 'a b'));
  assert.ok(tokensMatch('%1$s and %2$s', '%2$s 그리고 %1$s'));
  const p = protect('Has %s §aitems {0}');
  assert.equal(p.masked, 'Has [[0]] [[1]]items [[2]]');
  assert.equal(p.restore('[[0]] 개의 [[1]]아이템 [[ 2 ]]'), '%s 개의 §a아이템 {0}');
  assert.equal(sourceHash('abc'), sourceHash('abc'));
  assert.notEqual(sourceHash('abc'), sourceHash('abd'));
});

test('glossary from vanilla maps', () => {
  const en = { 'block.minecraft.redstone_lamp': 'Redstone Lamp', 'item.minecraft.redstone': 'Redstone', 'item.minecraft.iron_ingot': 'Iron Ingot', 'gui.done': 'Done', 'block.minecraft.long': 'A very long block name with many words' };
  const ko = { 'block.minecraft.redstone_lamp': '레드스톤 램프', 'item.minecraft.redstone': '레드스톤 가루', 'item.minecraft.iron_ingot': '철 주괴', 'gui.done': '완료', 'block.minecraft.long': '긴 이름' };
  const g = glossaryIndex(buildGlossary(en, ko));
  assert.equal(g.size, 3);
  assert.deepEqual(g.find('Place a Redstone Lamp near redstone').map((t) => t.ko), ['레드스톤 램프', '레드스톤 가루']);
  assert.equal(g.exact('Done'), '완료');
  assert.equal(g.exact('Iron Ingot'), '철 주괴');
  assert.deepEqual(g.missing('Iron Ingot press', '철괴 압착기').map((t) => t.ko), ['철 주괴']);
  assert.deepEqual(g.missing('Iron Ingot press', '철 주괴 압착기'), []);
});

test('pack versions and mcmeta', () => {
  assert.equal(formatForVersion('1.20.1'), 15);
  assert.equal(formatForVersion('1.21'), 34);
  assert.equal(formatForVersion('1.21.1'), 34);
  assert.equal(formatForVersion('1.21.10'), 69);
  assert.equal(formatForVersion('26.1.2'), 84);
  assert.equal(formatForVersion('26.3'), 97);
  assert.equal(formatForVersion('27.1'), 104);
  assert.equal(formatForVersion('1.12.2'), 3);
  assert.deepEqual(JSON.parse(packMeta(15, 'x')), { pack: { pack_format: 15, description: 'x' } });
  assert.deepEqual(JSON.parse(packMeta(97, 'x')), { pack: { min_format: 97, max_format: 97, description: 'x' } });
});

test('pack round trip, json and legacy', async () => {
  const translations = new Map([['sample', { 'b.key': '나', 'a.key': '가' }]]);
  const hashes = new Map([['sample', { 'a.key': sourceHash('A') }]]);
  const blob = await buildPack({ translations, hashes, format: 15, description: 'Korean' });
  const zip = await openZip(blob);
  assert.ok(zip.entries.has('pack.mcmeta'));
  assert.equal(await zip.readText(zip.entries.get('assets/sample/lang/ko_kr.json')), '{\n  "a.key": "가",\n  "b.key": "나"\n}\n');
  const old = await readOldPack(blob);
  assert.deepEqual(old.ko.get('sample'), { 'a.key': '가', 'b.key': '나' });
  assert.deepEqual(old.hashes.get('sample'), { 'a.key': sourceHash('A') });
  const legacy = await openZip(await buildPack({ translations, hashes, format: 3, description: 'Korean' }));
  assert.ok(legacy.entries.has('assets/sample/lang/ko_kr.lang'));
  assert.deepEqual((await readOldPack(await buildPack({ translations, hashes, format: 3, description: 'K' }))).ko.get('sample'), { 'a.key': '가', 'b.key': '나' });
});
