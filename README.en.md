# ZhongShengXiang (众生相)

[简体中文](./README.md) | **English**

> Purpose: English open-source entry point for ZhongShengXiang — core positioning, 16-model adapter matrix, honest module readiness, repository structure, quick start, and software and data licensing. | Last Updated: 2027-01-01

> **The Character + Camera Compilation Layer for AI Short Drama**: define characters, performance, scenes, and camera trajectories once as open standard assets (`zsx-spec`), and compile them deterministically into model-specific prompts, structured API parameters, and control-map specs across video and image generators.

ZhongShengXiang is an open-source infrastructure project built for **AI short-drama / comic-drama creators**, **indie studios**, and **workflow developers**. It decomposes creative intent into reusable, versioned assets across four orthogonal dimensions while enforcing our highest architectural invariant — **Semantic–Structural Decoupling: Specification Layer (D4) metadata is strictly forbidden from entering prompt prose**.

Mainstream platforms (Kling, Seedance, Hailuo, Veo, Midjourney, etc.) lock character definitions and camera syntax inside proprietary silos. ZhongShengXiang does not train another generative model — it builds the **neutral, open, portable compilation layer** above them.

---

## How ZhongShengXiang Differs

- **An embeddable compilation layer**. Short-drama workbenches such as Jellyfish, DramaClaw, and OpenMontage can integrate ZhongShengXiang via npm packages, JSON Schema, or the MCP server. The Python SDK, ComfyUI custom nodes, and external agent skill pack are available in alpha from source.
- **Parameterized 3D VRM stand-ins & camera geometry**: Beyond static pose galleries, ZhongShengXiang supports all-age, multi-body-type 3D VRM blocking and compiles 3D camera keyframes into canonical D3 camera-movement IDs and first/last-frame control specs.
- **Deterministic guardrails & cross-model rewriting**: Every element has an immutable dotted ID, a 16-model support matrix, and `FORCE_LOCK` / `FORBID` conflict rules (handling discrete duration/ratio clamping, zero-negation positive rewriting, subtitle-safe dialogue formatting, and hard compliance blocks).

See [docs/STANDARD.md](./docs/STANDARD.md) for the `zsx-spec` specification, [DESIGN.md](./DESIGN.md) for the UI design system, and [docs/glossary.md](./docs/glossary.md) for terminology.

---

## Module Readiness Overview

| Module / Package | Description | Status | Software license |
|---|---|---|---|
| `@zsx/spec` | `zsx-spec` 4-layer Zod schemas, layer-isolation validator & JSON Schema exports | **v0.1 Ready** | MIT |
| `@zsx/lexicon` | 3-tier funnel lexicon merger (`core` + `extended`), search index & built-in Golden fixture | **v0.1 Ready** | MIT |
| `@zsx/compiler` | 4-stage compiler pipeline, guardrail engine & **10 video + 6 image (16-model)** adapters | **v0.1 Ready** | MIT |
| `@zsx/camera` | 3D camera trajectory geometry analyzer, camera-move classifier & control-pack contracts | **v0.1 Ready** | MIT |
| `@zsx/ui` · `@zsx/canvas` · `@zsx/timeline` · `@zsx/stage3d` | Dual-theme design system ("Ink Cinema" / "Paper Storyboard"), React Flow shot canvas, timeline player & R3F/VRM 3D stage | **v0.1 Ready** | MIT |
| `apps/web` (`@zsx/web`) | Full-featured three-column real-time compiler workbench with multi-character groups, recipe locks, multi-model diff & local persistence | **v0.2 Beta** | MIT |
| [`integrations/mcp`](./integrations/mcp/README.md) (`@zsx/mcp`) | `zsx-mcp` exposes four tools over stdio for element search, recipe lookup, listing 16 models, and prompt compilation. It redacts host paths in errors | **v0.1 Ready** | MIT |
| `apps/desktop` | Tauri 2 shell with OS keychain, native file selection and atomic saves. Paid dispatch is disabled | **v0.2 Beta · Windows / macOS / Linux** | MIT |
| `apps/mobile` | Android and narrow-screen web app with lexicon browsing, recipe copying, storyboards and read-only timeline playback | **v0.2 Beta · Android / Web** | MIT |
| [`integrations/python`](./integrations/python/README.md) | Offline JSON Schema validation and search over the public sample lexicon. Compilation requires an explicitly configured MCP stdio server | **v0.2 Alpha** | MIT |
| [`integrations/comfyui`](./integrations/comfyui/README.md) | Four offline nodes select elements, read recipe constraints, and load precompiled results and control images. Workflow diagnostics parse files without executing them | **v0.2 Alpha** | MIT |
| [`integrations/skills-pack`](./integrations/skills-pack/README.md) | `zsx-director` uses the four MCP tools. All four target hosts remain `experimental` pending installation tests | **v0.2 Alpha** | MIT |

