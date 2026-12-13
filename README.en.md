# ZhongShengXiang (众生相)

[简体中文](./README.md) | **English**

> Purpose: English open-source entry point for ZhongShengXiang — core positioning, 16-model adapter matrix, honest module readiness, repository structure, quick start, and tri-licensing. | Last Updated: 2026-12-13

> **The Character + Camera Compilation Layer for AI Short Drama**: define characters, performance, scenes, and camera trajectories once as open standard assets (`zsx-spec`), and compile them deterministically into model-specific prompts, structured API parameters, and control-map specs across video and image generators.

ZhongShengXiang is an open-source infrastructure project built for **AI short-drama / comic-drama creators**, **indie studios**, and **workflow developers**. It decomposes creative intent into reusable, versioned assets across four orthogonal dimensions while enforcing our highest architectural invariant — **Semantic–Structural Decoupling: Specification Layer (D4) metadata is strictly forbidden from entering prompt prose**.

Mainstream platforms (Kling, Seedance, Hailuo, Veo, Midjourney, etc.) lock character definitions and camera syntax inside proprietary silos. ZhongShengXiang does not train another generative model — it builds the **neutral, open, portable compilation layer** above them.

---

## How ZhongShengXiang Differs

- **An embeddable compilation layer, not another walled-garden studio**: End-to-end apps like Jellyfish, DramaClaw, and OpenMontage handle full production pipelines; ZhongShengXiang provides the open standard and compiler they can embed via npm, JSON Schema, MCP Server, and upcoming Python/ComfyUI packages.
- **Parameterized 3D VRM stand-ins & camera geometry**: Beyond static pose galleries, ZhongShengXiang supports all-age, multi-body-type 3D VRM blocking and compiles 3D camera keyframes into canonical D3 camera-movement IDs and first/last-frame control specs.
- **Deterministic guardrails & cross-model rewriting**: Every element has an immutable dotted ID, a 16-model support matrix, and `FORCE_LOCK` / `FORBID` conflict rules (handling discrete duration/ratio clamping, zero-negation positive rewriting, subtitle-safe dialogue formatting, and hard compliance blocks).

See [docs/STANDARD.md](./docs/STANDARD.md) for the `zsx-spec` specification, [DESIGN.md](./DESIGN.md) for the UI design system, and [docs/glossary.md](./docs/glossary.md) for terminology.

---

## Module Readiness Overview

| Module / Package | Description | Status | License |
|---|---|---|---|
| `@zsx/spec` | `zsx-spec` 4-layer Zod schemas, layer-isolation validator & JSON Schema exports | **v0.1 Ready** | Apache-2.0 |
| `@zsx/lexicon` | 3-tier funnel lexicon merger (`core` + `extended`), search index & built-in Golden fixture | **v0.1 Ready** | Apache-2.0 |
| `@zsx/compiler` | 4-stage compiler pipeline, guardrail engine & **10 video + 6 image (16-model)** adapters | **v0.1 Ready** | Apache-2.0 |
| `@zsx/camera` | 3D camera trajectory geometry analyzer, camera-move classifier & control-pack contracts | **v0.1 Ready** | Apache-2.0 |
| `@zsx/ui` · `@zsx/canvas` · `@zsx/timeline` · `@zsx/stage3d` | Dual-theme design system ("Ink Cinema" / "Paper Storyboard"), React Flow shot canvas, timeline player & R3F/VRM 3D stage | **v0.1 Ready** | AGPL-3.0-only |
| `apps/web` (`@zsx/web`) | Full-featured three-column real-time compiler workbench with multi-character groups, recipe locks, multi-model diff & local persistence | **v0.2 Beta** | AGPL-3.0-only |
| `integrations/mcp` (`@zsx/mcp`) | Standard stdio MCP Server exposing 4 tools with host-path sanitization & standalone `npx` execution | **v0.1 Ready** | Apache-2.0 |
| `apps/desktop` | Tauri 2 shell with OS keychain, native file selection and atomic saves. Paid dispatch is disabled | **v0.2 Beta · Linux** | AGPL-3.0-only |
| `apps/mobile` | Narrow-screen web app with lexicon browsing, recipe copying, storyboards and read-only timeline playback | **v0.2 Beta · Browser** | AGPL-3.0-only |
| `integrations/python` · `comfyui` · `skills-pack` | Python SDK, ComfyUI custom nodes and Agent skills available from source. No registry publication in this release | **v0.2 Alpha** | Apache-2.0 |

---

## Supported Models Matrix (16 Adapters · v0.1 Ready)

