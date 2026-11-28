import {
  GENERAL_PLATFORM_PROFILE,
  type PlatformProfile,
  type PlatformVocabularyMap,
} from "@adt/core";

function withMoveOverrides(
  overrides: Partial<PlatformProfile["moveMap"]>,
  maxMovesPerShot = 2,
): PlatformProfile {
  return {
    ...GENERAL_PLATFORM_PROFILE,
    moveMap: {
      ...GENERAL_PLATFORM_PROFILE.moveMap,
      ...overrides,
    },
    maxMovesPerShot,
  };
}

/**
 * Commercial monthly vocabulary registry `platform_map@2026-11`.
 * Keeps Chinese 5-part shot mapping strictly aligned (MWS = 中景（膝以上）),
 * fixes Vidu "推" -> zoom_in, Seedance whitebox/capsule guidance, and Kling camera_control tokens.
 */
export const COMMERCIAL_PLATFORM_MAP_2026_11: PlatformVocabularyMap = {
  version: "platform_map@2026-11",
  platforms: {
    general: GENERAL_PLATFORM_PROFILE,
    kling: withMoveOverrides({
      push_in: { zh: "镜头推进（dolly_in）", en: "smooth camera push in (dolly in)" },
      pull_out: { zh: "镜头拉远（dolly_out）", en: "smooth camera pull out (dolly out)" },
    }),
    seedance: withMoveOverrides({
      push_in: { zh: "参照胶囊白模匀速推进", en: "follow capsule whitebox camera push in" },
      arc_left: { zh: "参照胶囊白模向左环绕运镜", en: "orbit left following capsule whitebox reference" },
      arc_right: { zh: "参照胶囊白模向右环绕运镜", en: "orbit right following capsule whitebox reference" },
    }),
    vidu: withMoveOverrides({
      // Explicitly disambiguate Vidu: "推" maps to optical zoom-in rather than physical dolly translation
      push_in: { zh: "镜头变焦推近（zoom in）", en: "zoom in" },
      zoom_in: { zh: "镜头变焦推近（zoom in）", en: "zoom in" },
      pull_out: { zh: "镜头变焦拉远（zoom out）", en: "zoom out" },
    }),
    wan: withMoveOverrides({
      push_in: { zh: "按RealEstate10K轨迹前推", en: "camera dolly forward along trajectory" },
      pan_left: { zh: "按轨迹平稳左摇", en: "pan left along camera trajectory" },
    }),
    higgsfield: withMoveOverrides({
      dolly_zoom: { zh: "希区柯克变焦（Dolly Zoom）", en: "Hitchcock dolly zoom vertigo effect" },
    }, 1),
  },
};

export const PLATFORM_BENCHMARK_HIT_RATES = {
  version: "2026-11",
  benchmarks: {
    seedance_2_5_whitebox: 0.88,
    wan_fun_camera: 0.84,
    kling_camera_control: 0.79,
    vidu_zoom_mapped: 0.81,
    text_only_baseline: 0.46,
  },
} as const;
