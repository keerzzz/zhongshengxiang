import type { ConflictRules, ElementDimension } from "@zsx/spec";

export interface InheritanceContext {
  readonly id: string;
  readonly dimension: ElementDimension;
  readonly field: string;
  readonly path: readonly string[];
  readonly nameZh: string;
  readonly nameEn: string;
}

export interface InheritedConflictResult {
  readonly ruleName: string;
  readonly conflictRules: ConflictRules;
  readonly decouplingNote?: string;
}

function includesAny(haystack: string, needles: readonly string[]): boolean {
  const lower = haystack.toLowerCase();
  return needles.some((needle) => lower.includes(needle.toLowerCase()));
}

const VOICE_LIPSYNC_WORD_RE =
  /\b(?:dialogue|lip[\s_-]*sync|lipsync|sing|singing|sings|sang|sung|singer|singers|song|songs)\b/i;

function isVoiceOrSingingAction(ctx: InheritanceContext): boolean {
  if (
    ctx.id.startsWith("D1.ACT.VOICE.SING.") ||
    ctx.id.startsWith("D1.ACT.VOICE.LIPSYNC.") ||
    ctx.id.startsWith("D1.ACT.DIALOGUE.")
  ) {
    return true;
  }
  const normalizedEn = `${ctx.id} ${ctx.path.join(" ")} ${ctx.nameEn}`.replace(/[._-]+/g, " ");
  if (VOICE_LIPSYNC_WORD_RE.test(normalizedEn)) {
    return true;
  }
  return includesAny(`${ctx.path.join(" ")} ${ctx.nameZh}`, ["对白", "口型", "台词", "唱歌", "演唱", "播客"]);
}

/**
 * Merges base `ConflictRules` with inherited rules, preserving explicit `core` fields
 * while deep-merging `FORCE_LOCK` and deduplicating `FORBID`.
 */
export function mergeConflictRules(
  primary: ConflictRules | undefined,
  fallback: ConflictRules | undefined,
): ConflictRules | undefined {
  if (!primary && !fallback) {
    return undefined;
  }
  if (!primary) {
    return fallback;
  }
  if (!fallback) {
    return primary;
  }

  const mergedForbid = Array.from(
    new Set([...(primary.FORBID ?? []), ...(fallback.FORBID ?? [])]),
  );

  const mergedForceLock =
    fallback.FORCE_LOCK || primary.FORCE_LOCK
      ? { ...fallback.FORCE_LOCK, ...primary.FORCE_LOCK }
      : undefined;

  const result: Record<string, unknown> = {
    ...fallback,
    ...primary,
  };
  if (mergedForbid.length > 0) {
    result["FORBID"] = mergedForbid;
  }
  if (mergedForceLock && Object.keys(mergedForceLock).length > 0) {
    result["FORCE_LOCK"] = mergedForceLock;
  }
  return result as ConflictRules;
}

/**
 * Tree-based conflict rule inheritance fallback (`docs/STANDARD.md` §6) keyed by `id` / `field` / `path`.
 * Every target ID references a real primary ID in the canonical lexicon.
 */
