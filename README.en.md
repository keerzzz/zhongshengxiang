# ZhongShengXiang (众生相)

[简体中文](./README.md) | **English**

> Purpose: English open-source entry point for ZhongShengXiang — overview, model matrix, repository layout, roadmap, and licensing. | Last Updated: 2026-11-30

> **The Character + Camera Compilation Layer for AI Short Drama**: define characters, performance, scenes, and camera blocking once as open standard assets (`zsx-spec`), and compile them into model-specific prompts, structured API parameters, and control packs across any video/image generator.

ZhongShengXiang is an open-source infrastructure project built for **AI short-drama / comic-drama creators**, **indie studios**, and **workflow developers**. It decomposes creative intent into reusable, versioned assets across four orthogonal dimensions, while strictly enforcing **semantic–structural decoupling: Specification Layer (D4) metadata is strictly forbidden from entering prompt text**.

Mainstream platforms (Jimeng, Kling, Hailuo, etc.) lock characters and camera setups inside their own ecosystems. ZhongShengXiang does not build another generative model — it builds the **neutral, open, portable compilation layer** on top of them.

---

## How ZhongShengXiang Differs

- **Not another end-to-end video studio**: Tools like Jellyfish, DramaClaw, and OpenMontage already focus on full-pipeline apps. ZhongShengXiang is the **open standard + compiler layer** designed to be embedded into them via npm, pip, MCP, ComfyUI, and Agent skills.
- **Not a static reference pose gallery**: Unlike static image collections, ZhongShengXiang targets video storytelling with parameterized, all-age, multi-body-type 3D VRM stand-ins and camera trajectory compilation.
- **Not just flat prompt templates**: Every element carries an immutable semantic dotted ID, version, model support matrix (`native` / `prompt` / `prompt-weak` / `unsupported`), and deterministic guardrails (`FORCE_LOCK` / `FORBID`).

See [docs/STANDARD.md](./docs/STANDARD.md) for the full `zsx-spec` contract and [docs/glossary.md](./docs/glossary.md) for terminology.

---

## Core Modules

| Module | Description | Status |
|---|---|---|
| Asset Standard (`zsx-spec`) | 4-layer architecture (Element / D4 Spec / Recipe / Normalization), guardrails, JSON Schema | Spec defined, skeleton ready |
| Element Lexicon (`zsx-lexicon`) | `core` (~654 baseline) + `extended` (3,885 items): Subject & Action / World / Aesthetics & Camera / Sound | Source data ready (local archive) |
| Effect Recipes (`zsx-recipes`) | 112 trend & drama macros with `FORCE_LOCK` / `FORBID` constraints | Source data ready (local archive) |
| Model Compiler (`zsx-compiler`) | Canonical prompt + D4 specs → 10 video models + 6 planned image models | Rules & model profiles ready |
| Camera Compiler (`zsx-camera`) | 3D camera keyframes → D3 camera-move IDs, first/last frames, OpenPose & depth specs | Architecture & interface ready |
| Web / Desktop / Mobile Shells | Three-column compiler workbench (v0.1), lightweight shot canvas (v0.2), 3D stage & BYOK (v0.3) | UI spec & skeleton ready |
| Ecosystem Integrations | Python pip, ComfyUI custom nodes, MCP Server, external Agent skills-pack | Skeleton & contracts ready |

---

## Supported Models

- **Video (10 adapters, documented in [docs/models/](./docs/models/))**: Kling 4.0 · Jimeng / Seedance 2.5 · MiniMax H3 / Hailuo 2.3 · Vidu Q3 · Alibaba Wan 3.0 · PixVerse V6 · Google Veo 3.1 · Runway Gen-4.5 · Luma Ray 3.2 · Pika H3 Flex
- **Image (First batch of 6, planned)**: Midjourney · Jimeng / Seedream · Nano Banana · GPT Image · Flux · Qwen Image

Support levels per model: `native` (dedicated API param/enum) · `prompt` (reliable in prose) · `prompt-weak` (unstable in prose) · `unsupported`.

---

## Four-Dimension Asset Taxonomy

- **D1 Subject & Action**: Roles (all-age, multi-body-type humans, animals, fantasy, robots, anime, crowds), wardrobe/props, and 12 performance categories
- **D2 World & Time-Space**: Locations, eras, time/weather, physical & VFX elements
- **D3 Aesthetics & Audiovisual** (6 independent fields): Art style · genre/mood · lighting · color · shot/angle/camera-move/optics/composition/speed/transitions · image quality & medium
- **Sound (`SND`)**: BGM · SFX & ambience · voice & dialogue · ASMR (independent slot for native-audio models)
- **D4 Production & Specs (`SPC`, strictly excluded from prompts)**: Input mode, model routing, aspect ratio, duration/fps, resolution, reusability flags, audio track specs, rights & compliance

