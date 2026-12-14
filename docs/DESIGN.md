# 설계: 모드 한글화 도구 (lang.plexusmc.net)

마인크래프트 모드 jar에서 한국어 번역이 빠진 줄만 골라 번역하고, 결과를 리소스팩 하나로 받는 정적 웹 도구입니다.
Plexus 프로젝트의 하위 도구지만 Plexus 모드 로더와 엮이지 않습니다. 어떤 로더(Fabric, Quilt, Forge, NeoForge)의 모드든 같게 다룹니다.

## 원칙

- **모든 처리는 사용자 브라우저 안에서.** 파일을 서버로 올리지 않습니다. 사이트는 정적 파일뿐이고 서버 코드가 없습니다.
- **AI·유료 API를 부르지 않습니다.** 초벌 번역은 크롬에 들어 있는 기기 내장 Translator API를 씁니다. 없으면 직접 입력합니다.
- **재배포하지 않습니다.** 바닐라 `en_us.json`·`ko_kr.json`(Mojang 저작물)과 모드 jar 내용은 저장소·사이트에 넣지 않습니다. 공식 용어는 사용자가 자기 게임 폴더에서 넣습니다.
- **외부 라이브러리 없음.** zip 읽기·쓰기는 브라우저의 `DecompressionStream`/`CompressionStream('deflate-raw')`로 직접 합니다.

## 흐름

1. **모드 넣기**: jar 여러 개나 `mods` 폴더를 끌어다 놓거나 고릅니다.
2. **읽기** (`site/js/lang.js`): jar(zip)에서 다음을 찾습니다.
   - `assets/<ns>/lang/en_us.json`, `ko_kr.json` (1.13+)
   - `assets/<ns>/lang/en_US.lang`, `ko_KR.lang` 등 옛 `.lang` 형식 (1.12 이하, 대소문자 무관)
   - 모드 이름: `fabric.mod.json`, `quilt.mod.json`, `META-INF/mods.toml`, `META-INF/neoforge.mods.toml`, `mcmod.info`, 없으면 파일 이름
   - 마인크래프트 버전 힌트: 위 메타데이터의 `minecraft` 의존성
   - 안에 든 jar(`META-INF/jars/`, `META-INF/jarjar/`)도 한 단계 읽습니다.
3. **줄 고르기**: `en_us`에 있고 모드의 `ko_kr`에 없는 키만 번역 대상입니다. 모드별 번역률 = 한국어가 있는 줄 ÷ 영어 줄.
4. **번역**: 화면에서 줄마다 직접 입력, 또는 초벌 자동 번역 뒤 고치기.
   - 형식 기호(`%s`, `%1$s`, `%d`, `§a`, `{0}`, `\n` 등)는 번역 전에 자리표시자로 바꿨다가 되돌리고, 원문과 개수가 다르면 "형식 기호 확인"으로 표시합니다.
   - 작업 내용은 `localStorage`에 자동 저장합니다(번역문만, 원문은 저장 안 함).
5. **공식 용어** (`site/js/glossary.js`): 사용자가 넣은 바닐라 `en_us`(버전 jar 안)와 `ko_kr`(게임 assets 폴더 안)로 짝을 만듭니다.
   - 블록·아이템·몹·인챈트·효과·바이옴 이름처럼 짧은 것만 용어로 씁니다.
   - 줄마다 원문에 든 용어를 칩으로 보여 줍니다(예: Redstone → 레드스톤).
   - 원문이 바닐라 문장과 똑같으면 "공식 번역으로 채우기"로 한 번에 채웁니다.
   - 번역문에 공식 용어가 없으면 "용어 확인"으로 표시합니다.
6. **업데이트 대응**: 예전 한글 리소스팩(zip)을 함께 넣으면 그 번역은 이미 한 것으로 치고, 새로 생긴 줄만 남습니다.
   이 도구가 만든 팩에는 `plexus-lang.json`(줄마다 원문의 짧은 해시)이 들어 있어서, 원문이 바뀐 줄은 "원문 바뀜"으로 표시합니다. 원문 자체는 넣지 않습니다.
7. **내보내기** (`site/js/pack.js`): 고른 게임 버전에 맞는 `pack.mcmeta`와 `assets/<ns>/lang/ko_kr.json`(1.12는 `ko_kr.lang`)을 zip 하나로 만듭니다.
   - 예전 팩의 번역 + 새 번역만 넣습니다. 모드에 원래 있던 한국어는 넣지 않습니다.
   - `pack.mcmeta`: 형식 64 이하 버전은 `pack_format`만, 1.21.9(형식 69) 이후는 `min_format`·`max_format`만 씁니다.

## 화면

- plexusmc.net과 같은 색(Plexus 팔레트의 void 회색, 로고의 하늘·남색·보라)과 갈무리11 Bold 픽셀 글꼴(jsDelivr에서 불러옴, overview.plexusmc.net과 같음).
- 다크·라이트 모드(처음엔 시스템 설정), 한국어·영어 UI(처음엔 브라우저 언어). 둘 다 `localStorage`에 기억합니다.
- 푸터에만 Plexus 프로젝트라고 표시합니다.

## 파일

| 경로 | 하는 일 |
| --- | --- |
| `site/index.html` | 페이지 |
| `site/styles.css` | 스타일 (라이트 기본, `[data-theme=dark]`) |
| `site/js/zip.js` | zip 읽기·쓰기 |
| `site/js/lang.js` | lang 파일·모드 메타데이터 읽기, 형식 기호 검사 |
| `site/js/glossary.js` | 공식 용어 |
| `site/js/pack.js` | 리소스팩 만들기, 예전 팩 읽기 |
| `site/js/i18n.js` | UI 문구(한·영) |
| `site/js/app.js` | 화면 |
| `test/*.test.mjs` | `node --test` 단위 테스트 |
| `tools/make-fixtures.mjs` | 테스트용 jar 만들기 |

## 한계

- 크롬 Translator API는 데스크톱 크롬 138 이상에서만 있고, 처음 한 번 언어 모델을 내려받습니다. 다른 브라우저는 직접 입력.
- 바닐라 `ko_kr.json`은 게임 assets 폴더(해시 이름)에 있어서 폴더째 골라야 찾을 수 있습니다.
- 안에 든 jar는 한 단계만 읽습니다.
