#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { validateCard, type AdtCardEnvelope } from "@adt/schema";

export interface SkillGenerateOptions {
  skillName?: string;
  description?: string;
}

function csvEscape(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function buildCatalogCsv(cards: readonly AdtCardEnvelope[]): string {
  const header = [
    "id",
    "short_code",
    "role_lock",
    "type",
    "age_band",
    "gender",
    "tier",
    "commercial",
    "minor_safe",
    "lock_phrase_zh",
    "lock_phrase_en",
  ];
  const rows = [header.join(",")];
  for (const c of cards) {
    const anchors = (c.character as { anchors?: { lock_phrase_zh?: string; lock_phrase_en?: string } } | undefined)
      ?.anchors;
    const outfitPrompt = (c.outfit as { prompt?: { zh?: string; en?: string } } | undefined)?.prompt;
    const lockZh = anchors?.lock_phrase_zh ?? outfitPrompt?.zh ?? c.title.zh;
    const lockEn = anchors?.lock_phrase_en ?? outfitPrompt?.en ?? c.title.en;
    const roleLock = `LOCK-${c.short_code}`;
    rows.push(
      [
        c.id,
        c.short_code,
        roleLock,
        c.type,
        c.subject.age_band,
        c.subject.gender,
        c.tier,
        c.license.commercial,
        String(c.rating.minor_safe),
        lockZh,
        lockEn,
      ]
        .map(csvEscape)
        .join(","),
    );
  }
  return rows.join("\n") + "\n";
}

export function buildSkillMarkdown(skillName: string, description: string): string {
  return `---
name: ${skillName}
description: ${description}
---

# ${skillName}

## Hard Compliance & Continuity Rules
1. **Character Continuity Locks (\`LOCK-<ROLE>\`)**: Always reference character appearances verbatim from \`catalog.csv\` (\`lock_phrase_zh\` / \`lock_phrase_en\`) paired with \`role_lock\` (\`LOCK-XXXX\`), compatible with \`drama-skills\` continuity markers.
2. **Minor Safety (\`RSK-MIN-01\`)**: Whenever any character has \`age_band\` in \`infant | child | teen\`, strictly prohibit violent, bullying, slapping, or mature/suggestive staging and reject any non-\`minor_safe\` cards.
3. **Deterministic Camera Calculation**: Never fabricate focal lengths, shot-size names, or \`camera.derived\` blocks by hand (recall Chinese \`中景 = MWS\` knee-up). Always invoke \`scripts/compile_shot.mjs <stage.json>\` or the \`adt_compile_stage\` MCP tool.
`;
}

export function buildCompileShotScript(): string {
  return `#!/usr/bin/env node
import fs from "node:fs";
import { evaluateStage, exportRealEstate10k } from "@adt/core";
import { validateStage } from "@adt/schema";

const inputPath = process.argv[2];
if (!inputPath) {
  console.error("Usage: node scripts/compile_shot.mjs <stage.json>");
  process.exit(1);
}
const raw = JSON.parse(fs.readFileSync(inputPath, "utf8"));
if (raw.camera) delete raw.camera.derived;
const check = validateStage(raw);
if (!check.ok || !check.data) {
  console.error("Stage validation failed:", check.errors);
  process.exit(1);
}
const derived = evaluateStage(check.data);
const trajectory = exportRealEstate10k(check.data.camera, { target: "wan_fun" }).split("\\n");
console.log(JSON.stringify({ derived, trajectory_frames: trajectory.length - 1 }, null, 2));
`;
}

export function generateSkillBundle(
  cards: readonly AdtCardEnvelope[],
  outputDir: string,
  options?: SkillGenerateOptions,
): { skillMdPath: string; catalogCsvPath: string; compileScriptPath: string } {
  const skillName = options?.skillName ?? "adt-storyboard-pack";
  const description =
    options?.description ??
    "ADT compliant short-drama storyboard skill bundle with character continuity locks and deterministic camera compilation.";

  for (const card of cards) {
    const res = validateCard(card);
    if (!res.ok) {
      throw new Error(`Invalid card ${card.id}: ${res.errors.map((e) => e.message).join("; ")}`);
    }
  }

  fs.mkdirSync(path.join(outputDir, "scripts"), { recursive: true });
  const skillMdPath = path.join(outputDir, "SKILL.md");
  const catalogCsvPath = path.join(outputDir, "catalog.csv");
  const compileScriptPath = path.join(outputDir, "scripts", "compile_shot.mjs");

  fs.writeFileSync(skillMdPath, buildSkillMarkdown(skillName, description), "utf8");
  fs.writeFileSync(catalogCsvPath, buildCatalogCsv(cards), "utf8");
  fs.writeFileSync(compileScriptPath, buildCompileShotScript(), { encoding: "utf8", mode: 0o755 });

  return { skillMdPath, catalogCsvPath, compileScriptPath };
}
