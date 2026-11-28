import type { CameraAngleEnum, LensBandEnum, MovePrimitiveEnum, MoveSpeedEnum, ShotSizeEnum } from "../shot-rules/index.js";

export interface PlatformProfile {
  shotSizeMap: Record<ShotSizeEnum, { zh: string; en: string }>;
  angleMap: Record<CameraAngleEnum, { zh: string; en: string }>;
  lensMap: Record<LensBandEnum, { zh: string; en: string }>;
  moveMap: Record<MovePrimitiveEnum, { zh: string; en: string }>;
  speedMap: Record<MoveSpeedEnum, { zh: string; en: string }>;
  maxMovesPerShot: number;
  templateOrder: Array<"camera" | "subject" | "scene" | "style">;
}

export interface PlatformVocabularyMap {
  version: string;
  platforms: Record<string, PlatformProfile>;
}

/**
 * Open-source built-in general cinematography vocabulary (`general@0.2`).
 * Strictly enforces Chinese 5-part shot mapping: 中景 = MWS (knees up), 中近景/半身 = MS (waist up).
 */
export const GENERAL_PLATFORM_PROFILE: PlatformProfile = {
  shotSizeMap: {
    ECU: { zh: "大特写", en: "extreme close-up" },
    CU: { zh: "特写", en: "close-up" },
    MCU: { zh: "近景", en: "medium close-up" },
    MS: { zh: "中近景（半身）", en: "medium shot (waist up)" },
    MWS: { zh: "中景（膝以上）", en: "medium wide shot (knees up)" },
    FS: { zh: "全景", en: "full shot" },
    LS: { zh: "远景", en: "long shot" },
    ELS: { zh: "大远景", en: "extreme long shot" },
    OUT_OF_FRAME: { zh: "主体出画", en: "subject out of frame" },
  },
  angleMap: {
    eye_level: { zh: "平视", en: "eye level" },
    high: { zh: "俯拍", en: "high angle" },
    low: { zh: "仰拍", en: "low angle" },
    overhead: { zh: "正俯顶拍", en: "top-down overhead shot" },
    aerial: { zh: "高空俯拍", en: "aerial shot" },
    worm: { zh: "极低仰拍", en: "worm's-eye view" },
  },
  lensMap: {
    ultra_wide: { zh: "超广角镜头", en: "ultra-wide lens" },
    wide: { zh: "广角镜头", en: "wide-angle lens" },
    medium: { zh: "标准镜头", en: "standard lens" },
    long: { zh: "长焦镜头", en: "telephoto lens" },
  },
  moveMap: {
    push_in: { zh: "推镜", en: "dolly in" },
    pull_out: { zh: "拉镜", en: "dolly out" },
    truck_left: { zh: "左移镜", en: "truck left" },
    truck_right: { zh: "右移镜", en: "truck right" },
    pedestal_up: { zh: "升镜", en: "pedestal up" },
    pedestal_down: { zh: "降镜", en: "pedestal down" },
    pan_left: { zh: "左摇镜", en: "pan left" },
    pan_right: { zh: "右摇镜", en: "pan right" },
    tilt_up: { zh: "上仰摇", en: "tilt up" },
    tilt_down: { zh: "下俯摇", en: "tilt down" },
    roll_cw: { zh: "顺时针滚转", en: "roll clockwise" },
    roll_ccw: { zh: "逆时针滚转", en: "roll counter-clockwise" },
    zoom_in: { zh: "变焦拉近", en: "zoom in" },
    zoom_out: { zh: "变焦拉远", en: "zoom out" },
    dolly_zoom: { zh: "希区柯克变焦", en: "dolly zoom" },
    arc_left: { zh: "向左环绕", en: "orbit left" },
    arc_right: { zh: "向右环绕", en: "orbit right" },
    follow: { zh: "跟拍", en: "tracking follow shot" },
    static: { zh: "固定机位", en: "static camera" },
  },
  speedMap: {
    slow: { zh: "缓慢", en: "slowly" },
    medium: { zh: "匀速", en: "steadily" },
    fast: { zh: "快速", en: "quickly" },
  },
  maxMovesPerShot: 2,
  templateOrder: ["camera", "subject", "scene", "style"],
};

export const BUILTIN_VOCABULARY_MAP: PlatformVocabularyMap = {
  version: "general@0.2",
  platforms: {
    general: GENERAL_PLATFORM_PROFILE,
  },
};