### Video Generation Models (10 Adapters)
- [Kling 4.0 / 4.0 Flash](./docs/models/kling.md) · [Jimeng / Seedance 2.5](./docs/models/seedance.md) · [Hailuo / MiniMax H3](./docs/models/hailuo.md) · [Vidu Q3](./docs/models/vidu.md) · [Alibaba Wan 3.0](./docs/models/wan.md)
- [PixVerse V6](./docs/models/pixverse.md) · [Google Veo 3.1](./docs/models/veo.md) · [Runway Gen-4.5](./docs/models/runway.md) · [Luma Ray 3.2](./docs/models/luma.md) · [Pika H3 Flex](./docs/models/pika.md)

### Image & Keyframe Models (6 Adapters)
- [Midjourney v7](./docs/models/midjourney.md) · [Jimeng Seedream 4.0](./docs/models/seedream.md) · [Nano Banana (Gemini Image)](./docs/models/nano_banana.md) · [GPT Image (`gpt-image-1`)](./docs/models/gpt_image.md) · [FLUX (`flux-1.1-pro`)](./docs/models/flux.md) · [Qwen-Image](./docs/models/qwen_image.md)

Support levels per model: `native` (dedicated API parameter/enum) · `prompt` (reliable prose) · `prompt-weak` (unstable prose) · `unsupported` (automatically stripped or downgraded with warnings). Retired models (such as `sora_2`) are automatically routed via `LIFECYCLE_FALLBACK` to `kling` / `veo`.

---

## Four-Dimension Asset Taxonomy

- **D1 Subject & Action**: All-age, multi-body-type humans, animals, fantasy creatures, robots, anime & crowds · wardrobe & props · 12 performance categories (with `subjectGroups` multi-character binding to prevent attribute bleed)
- **D2 World & Time-Space**: Spatial locations · historical/futuristic eras · time & weather atmosphere · physical & VFX elements
- **D3 Aesthetics & Audiovisual (6 Independent Orthogonal Fields)**: `3.1` Art Style · `3.2` Genre & Mood · `3.3` Lighting Design · `3.4` Color & Grading · `3.5` Cinematography & Camera (shot size, angle, movement, optics, composition, speed, transitions) · `3.6` Medium & Surface Texture
- **Sound (`SND`)**: BGM · ambience & Foley SFX · voice & dialogue · ASMR (independent slot; automatically stripped with warnings on silent video or image adapters)
- **D4 Production & Specs (`SPC`, strictly excluded from prompt prose)**: Input mode (`t2v`/`i2v`/`flf2v`/`t2i`, etc.), model routing, aspect ratio, duration/fps, resolution, reusability, audio track specs, rights & compliance — mapped exclusively to structured API `params` and guardrails (see [Midjourney profile](./docs/models/midjourney.md) for the sole controlled trailing CLI flag serialization exception)

---

## Repository Structure

```text
zhongshengxiang/
├── AGENTS.md                  # Root agent & contributor collaboration protocol (mandatory read)
├── CLAUDE.md                  # Points to AGENTS.md
├── DESIGN.md                  # "Ink Cinema / Paper Storyboard" UI tokens & multi-device layout spec
├── README.md                  # Simplified Chinese README (synced with README.en.md)
├── README.en.md               # English README
├── SECURITY.md                # Supported versions, disclosure SLA & security boundaries
├── docs/                      # Public standard docs: STANDARD, glossary, RFCs, 16 model profiles
│   ├── rfcs/                  # Breaking-change RFC template for zsx-spec
│   └── models/                # 10 video + 6 image model profiles (16 profiles in Chinese)
├── skills/                    # Built-in repo engineering skills (6 standard skills)
├── packages/                  # Shared core & workbench UI packages
│   ├── spec/                  # [v0.1 Ready] zsx-spec Zod schemas & JSON Schema exports (Apache-2.0)
│   ├── lexicon/               # [v0.1 Ready] Lexicon merger, search index & Golden fixture (Apache-2.0)
│   ├── compiler/              # [v0.1 Ready] 4-stage compiler, guardrails & 16 model adapters (Apache-2.0)
│   ├── camera/                # [v0.1 Ready] 3D camera geometry compiler & control contracts (Apache-2.0)
│   ├── ui/                    # [v0.1 Ready] Tailwind v4 + Radix dual-theme design system (AGPL-3.0-only)
│   ├── canvas/                # [v0.1 Ready] React Flow lightweight shared-asset shot canvas (AGPL-3.0-only)
│   ├── timeline/              # [v0.1 Ready] Shot timeline & preview player (AGPL-3.0-only)
│   └── stage3d/               # [v0.1 Ready] Three.js + R3F + VRM 3D stand-in stage (AGPL-3.0-only)
├── apps/                      # Three client shells (AGPL-3.0-only)
│   ├── web/                   # [v0.2 Beta] Full-featured Web compiler workbench (React 19 + Vite)
│   ├── desktop/               # [v0.2 Beta] Linux desktop shell, OS keychain and project archives
│   └── mobile/                # [v0.2 Beta] Four-tab read-only preview for narrow web screens
├── integrations/              # External ecosystem integrations (Apache-2.0)
│   ├── mcp/                   # [v0.1 Ready] Standard MCP Server (zsx-mcp, standalone npx ready)
│   ├── python/                # [v0.2 Alpha] Python SDK validation and optional MCP bridge
│   ├── comfyui/               # [v0.2 Alpha] ComfyUI custom nodes
│   └── skills-pack/           # [v0.2 Alpha] External Agent skills
├── data/                      # Data pipeline docs (raw Phase 2 CSVs kept in local archive)
├── scripts/                   # Atomic lexicon builder, data validator & tiered governance gatekeeper
└── .github/                   # Issue / PR templates & tiered CI (with Schema drift & E2E gates)
```