This release provides these three alpha integrations as source only, with no package registry publication.

---

## Supported Models Matrix (16 Adapters · v0.1 Ready)

### Video Generation Models (10 Adapters)
- [Kling 4.0 / 4.0 Flash](./docs/models/kling.md) · [Jimeng / Seedance 2.5 / 1.5 Pro](./docs/models/seedance.md) · [Hailuo / MiniMax H3](./docs/models/hailuo.md) · [Vidu Q3](./docs/models/vidu.md) · [Alibaba Wan 3.0](./docs/models/wan.md)
- [PixVerse V6-max / V6](./docs/models/pixverse.md) · [Google Veo 3.1](./docs/models/veo.md) · [Runway Gen-4.5](./docs/models/runway.md) · [Luma Ray 3.2](./docs/models/luma.md) · [Pika H3 Flex](./docs/models/pika.md)

### Image & Keyframe Models (6 Adapters)
- [Midjourney v7](./docs/models/midjourney.md) · [Jimeng Seedream 4.0](./docs/models/seedream.md) · [Nano Banana (Gemini Image)](./docs/models/nano_banana.md) · [GPT Image (`gpt-image-1`)](./docs/models/gpt_image.md) · [FLUX (`flux-1.1-pro`)](./docs/models/flux.md) · [Qwen-Image](./docs/models/qwen_image.md)

