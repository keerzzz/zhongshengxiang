#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import {
  buildCatalogCsv,
  buildCompileShotScript,
  buildSkillMarkdown,
  type SkillGenerateOptions,
} from "@adt/core";
import { validateCard, type AdtCardEnvelope } from "@adt/schema";

export { buildCatalogCsv, buildCompileShotScript, buildSkillMarkdown, type SkillGenerateOptions };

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

  fs.writeFileSync(skillMdPath, buildSkillMarkdown(skillName, description, options?.shotsSummary), "utf8");
  fs.writeFileSync(catalogCsvPath, buildCatalogCsv(cards), "utf8");
  fs.writeFileSync(compileScriptPath, buildCompileShotScript(), { mode: 0o755, encoding: "utf8" });

  return { skillMdPath, catalogCsvPath, compileScriptPath };
}
