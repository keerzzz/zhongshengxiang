---
name: zsx-director
description: Use ZhongShengXiang (@zsx/mcp) to select standardized character/scene/camera/audio elements, inspect recipe lock/forbid constraints, and compile cross-model prompts and structured API params across 16 video/image models with strict D4 spec isolation.
---

# ZhongShengXiang Director (`zsx-director`)

> Target audience: External AI short-drama creators and third-party AI Agents integrating ZhongShengXiang via `@zsx/mcp` (stdio).

## Prerequisites

Mount `@zsx/mcp` as an MCP stdio server exposing the 4 canonical tools:
- `search_elements`
- `get_recipe`
- `list_models`
- `compile_prompt`

## Standard Workflow

1. **Discover target model constraints (`list_models`)**:
   - Call `list_models` (optionally with `{ "includeRetired": true }` when migrating legacy projects) to inspect supported video/image models, default versions, language preferences, and retired fallback targets (e.g. `sora_2 -> kling / veo`).
   - Use `defaultVersion` for an explicit default. Compare the returned `model` and `modelVersion` with the requested target. A display label can name multiple versions.
2. **Search standardized elements (`search_elements`)**:
   - Query D1 (subject/action), D2 (world/time/weather), D3 (aesthetics/camera), and SND (audio) elements using `query`, `dimension`, and `model`.
   - Use returned immutable semantic IDs (e.g. `D1.ROLE.HUMAN.AGE.young_adult`, `D1.ACT.EXPR.BASIC.JOY.smile_soft`, `D3.MOVE.DOLLY.push_in`). Never invent unregistered IDs.
3. **Inspect recipe constraints (`get_recipe`)**:
   - When applying a workflow recipe (e.g. `RCP.009` / `RCP.squish_it`), call `get_recipe` first to inspect `conflictRules.FORCE_LOCK` and `conflictRules.FORBID`.
4. **Compile prompt & structured params (`compile_prompt`)**:
   - Pipeline order enforced by `@zsx/compiler`: `expandRecipes -> routeModel -> validateGuardrails -> renderModel`.
   - Put semantic IDs in `elementIds` and bind multi-character attributes via canonical `subjectGroups` buckets (`{ id, anchorId, traitIds, lookIds, actionIds, voiceIds }`).
   - Put all D4 technical specs (`input_mode`, `aspect_ratio`, `duration_and_fps`, `resolution_and_quality`, `rights_and_compliance`) ONLY inside `specs` (`id: "SPC.*"`, `layer: "spec"`, `dimension: "D4"`, `prompt_injection_allowed: false`).
5. **Present output & respect fail-closed diagnostics**:
   - When `SUPPORT_UNANNOTATED` appears, ask the user to check the output. A default `prompt` entry in `supportSummary` does not guarantee model support.
   - Always surface `model` (and `routedFromModel` if rerouted), `prompt`, `negative`, structured `params`, `warnings`, and `blocked`.
   - **Hard stop on `blocked`**: When `blocked.length > 0`, `prompt` is empty (`""`) and `params` is `{}`. Explain every `ruleId` and `suggestedFix` to the user and resolve the conflict before retrying.
   - **Draft only**. If `productionIssues` is non-empty, show the missing inputs. Do not copy, adopt, queue or export the draft for production. Resolve the issues and recompile. Ordinary warnings alone do not prevent delivery.

## Mandatory Safety & Guardrail Rules

- **Never bypass `blocked`**: Never manually reconstruct or hand-splice prompts when `compile_prompt` returns `blocked`.
- **Never inject D4 specs into text**: Never place `--ar`, `1080p`, `24fps`, `SPC.*`, or license tags into `elementIds`, `subjectGroups`, or `freeText`.
- **No automatic paid API generation**: This skill compiles prompts and parameters only; never trigger paid third-party generation without explicit user authorization.
- **Content compliance**: Never create 18+ (NSFW) prompts or unauthorized real-person likeness/IP prompts.

## Examples

### Example 1: Valid Multi-Subject Compilation (Success)

```json
{
  "tool": "compile_prompt",
  "arguments": {
    "elementIds": ["D3.LIGHT.QUALITY.soft", "D3.MOVE.DOLLY.push_in"],
    "subjectGroups": [
      {
        "id": "hero",
        "anchorId": "D1.ROLE.HUMAN.AGE.young_adult",
        "actionIds": ["D1.ACT.EXPR.BASIC.JOY.smile_soft"]
      }
    ],
    "specs": {
      "id": "SPC.DIRECTOR.EXAMPLE_OK",
      "layer": "spec",
      "dimension": "D4",
      "prompt_injection_allowed": false,
      "input_mode": "t2v",
      "aspect_ratio": "16:9",
      "duration_and_fps": { "duration_sec": 5 }
    },
    "targetModel": "kling",
    "language": "zh"
  }
}
```

Expected outcome: `blocked: []`, no production issues, non-empty `prompt` containing both the young adult anchor and gentle smile action, and `params.settings` containing `aspect_ratio: "16:9"` and `duration: 5`.

Change only `input_mode` to `i2v` with no first frame. The text stays available for preview and `blocked` stays empty. Expect `REQUIRED_INPUT_MISSING` in `productionIssues` and stop delivery.

### Example 2: D4 Spec Leaked into `elementIds` (Fail-Closed Block)

```json
{
  "tool": "compile_prompt",
  "arguments": {
    "elementIds": ["SPC.RATIO.16_9", "D1.ROLE.HUMAN.AGE.young_adult"],
    "specs": {
      "id": "SPC.DIRECTOR.EXAMPLE_BLOCKED",
      "layer": "spec",
      "dimension": "D4",
      "prompt_injection_allowed": false,
      "input_mode": "t2v",
      "aspect_ratio": "16:9"
    },
    "targetModel": "kling"
  }
}
```

Expected outcome: `prompt: ""`, `params: {}`, and `blocked` contains `ruleId: "SPEC_IN_ELEMENTS_FORBIDDEN"`. Do not forward to downstream generators; remove `SPC.RATIO.16_9` from `elementIds` and keep `aspect_ratio` inside `specs`.