---

## Repository Structure

```text
zhongshengxiang/
├── AGENTS.md                  # Root agent & contributor collaboration protocol
├── CLAUDE.md                  # Points to AGENTS.md
├── DESIGN.md                  # Concise UI, "Ink Cinema" tokens & multi-device layout overview
├── README.md                  # Chinese README
├── README.en.md               # English README
├── docs/                      # Public standard docs: STANDARD, glossary, RFCs, 10 model profiles
│   ├── rfcs/                  # Breaking-change RFC template
│   └── models/                # 10 video model profiles
├── skills/                    # Built-in repo agent skills (add-element, add-recipe, compile-prompt, etc.)
├── packages/                  # Shared core & UI packages
│   ├── spec/                  # zsx-spec Zod schemas & JSON Schema exports (Apache-2.0)
│   ├── lexicon/               # Element & recipe registry (Apache-2.0)
│   ├── compiler/              # Cross-model prompt compiler & guardrails (Apache-2.0)
│   ├── camera/                # 3D camera geometry compiler (Apache-2.0)
│   ├── ui/                    # Tailwind v4 + shadcn/ui design system (AGPL-3.0-only)
│   ├── canvas/                # React Flow lightweight shot canvas (AGPL-3.0-only)
│   ├── timeline/              # Custom shot timeline & player (AGPL-3.0-only)
│   └── stage3d/               # Three.js + R3F + VRM 3D stage (AGPL-3.0-only)
├── apps/                      # Three client shells (AGPL-3.0-only)
│   ├── web/                   # Full-featured Web app (React 19 + Vite)
│   ├── desktop/               # Desktop app (Tauri 2, v0.3 BYOK direct generation)
│   └── mobile/                # Lightweight Mobile shell (Tauri 2 mobile / Expo)
├── integrations/              # External ecosystem integrations (Apache-2.0)
│   ├── python/                # Python pip package + JSON Schema validator
│   ├── comfyui/               # ComfyUI custom nodes
│   ├── mcp/                   # MCP Server
│   └── skills-pack/           # External Agent skill distribution pack
├── data/                      # Data documentation (raw Phase 2 CSVs kept in local archive)
├── scripts/                   # Build & data validation scripts
└── .github/                   # Issue / PR templates & CI workflow
```

Tech stack: TypeScript (primary) · Rust (Tauri shell) · Python (pip / ComfyUI / data scripts). See [AGENTS.md](./AGENTS.md) for dependency rules.

---

## Quick Start (Current Skeleton Stage)

```bash
git clone https://github.com/keerzzz/zhongshengxiang.git
cd zhongshengxiang
pnpm install
pnpm lint
pnpm typecheck
pnpm build
pnpm test
pnpm validate:data
```

---

## Roadmap

- **v0.1 (0–3 months)**: Open `zsx-spec`, lexicon, recipes & compiler; static Web three-column prompt workbench; tested reference clips; ComfyUI nodes, MCP Server & Agent skills
- **v0.2 (3–6 months)**: Lightweight shot canvas, timeline player, script-to-storyboard breakdown
- **v0.3 (6–12 months)**: 3D VRM stand-in preview, camera geometry compilation, first/last frame + control-map export; Desktop BYOK direct generation; cloud collaboration beta
- **v1.0 (12+ months)**: Image-to-3D-scene decomposition, real 3D reconstruction, Mobile app, enterprise self-hosting

---

## Contributing

Contributions are welcome for new lexicon elements, model adapter updates (models evolve rapidly — your help is most valuable here), tested recipes, and guardrail rules. Please read [CONTRIBUTING.md](./CONTRIBUTING.md) and [AGENTS.md](./AGENTS.md) before opening a PR.

---

## Licensing

- **Core Standards, Compiler & Integrations** (`packages/spec`, `lexicon`, `compiler`, `camera`, `integrations/*`): [Apache-2.0](./LICENSE)
- **Workbench UI Packages & Client Apps** (`packages/ui`, `canvas`, `timeline`, `stage3d`, `apps/*`): [AGPL-3.0-only](./LICENSE-AGPL) (commercial dual-licensing available upon request)
- **Structured Lexicon & Mapping Data** (`data/`): [CC BY 4.0](./LICENSE-DATA)
- **Sample media & 3D assets**: Individually licensed; only self-generated or explicitly cleared assets are accepted.

---

## Disclaimer

ZhongShengXiang outputs prompts, structured parameters, and control-map specifications only; actual media generation is performed by users on third-party platforms or via their own API keys. Strictly prohibited from generating 18+ (NSFW) content or infringing portrait/likeness rights. Use involving real human likenesses requires explicit authorization and compliance with applicable AI-content labeling laws.