export function inheritDefaultConflictRules(
  ctx: InheritanceContext,
): InheritedConflictResult | undefined {
  const textBag = `${ctx.id} ${ctx.field} ${ctx.path.join(" ")} ${ctx.nameZh} ${ctx.nameEn}`;

  // 1. Lighting / Time-of-day polarity mutex (exclude twilight/sunrise/sunset where moon may coexist)
  if (ctx.field === "3.3_lighting" || ctx.id.startsWith("D3.LIGHT.") || ctx.id.startsWith("D2.TIME.")) {
    const isTwilight = includesAny(textBag, ["sunrise", "sunset", "twilight", "blue_hour", "黄昏", "日落", "破晓", "晨曦"]);
    const isDayOrSun =
      !isTwilight &&
      includesAny(textBag, [
        "midday",
        "noon",
        "daylight",
        "harsh_sun",
        "direct_sunlight",
        "晴",
        "正午",
        "日光",
        "阳光",
        "烈日",
      ]);
    const isNightOrMoon = includesAny(textBag, [
      "moonlight",
      "midnight",
      "starlight",
      "dead_of_night",
      "月光",
      "黑夜",
      "午夜",
      "星光",
    ]);

    if (isDayOrSun && !isNightOrMoon) {
      return {
        ruleName: "tree.lighting_time_mutex",
        conflictRules: {
          FORBID: [
            "D3.LIGHT.SOURCE.NATURAL.moonlight",
            "D3.LIGHT.GROUP.cool_blue_moonlight",
            "D2.TIME.DAYPART.midnight",
          ],
          RECOMMEND_LOCK: { lighting_polarity: "day_sunlight" },
        },
        decouplingNote: "光源时段互斥：正午强日光与冷蓝月光/午夜不可同选",
      };
    }

    if (isNightOrMoon && !isDayOrSun) {
      return {
        ruleName: "tree.lighting_time_mutex",
        conflictRules: {
          FORBID: [
            "D3.LIGHT.GROUP.hard_midday_direct_sunlight",
            "D2.TIME.GROUP.bright_harsh_midday_sun",
            "D2.TIME.DAYPART.noon",
          ],
          RECOMMEND_LOCK: { lighting_polarity: "night_moonlight" },
        },
        decouplingNote: "光源时段互斥：月光/午夜夜景与正午日光不可同选",
      };
    }

    if (ctx.field === "3.3_lighting") {
      return {
        ruleName: "tree.lighting_time_mutex",
        conflictRules: {
          RECOMMEND_LOCK: { lighting_polarity: "single_consistent_key_light" },
        },
        decouplingNote: "光源一致性规则：同镜头保持单一主光源方向与色温",
      };
    }
  }

  // 2. Speed / temporal rate mutex (slow-motion vs time-lapse)
  if (ctx.id.startsWith("D3.SPEED.")) {
    if (includesAny(textBag, ["slow", "bullet_time", "慢动作", "升格"])) {
      return {
        ruleName: "tree.speed_time_mutex",
        conflictRules: {
          FORBID: [
            "D3.SPEED.LAPSE.timelapse",
            "D3.SPEED.LAPSE.hyperlapse",
            "D3.SPEED.FAST.fast_forward",
          ],
        },
        decouplingNote: "时间流速互斥：慢动作/升格不可与延时摄影同选",
      };
    }
    if (includesAny(textBag, ["timelapse", "hyperlapse", "fast", "延时", "快放", "降格"])) {
      return {
        ruleName: "tree.speed_time_mutex",
        conflictRules: {
          FORBID: ["D3.SPEED.SLOW.slowmo", "D3.SPEED.SLOW.super_slow"],
        },
        decouplingNote: "时间流速互斥：延时/快放不可与慢动作同选",
      };
    }
  }

  // 3. Camera movement mutexes (Dolly push/pull, Pan vs Truck, Static locked-off)
  if (ctx.id.startsWith("D3.MOVE.") || (ctx.field === "3.5_camera" && includesAny(ctx.id, [".MOVE."]))) {
    if (includesAny(ctx.id, ["static", "locked"]) || includesAny(textBag, ["固定镜头", "locked-off"])) {
      return {
        ruleName: "tree.camera_move_static_mutex",
        conflictRules: {
          FORBID: [
            "D3.MOVE.DOLLY.push_in",
            "D3.MOVE.DOLLY.pull_out",
            "D3.MOVE.ORBIT.orbit_360",
            "D3.MOVE.AERIAL.fpv",
            "D3.MOVE.ROTATE.whip_pan",
          ],
        },
        decouplingNote: "固定机位互斥：不可与推拉/环绕/FPV/甩镜等大位移运镜同选",
      };
    }

    if (includesAny(ctx.id, ["push_in", "dolly_in"]) || includesAny(textBag, ["推镜头", "push in", "dolly in"])) {
      return {
        ruleName: "tree.camera_move_dolly_mutex",
        conflictRules: {
          FORBID: ["D3.MOVE.DOLLY.pull_out", "D3.MOVE.ZOOM.zoom_in", "D3.MOVE.STATIC.locked"],
        },
        decouplingNote: "推拉运镜互斥：物理推近不可与拉远、光学变焦或固定机位同时叠加（除非希区柯克变焦）",
      };
    }

    if (includesAny(ctx.id, ["pull_out", "dolly_out"]) || includesAny(textBag, ["拉镜头", "pull out", "dolly out"])) {
      return {
        ruleName: "tree.camera_move_dolly_mutex",
        conflictRules: {
          FORBID: ["D3.MOVE.DOLLY.push_in", "D3.MOVE.STATIC.locked"],
        },
        decouplingNote: "推拉运镜互斥：拉镜头不可与推镜头或固定机位同选",
      };
    }

    if (includesAny(ctx.id, ["pan_"]) || includesAny(textBag, ["左摇", "右摇", "pan left", "pan right"])) {
      return {
        ruleName: "tree.camera_move_pan_truck_mutex",
        conflictRules: {
          FORBID: ["D3.MOVE.TRUCK.truck_left", "D3.MOVE.TRUCK.truck_right", "D3.MOVE.STATIC.locked"],
          RECOMMEND_LOCK: { hailuo_single_axis: true },
        },
        decouplingNote: "Pan-Truck 互斥：海螺等模型不可在同一镜头混用摇镜(Pan)与横移(Truck)",
      };
    }

    if (includesAny(ctx.id, ["truck_"]) || includesAny(textBag, ["左移", "右移", "truck left", "truck right"])) {
      return {
        ruleName: "tree.camera_move_pan_truck_mutex",
        conflictRules: {
          FORBID: ["D3.MOVE.ROTATE.pan_left", "D3.MOVE.ROTATE.pan_right", "D3.MOVE.STATIC.locked"],
          RECOMMEND_LOCK: { hailuo_single_axis: true },
        },
        decouplingNote: "Pan-Truck 互斥：横移(Truck)不可与摇镜(Pan)同镜混用",
      };
    }

    return {
      ruleName: "tree.camera_move_general_mutex",
      conflictRules: {
        FORBID: ["D3.MOVE.STATIC.locked"],
      },
      decouplingNote: "运动运镜默认互斥固定机位",
    };
  }

  // 4. Dialogue & lip-sync framing protection
  if (
    ctx.field === "A.3_voice" ||
    ctx.id.startsWith("SND.VOICE.") ||
    (ctx.field === "1.3_action" && isVoiceOrSingingAction(ctx))
  ) {
    return {
      ruleName: "tree.voice_lipsync_guard",
      conflictRules: {
        FORBID: [
          "D3.SHOT.STD.extreme_long",
          "D3.MOVE.AERIAL.fpv",
          "D3.MOVE.ROTATE.whip_pan",
          "D3.ANGLE.VERT.worms_eye",
        ],
        RECOMMEND_LOCK: { framing_range: ["medium_shot", "close_up"] },
      },
      decouplingNote: "对白口型保护：禁用大远景/FPV/甩镜/虫视，建议景别锁定中景至近景",
    };
  }

  // 5. 3.1 Art Style vs 3.6 Texture & Medium decoupling
  if (ctx.field === "3.1_art_style" || ctx.id.startsWith("D3.ART.")) {
    const isFlatOrStylized = includesAny(textBag, [
      "vector",
      "pixel",
      "anime",
      "cartoon",
      "cel",
      "3d",
      "vinyl",
      "plush",
      "扁平",
      "矢量",
      "像素",
      "二次元",
      "手办",
      "毛绒",
      "卡通",
    ]);
    return {
      ruleName: "tree.style_texture_decouple",
      conflictRules: {
        ...(isFlatOrStylized
          ? {
              FORBID: [
                "D3.LOOK.FILM.grain_heavy",
                "D3.LOOK.FILM.16mm",
                "D3.LOOK.VIDEO.vhs",
                "D3.LOOK.VIDEO.cctv",
              ],
            }
          : {}),
        RECOMMEND_LOCK: { decouple_rule: "3.1_style_no_grain_terms" },
      },
      decouplingNote: "3.1 画风管造型与渲染管线，严禁混入 3.6 颗粒/模拟噪点词",
    };
  }

  if (ctx.field === "3.6_texture" || ctx.id.startsWith("D3.LOOK.") || ctx.id.startsWith("D3.MAT.")) {
    const isCleanDigital = includesAny(textBag, ["8k", "4k", "hdr", "ultra-hd", "clean", "极净", "超清"]);
    const isRetroAnalog = includesAny(textBag, ["vhs", "cctv", "16mm", "grain", "crt", "scratches", "颗粒", "录像带"]);
    return {
      ruleName: "tree.style_texture_decouple",
      conflictRules: {
        ...(isCleanDigital
          ? {
              FORBID: [
                "D3.LOOK.FILM.grain_heavy",
                "D3.LOOK.VIDEO.vhs",
                "D3.LOOK.VIDEO.cctv",
                "D3.LOOK.FILM.scratches",
              ],
            }
          : isRetroAnalog
            ? {
                FORBID: [
                  "D3.LOOK.QUALITY.8k",
                  "D3.ART.2D.flat_vector_motion_graphics_illustration",
                ],
              }
            : {}),
        RECOMMEND_LOCK: { decouple_rule: "3.6_medium_no_style_names" },
      },
      decouplingNote: "3.6 介质质感管信号与颗粒镀膜，不写入 3.1 画风名称",
    };
  }

  // 6. Action decoupling & time-freeze guard
  if (ctx.field === "1.3_action" || ctx.id.startsWith("D1.ACT.")) {
    if (includesAny(textBag, ["time-freeze", "time_freeze", "时间冻结", "悬停"])) {
      return {
        ruleName: "tree.action_timefreeze_guard",
        conflictRules: {
          FORBID: ["D3.MOVE.STATIC.locked"],
          RECOMMEND_LOCK: ["D3.MOVE.ORBIT.bullet_time", "D3.MOVE.DOLLY.push_in"],
        },
        decouplingNote: "时间冻结冲击波禁用固定机位，推荐子弹时间或推镜",
      };
    }
    return {
      ruleName: "tree.d1_action_decouple",
      conflictRules: {
        RECOMMEND_LOCK: { decouple_rule: "1.3_subject_dynamics_only" },
      },
      decouplingNote: "1.3 动作仅描述画内主体动力学，不写入 3.5 摄影机运动",
    };
  }

  if (ctx.field === "1.2_look" || ctx.id.startsWith("D1.LOOK.")) {
    return {
      ruleName: "tree.d1_look_scope",
      conflictRules: {
        RECOMMEND_LOCK: { slot_scope: "appearance_only" },
      },
    };
  }

  if (ctx.field === "2.2_era" || ctx.id.startsWith("D2.ERA.")) {
    return {
      ruleName: "tree.d2_era_consistency",
      conflictRules: {
        RECOMMEND_LOCK: { era_consistency: true },
      },
    };
  }

  return undefined;
}