---

## Quick Start

**Try the apps without building.** Download an app and `snow-lanterns.zsx.json` from [GitHub Releases](https://github.com/keerzzz/zhongshengxiang/releases). Import the sample on Web or Linux, export a copy, then open it in mobile Web to play the 12-second storyboard. See the [instructions and checksums](./docs/try-release.md).

The Linux desktop beta uses `secret-tool`, a Secret Service provider and `zenity` in a graphical session. Testing is still pending for macOS and desktop installers. Windows is unsupported. The mobile beta has been tested in narrow Chromium viewports. Performance on physical iOS and Android devices remains unverified.

```bash
git clone https://github.com/keerzzz/zhongshengxiang.git
cd zhongshengxiang
pnpm install

# Run lint, typecheck, build, unit tests, data validation, and governance policy checks
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm validate:data
pnpm check:policy

# Launch the Web compiler workbench
pnpm --filter @zsx/web dev

# Start the MCP Server over stdio
pnpm --filter @zsx/mcp start
```

---

## Roadmap

- **v0.1 (core packages)**: Open `zsx-spec` & JSON Schemas, lexicon merger & registry, 16-model (10 video + 6 image) compiler & guardrail engine, 3D camera geometry compiler, `apps/web` real-time workbench, and `@zsx/mcp` Server
- **v0.2 Beta** offers a single-file Web workbench, native Linux project I/O and read-only mobile Web playback. Python, ComfyUI and Agent integrations are in alpha.
- **v0.3**: Desktop BYOK direct multi-model generation queue, local FFmpeg animatic synthesis, and shared character/style packs
- **v1.0**: Image-to-scene decomposition, end-to-end control-pack synthesis, and enterprise self-hosting

---

## Contributing

Contributions are welcome for new lexicon elements, model adapter updates, tested drama/effect recipes, and guardrail rules! Please read [CONTRIBUTING.md](./CONTRIBUTING.md), [SECURITY.md](./SECURITY.md), and [AGENTS.md](./AGENTS.md) before submitting a pull request.

## Licensing

- **Core Standards, Compiler & Ecosystem Integrations** (`packages/spec`, `lexicon`, `compiler`, `camera`, `integrations/*`): [Apache-2.0](./LICENSE)
- **Workbench UI Packages & Client Applications** (`packages/ui`, `canvas`, `timeline`, `stage3d`, `apps/*`): [AGPL-3.0-only](./LICENSE-AGPL) (contact maintainers for commercial closed-source dual-licensing)
- **Structured Lexicon & Mapping Data** (`data/` and derived lexicon JSONs): [CC BY 4.0](./LICENSE-DATA)
- **Sample media & 3D VRM stand-in assets**: Individually licensed; only self-produced or explicitly cleared commercial/open-source assets are accepted.

## Disclaimer

ZhongShengXiang outputs compiled prompts, structured parameters, and control-map specifications only; actual media generation is executed by users on third-party platforms or with their own API keys. Strictly prohibited from generating 18+ (NSFW) content, infringing portrait/copyright rights, or unlawful use. Workflows involving real human likenesses require prior explicit authorization and compliance with applicable AI-generated content labeling regulations.
