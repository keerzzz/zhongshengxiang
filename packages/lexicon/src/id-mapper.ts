import type { DimensionKind, LayerKind } from "@zsx/spec";

export interface MappedIdResult {
  readonly id: string;
  readonly originalId: string;
  readonly aliasIds: string[];
  readonly layer: LayerKind;
  readonly dimension: DimensionKind;
  readonly field: string;
  readonly promptInjectionAllowed: boolean;
}

const SOUND_VOICE_TOKENS = new Set([
  "no_dialogue",
  "lip_sync",
  "veo_dialogue",
  "kling_role",
  "kling_lang",
  "kling_bind",
]);

const SOUND_SFX_TOKENS = new Set(["veo_sfx", "veo_amb"]);

/**
 * Sanitizes a string segment so it matches `@zsx/spec`'s `SEMANTIC_ID_REGEX` segment rules.
 */
export function sanitizeSemanticSegment(segment: string, uppercase = false): string {
  const cleaned = segment
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const nonEmpty = cleaned.length > 0 ? cleaned : "item";
  return uppercase ? nonEmpty.toUpperCase() : nonEmpty;
}

/**
 * Produces a deterministic ASCII slug suitable for semantic ID leaf segments.
 */
export function toSemanticSlug(enText: string, fallbackPrefix = "item"): string {
  const normalized = enText
    .toLowerCase()
    .replace(/\(.*?\)|（.*?）/g, " ")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  if (normalized.length === 0) {
    return fallbackPrefix;
  }
  const parts = normalized.split("_").filter((p) => p.length > 0);
  const sliced = parts.slice(0, 5).join("_");
  return sliced.length > 0 ? sliced : fallbackPrefix;
}

function inferSoundField(rest: string): string {
  if (rest.startsWith("MUSIC.") || rest.startsWith("MOOD.")) {
    return "A.1_bgm";
  }
  if (rest.startsWith("SFX.") || rest.startsWith("AMB.")) {
    return "A.2_sfx";
  }
  if (rest.startsWith("VOICE.")) {
    return "A.3_voice";
  }
  if (rest.startsWith("ASMR.")) {
    return "A.4_asmr";
  }
  const leaf = rest.split(".").pop() ?? "";
  if (SOUND_VOICE_TOKENS.has(leaf)) {
    return "A.3_voice";
  }
  if (SOUND_SFX_TOKENS.has(leaf)) {
    return "A.2_sfx";
  }
  return "A.1_bgm";
}

function inferExistingField(id: string): { layer: LayerKind; dimension: DimensionKind; field: string } {
  if (id.startsWith("SPC.")) {
    if (id.startsWith("SPC.RATIO.")) {
      return { layer: "spec", dimension: "D4", field: "4.3_aspect_ratio" };
    }
    if (id.startsWith("SPC.INPUT.")) {
      return { layer: "spec", dimension: "D4", field: "4.1_input_mode" };
    }
    if (id.startsWith("SPC.MODEL.")) {
      return { layer: "spec", dimension: "D4", field: "4.2_model_compatibility" };
    }
    if (id.startsWith("SPC.DURATION.") || id.startsWith("SPC.FPS.")) {
      return { layer: "spec", dimension: "D4", field: "4.4_duration_and_fps" };
    }
    if (id.startsWith("SPC.RES.") || id.startsWith("SPC.ENC.")) {
      return { layer: "spec", dimension: "D4", field: "4.5_resolution_and_quality" };
    }
    if (id.startsWith("SPC.REUSE.")) {
      return { layer: "spec", dimension: "D4", field: "4.6_reusability" };
    }
    if (id.startsWith("SPC.AUDIO.")) {
      return { layer: "spec", dimension: "D4", field: "4.7_audio_track_spec" };
    }
    if (id.startsWith("SPC.RIGHTS.")) {
      return { layer: "spec", dimension: "D4", field: "4.8_rights_and_compliance" };
    }
    return { layer: "spec", dimension: "D4", field: "4.0_spec" };
  }
  if (id.startsWith("RCP.")) {
    return { layer: "recipe", dimension: "RCP", field: "R.0_recipe" };
  }
  if (id.startsWith("SND.")) {
    return { layer: "element", dimension: "SND", field: inferSoundField(id.slice(4)) };
  }
  if (id.startsWith("D1.")) {
    if (id.startsWith("D1.LOOK.")) {
      return { layer: "element", dimension: "D1", field: "1.2_look" };
    }
    if (id.startsWith("D1.ACT.")) {
      return { layer: "element", dimension: "D1", field: "1.3_action" };
    }
    return { layer: "element", dimension: "D1", field: "1.1_role" };
  }
  if (id.startsWith("D2.")) {
    if (id.startsWith("D2.ERA.")) {
      return { layer: "element", dimension: "D2", field: "2.2_era" };
    }
    if (id.startsWith("D2.TIME.")) {
      return { layer: "element", dimension: "D2", field: "2.3_atmosphere" };
    }
    if (id.startsWith("D2.FX.")) {
      return { layer: "element", dimension: "D2", field: "2.4_vfx" };
    }
    return { layer: "element", dimension: "D2", field: "2.1_scene" };
  }
  if (id.startsWith("D3.ART.")) {
    return { layer: "element", dimension: "D3", field: "3.1_art_style" };
  }
  if (id.startsWith("D3.GENRE.") || id.startsWith("D3.LOOK.GENRE.")) {
    return { layer: "element", dimension: "D3", field: "3.2_genre" };
  }
  if (id.startsWith("D3.LIGHT.")) {
    return { layer: "element", dimension: "D3", field: "3.3_lighting" };
  }
  if (id.startsWith("D3.COLOR.")) {
    return { layer: "element", dimension: "D3", field: "3.4_color" };
  }
  if (id.startsWith("D3.MAT.") || id.startsWith("D3.LOOK.")) {
    return { layer: "element", dimension: "D3", field: "3.6_texture" };
  }
  return { layer: "element", dimension: "D3", field: "3.5_camera" };
}

