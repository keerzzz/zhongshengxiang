import type { AdtCardEnvelope } from "@adt/schema";

export interface SkillShotSummary {
  code: string;
  durationSec: number;
  shotSize: string;
  transitionOut?: string;
  note?: string;
  promptZh: string;
  promptEn: string;
}

export interface SkillGenerateOptions {
  skillName?: string;
  description?: string;
  shotsSummary?: readonly SkillShotSummary[];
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
    const outfitRaw = c.outfit as
      | { prompt?: { zh?: string; en?: string }; prompt_zh?: string; prompt_en?: string }
      | undefined;
    const lockZh = anchors?.lock_phrase_zh ?? outfitRaw?.prompt?.zh ?? outfitRaw?.prompt_zh ?? c.title.zh;
    const lockEn = anchors?.lock_phrase_en ?? outfitRaw?.prompt?.en ?? outfitRaw?.prompt_en ?? c.title.en;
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

export function buildSkillMarkdown(
  skillName: string,
  description: string,
  shotsSummary?: readonly SkillShotSummary[],
): string {
  const lines: string[] = [
    "---",
    `name: ${skillName}`,
    `description: ${description}`,
    "---",
    "",
    `# ${skillName}`,
    "",
    "## Hard Compliance & Continuity Rules",
    "1. **Character Continuity Locks (`LOCK-<ROLE>`)**: Always reference character appearances verbatim from `catalog.csv` (`lock_phrase_zh` / `lock_phrase_en`) paired with `role_lock` (`LOCK-XXXX`), compatible with `drama-skills` continuity markers.",
    "2. **Minor Safety (`RSK-MIN-01`)**: Whenever any character has `age_band` in `infant | child | teen`, strictly prohibit violent, bullying, slapping, or mature/suggestive staging and reject any non-`minor_safe` cards.",
    "3. **Deterministic Camera Calculation**: Never fabricate focal lengths, shot-size names, or `camera.derived` blocks by hand (recall Chinese `中景 = MWS` knee-up). Always invoke `scripts/compile_shot.mjs <stage.json>` or the `adt_compile_stage` MCP tool.",
  ];

  if (shotsSummary && shotsSummary.length > 0) {
    lines.push(
      "",
      "## Timeline Storyboard Shots (`stages.json`)",
      "",
      "| Shot | Duration | Shot Size | Transition | Director Note |",
      "|---|---|---|---|---|",
    );
    for (const s of shotsSummary) {
      const noteText = (s.note ?? "").replace(/\|/g, "\\|") || "-";
      lines.push(
        `| ${s.code} | ${s.durationSec.toFixed(1)}s | ${s.shotSize} | ${s.transitionOut ?? "cut"} | ${noteText} |`,
      );
    }
    lines.push("", "### Compiled Prompts");
    for (const s of shotsSummary) {
      lines.push(`- **${s.code}** (ZH): ${s.promptZh}`);
      lines.push(`- **${s.code}** (EN): ${s.promptEn}`);
    }
  }

  return lines.join("\n") + "\n";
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
