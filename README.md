# Mod Korean Translator · 모드 한글화 도구

**lang.plexusmc.net** — pick out the lines your Minecraft mods have no Korean for, translate them, and download one resource pack.
Everything runs in the browser: mod files are never uploaded, and no AI or paid API is called.

마인크래프트 모드에서 한국어가 빠진 줄만 골라 번역하고, 리소스팩 하나로 받는 도구예요.
모든 처리는 브라우저 안에서 해요. 모드 파일을 어디에도 올리지 않고, AI나 유료 API도 쓰지 않아요.

## What it does

- Reads mod jars or a whole `mods` folder (Fabric, Quilt, Forge, NeoForge; JSON and old `.lang` files; nested jars one level deep).
- Shows each mod's Korean coverage and lists only the lines without Korean.
- Machine draft with Chrome's on-device Translator API when the browser has it (desktop Chrome 138+); otherwise you type.
  Format symbols (`%s`, `§a`, `{0}`, line breaks) are protected and checked.
- Official Minecraft terms: load `en_us` from your version jar and `ko_kr` from your `.minecraft/assets` folder to see
  "Redstone → 레드스톤" hints, fill lines that are exactly a vanilla string, and flag lines that use other words.
- Add a Korean pack you made earlier and only new lines are left; lines whose English changed are marked.
- Downloads one resource pack with the right `pack.mcmeta` for the game version you pick.
- Light and dark themes, Korean and English UI.

See [docs/DESIGN.md](docs/DESIGN.md) for the design (in Korean).

## Develop

```
npm test                       # unit tests (Node 22+)
npm run serve                  # http://localhost:8080
npm run fixtures               # sample jars in build/fixtures for trying the page
npm run scan -- <mods-folder>  # read real jars with the page's own code and print coverage
```

No build step: `site/` is deployed as is (Cloudflare Pages, project `plexus-lang`).

## Not redistributed

Vanilla `en_us.json` / `ko_kr.json` (Mojang) and mod jar contents are not part of this repository or the site.
Packs made by the tool hold only your translations plus short hashes of the English lines (`plexus-lang.json`).

## Third-party

- Galmuri11 Bold font by Lee Minseo (SIL Open Font License 1.1), loaded from jsDelivr (npm `galmuri@2.40.3`).
- IBM Plex Sans KR and IBM Plex Mono are loaded from Google Fonts (SIL Open Font License 1.1).

## License

MIT, see [LICENSE](LICENSE). Third-party parts are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

A Plexus project. NOT AN OFFICIAL MINECRAFT PRODUCT. NOT APPROVED BY OR ASSOCIATED WITH MOJANG OR MICROSOFT.
