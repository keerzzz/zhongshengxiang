import type { RefineAdoption } from "@zsx/spec";
import {
  applyStructuredChangesToBaseline,
  isExactStructuredReplay,
  type RegionAnalysis,
  type StructuredChange,
} from "./region-analysis.js";

/** Per-review metadata stays local. A saved record always describes the automatic prompt → final text. */
export interface ReviewedEdit {
  readonly requestKey?: string | undefined;
  readonly baselinePrompt: string;
  readonly finalPrompt: string;
  readonly source: RefineAdoption["source"];
  readonly structuredChanges?: StructuredChange[] | undefined;
  readonly regionAnalysis?: RegionAnalysis | undefined;
}

export interface PromptReview {
  readonly prompt: string;
  readonly reasons: readonly string[];
  readonly warnings?: readonly string[] | undefined;
  readonly requiresConfirmation: boolean;
}

/** Only a complete replay of the agreed text can be archived or used to undo individual edits. */
export function replayableChanges(
  baseline: string,
  finalText: string,
  changes?: StructuredChange[],
  analysis?: RegionAnalysis,
): StructuredChange[] | undefined {
  if (!changes?.length) return undefined;
  const regions = analysis?.regions.map((region) => region.id) ?? [];
  const known = new Set(regions);
  if (
    known.size !== regions.length ||
    changes.some((item) => item.regionId && !known.has(item.regionId))
  )
    return undefined;
  const result = applyStructuredChangesToBaseline(baseline, changes);
  return result.prompt === finalText && isExactStructuredReplay(changes, result)
    ? changes
    : undefined;
}

/**
 * Ordinary completions are prose. Compare matching clauses in order, keeping punctuation and whitespace.
 * Without unambiguous anchors, leave the entire proposal available for manual review.
 */
export function suggestTextChanges(baseline: string, proposal: string): StructuredChange[] {
  if (baseline === proposal || !baseline.trim() || !proposal.trim()) return [];
  const split = (text: string) => text.split(/(?<=[。！？\n])|(?<=[.!?])(?=\s)/u);
  const original = split(baseline);
  const proposed = split(proposal);
  if (original.length !== proposed.length) return [];
  const changes: StructuredChange[] = [];
  const clauses = (s: string) => s.split(/(?<=[，；])|(?<=[,;])(?=\s)/u);
  for (const [index, sentence] of original.entries()) {
    const next = proposed[index]!;
    if (sentence === next) continue;
    const left = clauses(sentence);
    const right = clauses(next);
    const aligned = left.length === right.length && left.length > 1;
    for (const [part, phrase] of (aligned ? left : [sentence]).entries()) {
      const before = phrase.trim();
      const after = (aligned ? right[part]! : next).trim();
      if (before === after) continue;
      if (!before || !after) return [];
      const id = "sentence-" + (index + 1) + (aligned ? "-" + (part + 1) : "");
      changes.push({ id, field: "prompt", before, after, kind: "replace", status: "pending" });
    }
  }
  const all = changes.map((change) => ({ ...change, status: "accepted" as const }));
  return replayableChanges(baseline, proposal, all) ? changes : [];
}