/**
 * Deterministically maps Phase-2 legacy prefixes (`PER.*`, `WLD.*`, `AV.*`)
 * to zsx-spec 4-dimension dotted IDs (`D1.*`, `D2.*`, `D3.*`, `SND.*`, `SPC.RATIO.*`),
 * preserving the original ID in `aliasIds`.
 */
export function mapLegacyId(rawId: string): MappedIdResult {
  const originalId = rawId.trim();

  if (
    originalId.startsWith("D1.") ||
    originalId.startsWith("D2.") ||
    originalId.startsWith("D3.") ||
    originalId.startsWith("SND.") ||
    originalId.startsWith("SPC.") ||
    originalId.startsWith("RCP.")
  ) {
    const inferred = inferExistingField(originalId);
    return {
      id: originalId,
      originalId,
      aliasIds: [],
      layer: inferred.layer,
      dimension: inferred.dimension,
      field: inferred.field,
      promptInjectionAllowed: inferred.layer === "element",
    };
  }

  if (originalId.startsWith("PER.")) {
    const rest = originalId.slice(4);
    const id = `D1.${rest}`;
    let field = "1.1_role";
    if (rest.startsWith("LOOK.")) {
      field = "1.2_look";
    } else if (rest.startsWith("ACT.")) {
      field = "1.3_action";
    }
    return {
      id,
      originalId,
      aliasIds: [originalId],
      layer: "element",
      dimension: "D1",
      field,
      promptInjectionAllowed: true,
    };
  }

  if (originalId.startsWith("WLD.")) {
    const rest = originalId.slice(4);
    if (rest.startsWith("SCENE.")) {
      return {
        id: `D2.${rest}`,
        originalId,
        aliasIds: [originalId],
        layer: "element",
        dimension: "D2",
        field: "2.1_scene",
        promptInjectionAllowed: true,
      };
    }
    if (rest.startsWith("ERA.")) {
      return {
        id: `D2.${rest}`,
        originalId,
        aliasIds: [originalId],
        layer: "element",
        dimension: "D2",
        field: "2.2_era",
        promptInjectionAllowed: true,
      };
    }
    if (rest.startsWith("TIME.")) {
      return {
        id: `D2.${rest}`,
        originalId,
        aliasIds: [originalId],
        layer: "element",
        dimension: "D2",
        field: "2.3_atmosphere",
        promptInjectionAllowed: true,
      };
    }
    if (rest.startsWith("FX.")) {
      return {
        id: `D2.${rest}`,
        originalId,
        aliasIds: [originalId],
        layer: "element",
        dimension: "D2",
        field: "2.4_vfx",
        promptInjectionAllowed: true,
      };
    }
    if (rest.startsWith("ART.")) {
      return {
        id: `D3.${rest}`,
        originalId,
        aliasIds: [originalId],
        layer: "element",
        dimension: "D3",
        field: "3.1_art_style",
        promptInjectionAllowed: true,
      };
    }
    if (rest.startsWith("GENRE.")) {
      return {
        id: `D3.${rest}`,
        originalId,
        aliasIds: [originalId],
        layer: "element",
        dimension: "D3",
        field: "3.2_genre",
        promptInjectionAllowed: true,
      };
    }
    if (rest.startsWith("LIGHT.")) {
      return {
        id: `D3.${rest}`,
        originalId,
        aliasIds: [originalId],
        layer: "element",
        dimension: "D3",
        field: "3.3_lighting",
        promptInjectionAllowed: true,
      };
    }
    if (rest.startsWith("COLOR.")) {
      return {
        id: `D3.${rest}`,
        originalId,
        aliasIds: [originalId],
        layer: "element",
        dimension: "D3",
        field: "3.4_color",
        promptInjectionAllowed: true,
      };
    }
    if (rest.startsWith("MAT.")) {
      return {
        id: `D3.${rest}`,
        originalId,
        aliasIds: [originalId],
        layer: "element",
        dimension: "D3",
        field: "3.6_texture",
        promptInjectionAllowed: true,
      };
    }
    throw new Error(`Unsupported WLD.* legacy prefix: "${originalId}"`);
  }

  if (originalId.startsWith("AV.")) {
    const rest = originalId.slice(3);
    if (rest.startsWith("RATIO.")) {
      const ratioRest = rest.slice(6);
      return {
        id: `SPC.RATIO.${ratioRest}`,
        originalId,
        aliasIds: [originalId],
        layer: "spec",
        dimension: "D4",
        field: "4.3_aspect_ratio",
        promptInjectionAllowed: false,
      };
    }
    if (rest.startsWith("SOUND.")) {
      const soundRest = rest.slice(6);
      return {
        id: `SND.${soundRest}`,
        originalId,
        aliasIds: [originalId],
        layer: "element",
        dimension: "SND",
        field: inferSoundField(soundRest),
        promptInjectionAllowed: true,
      };
    }
    if (rest.startsWith("LOOK.GENRE.")) {
      return {
        id: `D3.${rest}`,
        originalId,
        aliasIds: [originalId],
        layer: "element",
        dimension: "D3",
        field: "3.2_genre",
        promptInjectionAllowed: true,
      };
    }
    if (rest.startsWith("LOOK.")) {
      return {
        id: `D3.${rest}`,
        originalId,
        aliasIds: [originalId],
        layer: "element",
        dimension: "D3",
        field: "3.6_texture",
        promptInjectionAllowed: true,
      };
    }
    if (
      rest.startsWith("SHOT.") ||
      rest.startsWith("ANGLE.") ||
      rest.startsWith("MOVE.") ||
      rest.startsWith("LENS.") ||
      rest.startsWith("COMP.") ||
      rest.startsWith("SPEED.") ||
      rest.startsWith("EDIT.")
    ) {
      return {
        id: `D3.${rest}`,
        originalId,
        aliasIds: [originalId],
        layer: "element",
        dimension: "D3",
        field: "3.5_camera",
        promptInjectionAllowed: true,
      };
    }
    throw new Error(`Unsupported AV.* legacy prefix: "${originalId}"`);
  }

  throw new Error(`Unsupported legacy ID prefix: "${originalId}"`);
}

/**
 * Ensures global uniqueness of semantic IDs across all asset layers by appending
 * a numeric suffix (`_2`, `_3`, ...) if a collision occurs.
 */
export function ensureUniqueId(
  candidateId: string,
  usedIds: Set<string>,
  disambiguatedLog?: Array<{ originalCandidate: string; assignedId: string }>,
): string {
  if (!usedIds.has(candidateId)) {
    usedIds.add(candidateId);
    return candidateId;
  }

  let counter = 2;
  let nextId = `${candidateId}_${counter}`;
  while (usedIds.has(nextId)) {
    counter += 1;
    nextId = `${candidateId}_${counter}`;
  }
  usedIds.add(nextId);
  disambiguatedLog?.push({ originalCandidate: candidateId, assignedId: nextId });
  return nextId;
}