A term can be marked `native` (API parameter), `prompt` (prose), `prompt-weak` (inconsistent results), or `unsupported` for a given model. The library lists unrated terms separately. If any ratings are missing, the compiler issues one `SUPPORT_UNANNOTATED` reminder to check the output. This reminder alone does not prevent delivery. Retired models such as `sora_2` route to an available model via `LIFECYCLE_FALLBACK`.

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
├── LICENSE                    # Project-owned software (MIT)
├── LICENSE-DATA               # Official lexicon and structured mappings (CC BY 4.0)
├── README.md                  # Simplified Chinese README (synced with README.en.md)
├── README.en.md               # English README
├── SECURITY.md                # Supported versions, disclosure SLA & security boundaries
├── docs/                      # Public standard docs: STANDARD, glossary, RFCs, 16 model profiles
│   ├── rfcs/                  # Breaking-change RFC template for zsx-spec
│   └── models/                # 10 video + 6 image model profiles (16 profiles in Chinese)
├── skills/                    # 7 repository maintenance skills, separate from the external agent skill pack
├── packages/                  # Shared core & workbench UI packages
│   ├── spec/                  # [v0.1 Ready] zsx-spec Zod schemas & JSON Schema exports
│   ├── lexicon/               # [v0.1 Ready] Lexicon merger, search index & Golden fixture
│   ├── compiler/              # [v0.1 Ready] 4-stage compiler, guardrails & 16 model adapters
│   ├── camera/                # [v0.1 Ready] 3D camera geometry compiler & control contracts
│   ├── ui/                    # [v0.1 Ready] Tailwind v4 + Radix dual-theme design system
│   ├── canvas/                # [v0.1 Ready] React Flow lightweight shared-asset shot canvas
│   ├── timeline/              # [v0.1 Ready] Shot timeline & preview player
│   └── stage3d/               # [v0.1 Ready] Three.js + R3F + VRM 3D stand-in stage
├── apps/                      # Three client shells
│   ├── web/                   # [v0.2 Beta] Full-featured Web compiler workbench (React 19 + Vite)
│   ├── desktop/               # [v0.2 Beta] Cross-platform desktop shell, OS keychain and project archives
│   └── mobile/                # [v0.2 Beta] Four-tab read-only preview for Android and mobile web
├── integrations/              # External ecosystem integrations
│   ├── mcp/                   # [v0.1 Ready] stdio MCP server (zsx-mcp) with a bundled sample lexicon fallback
│   ├── python/                # [v0.2 Alpha] Python SDK validation and optional MCP bridge
│   ├── comfyui/               # [v0.2 Alpha] 4 offline nodes, sample workflows, and read-only diagnostics
│   └── skills-pack/           # [v0.2 Alpha] External zsx-director skill and validation script
├── data/                      # Data pipeline docs (raw Phase 2 CSVs kept in local archive)
├── scripts/                   # Atomic lexicon builder, data validator & tiered governance gatekeeper
└── .github/                   # Issue / PR templates & tiered CI (with Schema drift & E2E gates)
```

---

## Delivering and restoring a clip

A shot can appear more than once on the timeline. Select a clip and check its effective model version, prompt, media rights and edit range. Older ComfyUI nodes look up shots by ID, so export one clip per shot in each file. To record an external result, select its original delivery and clip. Undo clears only that clip’s current selection.

“Optimize prompt” starts with the current delivery text. You can explicitly choose the automatic draft instead. Viewing that draft only changes the preview. Restoring it saves your choice and retains history. Derive a draft before editing a finalized shot. In Studio, you can start from a historical version. You can undo individual edits when they reproduce the saved text exactly from its original baseline. Otherwise, review the whole text.

Configure the text service separately from the generation model. Check the destination and exact text before sending. Region reference images stay on your device. Write observations yourself or request help organizing your notes. Select the observations, inferences and goals to include, then request a rewrite separately. The compiler checks the text before you confirm it for delivery. Failed, truncated or cancelled requests preserve the previous version. See [text review and connection settings](./apps/web/README.md#文字审阅和通道设置).

To continue on another device, open the project backup first. A portable media pack can restore originals whose fingerprints match. Workflow diagnostics open read-only. To export a workflow copy, reselect the source file. Import a receipt JSON to compare the original request, reported changes and current draft. You can keep unmatched results for review. See [handoff and receipts](./apps/web/README.md#跨端交付与回执) (Chinese).

Backups have a 25 MiB limit. Projects that use features such as clip IDs, saved prompt selections or deduplicated embedded media use the v3 archive format. Keep the original file for older versions, which reject v3 archives they cannot read safely. See the [project compatibility and delivery rules](./docs/STANDARD.md#8-主体表情与兼容性补充a1a6-闭环升级).

If IndexedDB is unavailable, only the tab with exclusive write access can save to localStorage. If your changes are in memory only, download a backup or close the other writing tab and retry.

## Quick Start

**Install the app.** Choose one file from [GitHub Releases](https://github.com/keerzzz/zhongshengxiang/releases) for Windows x64 (`.exe`), macOS Universal (`.dmg`), Ubuntu 24.04 x86-64 (`.deb`) or Android 11+ (`.apk`). See [installation, signing and verification](./docs/try-release.md). No iOS build is included.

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
- **v0.2 Beta** offers a Web workbench, installers for three desktop platforms and read-only Android playback. Python, ComfyUI and Agent integrations are in alpha.
- **v0.3**: Desktop BYOK direct multi-model generation queue, local FFmpeg animatic synthesis, and shared character/style packs
- **v1.0**: Image-to-scene decomposition, end-to-end control-pack synthesis, and enterprise self-hosting

---

## Contributing

Contributions are welcome for new lexicon elements, model adapter updates, tested drama/effect recipes, and guardrail rules! Please read [CONTRIBUTING.md](./CONTRIBUTING.md), [SECURITY.md](./SECURITY.md), and [AGENTS.md](./AGENTS.md) before submitting a pull request.

## Licensing

- **Project-owned software** (core packages, workbench components, all three clients, integrations and repository scripts) uses the [MIT License](./LICENSE). You may use it privately or commercially, modify it, redistribute it and build closed-source derivatives without publishing your source code or buying a separate commercial license. Include the copyright and permission notices in all copies or substantial portions of the software.
- **The official lexicon and structured mappings**, including bundled sample lexicons, remain under [CC BY 4.0](./LICENSE-DATA). When sharing them, give credit, link to the license and indicate any changes.
- **Third-party dependencies, media and imported data** retain their original ownership and licenses. Importing open, commercial, proprietary or private data does not itself grant redistribution rights. Sample images, clips and 3D stand-ins must be original or explicitly licensed.

Previously released versions and packages retain the licenses under which they were distributed.

## Disclaimer

ZhongShengXiang outputs compiled prompts, structured parameters, and control-map specifications only; actual media generation is executed by users on third-party platforms or with their own API keys. Strictly prohibited from generating 18+ (NSFW) content, infringing portrait/copyright rights, or unlawful use. Workflows involving real human likenesses require prior explicit authorization and compliance with applicable AI-generated content labeling regulations.
