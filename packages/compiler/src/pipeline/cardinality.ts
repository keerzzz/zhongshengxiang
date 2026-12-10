import type { Element } from "@zsx/spec";

export type ElementSelectionMode = "single" | "multi";
export type ElementAssetRole = "anchor" | "attachment";
export type AssetScope = "subject" | "scene" | "camera" | "audio";
export type AssetActionKind = "select" | "insert" | "new_subject" | "remove";
export type AssetActionNotice =
  | "missing_subject_placeholder"
  | "cross_species_hint"
  | "replaced_slot"
  | "created_subject";

export interface ElementRoleDescriptor {
  readonly role: ElementAssetRole;
  readonly scope: AssetScope;
  readonly exclusiveSlot: string | null;
  readonly isRoleTrait: boolean;
  readonly isSubjectEntity: boolean;
}

export interface SelectionToggleResult {
  readonly nextIds: string[];
  readonly replacedId?: string | undefined;
  readonly slotGroup?: string | undefined;
}

export interface SubjectGroupState {
  readonly id: string;
  readonly anchorId: string | null;
  readonly traitIds: string[];
  readonly lookIds: string[];
  readonly actionIds: string[];
  readonly voiceIds: string[];
}

export interface AssetSelectionState {
  readonly subjects: SubjectGroupState[];
  readonly activeSubjectId: string | null;
  readonly globalElementIds: string[];
}

export interface ApplyAssetActionResult {
  readonly nextState: AssetSelectionState;
  readonly notice?: AssetActionNotice | undefined;
  readonly replacedId?: string | undefined;
}

const EXCLUSIVE_SLOT_RULES: ReadonlyArray<readonly [prefix: string, group: string]> = [
  ["D1.ROLE.HUMAN.AGE", "D1.ROLE.AGE"],
  ["D1.ROLE.HUMAN.GENDER", "D1.ROLE.GENDER"],
  ["D1.ROLE.HUMAN.BODY", "D1.ROLE.BODY"],
  ["D1.ROLE.HUMAN.ETHNIC", "D1.ROLE.ETHNIC"],
  ["D1.LOOK.SKIN_TONE", "D1.LOOK.SKIN_TONE"],
  ["D1.LOOK.FACE_SHAPE", "D1.LOOK.FACE_SHAPE"],
  ["D1.LOOK.FACE_EYES", "D1.LOOK.FACE_EYES"],
  ["D1.LOOK.FACE_EYECOLOR", "D1.LOOK.FACE_EYECOLOR"],
  ["D1.LOOK.HAIR_LEN", "D1.LOOK.HAIR_LEN"],
  ["D1.LOOK.HAIR_COLOR", "D1.LOOK.HAIR_COLOR"],
  ["D1.LOOK.HAIR_TEX", "D1.LOOK.HAIR_TEX"],
  ["D1.LOOK.HAIR_BANGS", "D1.LOOK.HAIR_BANGS"],
  ["D1.LOOK.FACIAL_HAIR", "D1.LOOK.FACIAL_HAIR"],
  ["D1.LOOK.STATE", "D1.LOOK.STATE"],
  ["D1.ACT.MOTION_QUALITY.SPEED", "D1.ACT.MOTION_QUALITY.SPEED"],
  ["D1.ACT.MOTION_QUALITY.FORCE", "D1.ACT.MOTION_QUALITY.FORCE"],
  ["D1.ACT.MOTION_QUALITY.RHYTHM", "D1.ACT.MOTION_QUALITY.RHYTHM"],
  ["D1.ACT.MOTION_QUALITY.SEQUENCE", "D1.ACT.MOTION_QUALITY.SEQUENCE"],
  ["D1.ACT.MOTION_QUALITY.TIME", "D1.ACT.MOTION_QUALITY.TIME"],
  ["D1.ACT.MOTION_QUALITY.AMPLITUDE", "D1.ACT.MOTION_QUALITY.AMPLITUDE"],
  ["D2.SCENE", "D2.SCENE"],
  ["D2.ERA", "D2.ERA"],
  ["D2.TIME.SEASON", "D2.TIME.SEASON"],
  ["D2.TIME.DAYPART", "D2.TIME.DAYPART"],
  ["D2.TIME.WEATHER", "D2.TIME.WEATHER"],
  ["D3.SHOT.STD", "D3.SHOT.SCALE"],
  ["D3.SHOT.BODY", "D3.SHOT.SCALE"],
  ["D3.ANGLE.VERT", "D3.ANGLE.VERT"],
  ["D3.ANGLE.HORIZ", "D3.ANGLE.HORIZ"],
  ["D3.ANGLE.HEIGHT", "D3.ANGLE.HEIGHT"],
  ["D3.ANGLE.SUBJ", "D3.ANGLE.SUBJ"],
  ["D3.ANGLE.TILT", "D3.ANGLE.TILT"],
  ["D3.LENS.FOCAL", "D3.LENS.FOCAL"],
  ["D3.LENS.DOF", "D3.LENS.DOF"],
  ["D3.LENS.FORMAT", "D3.LENS.FORMAT"],
  ["D3.COLOR.TONE", "D3.COLOR.TONE"],
  ["D3.COLOR.SAT", "D3.COLOR.SAT"],
  ["D3.COLOR.GRADE", "D3.COLOR.GRADE"],
  ["D3.ART", "D3.ART"],
  ["D3.LIGHT.QUALITY", "D3.LIGHT.QUALITY"],
  ["D3.LIGHT.SETUP", "D3.LIGHT.SETUP"],
  ["D3.LOOK.MONO", "D3.LOOK.MONO"],
  ["D3.SPEED", "D3.SPEED"],
  ["D3.MOVE.STATIC", "D3.MOVE.STATIC"],
  ["D3.MOVE.PARAM", "D3.MOVE.PARAM"],
  ["D3.MOVE.RIG", "D3.MOVE.RIG"],
  ["SND.MOOD", "SND.BGM.MOOD"],
];

const EXACT_EXCLUSIVE_SLOT_MAP: Readonly<Record<string, string>> = {
  // Audio mix exclusivity
  "SND.MIX.silent": "SND.MIX.BGM_MODE",
  "SND.MIX.no_bgm": "SND.MIX.BGM_MODE",
  "SND.MIX.music_only": "SND.MIX.BGM_MODE",
  "SND.MIX.diegetic": "SND.MIX.DIEGETIC",
  "SND.MIX.non_diegetic": "SND.MIX.DIEGETIC",

  // D2.TIME.GROUP physical axes
  "D2.TIME.GROUP.first_light_pre_dawn": "D2.TIME.DAYPART",
  "D2.TIME.GROUP.sunrise_morning_light": "D2.TIME.DAYPART",
  "D2.TIME.GROUP.golden_hour_sunset": "D2.TIME.DAYPART",
  "D2.TIME.GROUP.blue_hour_twilight": "D2.TIME.DAYPART",
  "D2.TIME.GROUP.bright_harsh_midday_sun": "D2.TIME.DAYPART",
  "D2.TIME.GROUP.overcast_midday_diffused_daylight": "D2.TIME.DAYPART",
  "D2.TIME.GROUP.midnight_neon_night": "D2.TIME.DAYPART",
  "D2.TIME.GROUP.two_in_the_morning_dead": "D2.TIME.DAYPART",
  "D2.TIME.GROUP.spring_cherry_blossom_and_fresh": "D2.TIME.SEASON",
  "D2.TIME.GROUP.lush_summer_foliage_and_heat": "D2.TIME.SEASON",
  "D2.TIME.GROUP.golden_autumn_falling_leaves": "D2.TIME.SEASON",
  "D2.TIME.GROUP.winter_frost_bare_trees_and": "D2.TIME.SEASON",
  "D2.TIME.GROUP.clear_blue_sky": "D2.TIME.WEATHER",
  "D2.TIME.GROUP.overcast_stormy_dark_clouds": "D2.TIME.WEATHER",
  "D2.TIME.GROUP.light_drizzle_and_misting_rain": "D2.TIME.WEATHER",
  "D2.TIME.GROUP.heavy_pouring_downpour_and_rain": "D2.TIME.WEATHER",
  "D2.TIME.GROUP.heavy_snowfall_and_blizzard": "D2.TIME.WEATHER",
  "D2.TIME.GROUP.supercell_thunderstorm_and_branching_lightning": "D2.TIME.WEATHER",

  // D3.CAM.GROUP physical axes
  "D3.CAM.GROUP.extreme_wide_establishing_shot": "D3.SHOT.SCALE",
  "D3.CAM.GROUP.high_angle_shot_looking_down": "D3.ANGLE.VERT",
  "D3.CAM.GROUP.low_angle_shot_looking_up": "D3.ANGLE.VERT",
  "D3.CAM.GROUP.overhead_bird_s_eye_top": "D3.ANGLE.VERT",
  "D3.CAM.GROUP.worm_s_eye_ground_level": "D3.ANGLE.VERT",
  "D3.CAM.GROUP.first_person_point_of_view": "D3.ANGLE.SUBJ",
  "D3.CAM.GROUP.dutch_angle_canted_tilt": "D3.ANGLE.TILT",
  "D3.CAM.GROUP.head_on_symmetrical_view_three": "D3.ANGLE.HORIZ",
  "D3.CAM.GROUP.static_locked_off_camera_no": "D3.MOVE.STATIC",
  "D3.CAM.GROUP.handheld_sway_aggressive_camera_shake": "D3.MOVE.RIG",
  "D3.CAM.GROUP.ultra_wide_angle_16mm_24mm": "D3.LENS.FOCAL",
  "D3.CAM.GROUP.85mm_200mm_telephoto_lens_with": "D3.LENS.FOCAL",
  "D3.CAM.GROUP.extreme_fisheye_lens_distortion": "D3.LENS.FOCAL",
  "D3.CAM.GROUP.macro_lens_close_focus": "D3.LENS.FOCAL",
  "D3.CAM.GROUP.shallow_depth_of_field_soft": "D3.LENS.DOF",
  "D3.CAM.GROUP.tilt_shift_miniature_lens_effect": "D3.LENS.DOF",
  "D3.CAM.GROUP.anamorphic_widescreen_lens_with_horizontal": "D3.LENS.FORMAT",
  "D3.CAM.GROUP.real_time_natural_motion_speed": "D3.SPEED",
  "D3.CAM.GROUP.high_frame_rate_slow_motion": "D3.SPEED",
  "D3.CAM.GROUP.fast_motion_and_dynamic_speed": "D3.SPEED",
  "D3.CAM.GROUP.time_lapse_and_hyperlapse": "D3.SPEED",
  "D3.CAM.GROUP.bullet_time_freeze_frame_camera": "D3.SPEED",
  "D3.CAM.GROUP.low_shutter_step_printing_motion": "D3.SPEED",

  // D3.LIGHT.GROUP physical axes (additive sources stay null)
  "D3.LIGHT.GROUP.hard_midday_direct_sunlight": "D3.LIGHT.QUALITY",
  "D3.LIGHT.GROUP.overcast_softbox_sky_natural_light": "D3.LIGHT.QUALITY",
  "D3.LIGHT.GROUP.low_key_dramatic_chiaroscuro_high": "D3.LIGHT.QUALITY",
  "D3.LIGHT.GROUP.high_key_bright_softbox_diffused": "D3.LIGHT.QUALITY",
  "D3.LIGHT.GROUP.rembrandt_lighting_with_cheek_light": "D3.LIGHT.SETUP",
  "D3.LIGHT.GROUP.butterfly_beauty_paramount_lighting": "D3.LIGHT.SETUP",
  "D3.LIGHT.GROUP.split_hard_side_lighting": "D3.LIGHT.SETUP",
  "D3.LIGHT.GROUP.loop_soft_key_lighting": "D3.LIGHT.SETUP",
  "D3.LIGHT.GROUP.classic_three_point_studio_lighting": "D3.LIGHT.SETUP",

  // D3.COLOR.GROUP physical axes (additive schemes stay null)
  "D3.COLOR.GROUP.high_saturation_vibrant_pop_color": "D3.COLOR.SAT",
  "D3.COLOR.GROUP.muted_desaturated_morandi_grey_toned": "D3.COLOR.SAT",
  "D3.COLOR.GROUP.desaturated_cold_steel_grey_thriller": "D3.COLOR.SAT",
  "D3.COLOR.GROUP.high_contrast_monochrome_black_and": "D3.LOOK.MONO",
  "D3.COLOR.GROUP.high_key_bright_airy_luminance": "D3.COLOR.TONE",
  "D3.COLOR.GROUP.low_key_deep_dark_shadows": "D3.COLOR.TONE",
  "D3.COLOR.GROUP.blockbuster_teal_and_orange_color": "D3.COLOR.GRADE",
  "D3.COLOR.GROUP.wong_kar_wai_inspired_retro": "D3.COLOR.GRADE",
  "D3.COLOR.GROUP.kodak_vision3_500t_tungsten_film": "D3.COLOR.GRADE",
  "D3.COLOR.GROUP.kodak_portra_400_warm_natural": "D3.COLOR.GRADE",
  "D3.COLOR.GROUP.fuji_eterna_cinema_subtle_desaturated": "D3.COLOR.GRADE",
  "D3.COLOR.GROUP.cinestill_800t_film_grade_with": "D3.COLOR.GRADE",
  "D3.COLOR.GROUP.bleach_bypass_silver_retention_high": "D3.COLOR.GRADE",
  "D3.COLOR.GROUP.vintage_technicolor_three_strip_vibrant": "D3.COLOR.GRADE",
};

const GLOBAL_VOICE_ELEMENT_IDS = new Set<string>([
  "SND.VOICE.voiceover",
  "SND.VOICE.doc_narrator",
  "SND.VOICE.science",
  "SND.VOICE.tagline",
  "SND.VOICE.multi_char",
  "SND.VOICE.voice_ref",
  "SND.VOICE.GROUP.multi_speaker_scripted_dialogue_with",
  "SND.VOICE.GROUP.off_screen_commentary_narration_and",
  "SND.VOICE.GROUP.no_dialogue_no_narration_silent",
]);

/**
 * Returns true when an `SND.VOICE.*` asset describes global narration, multi-speaker
 * scripted dialogue, or voiceover rather than a single subject's voice/speech.
 */
export function isGlobalVoiceElement(elementId: string): boolean {
  return GLOBAL_VOICE_ELEMENT_IDS.has(elementId.trim());
}

/**
 * Returns true when an action describes multi-subject / ensemble interaction (`D1.ACT.INTERACT.*`)
 * that attaches at the global scene-ensemble level rather than onto one individual character.
 */
export function isEnsembleInteractionElement(elementId: string): boolean {
  return matchesSemanticPrefix(elementId.trim(), "D1.ACT.INTERACT");
}

const ROLE_TRAIT_PREFIXES = [
  "D1.ROLE.HUMAN.GENDER",
  "D1.ROLE.HUMAN.BODY",
  "D1.ROLE.HUMAN.ETHNIC",
  "D1.ROLE.HUMAN.FAMILY",
  "D1.ROLE.HUMAN.JOB_",
  "D1.ROLE.HUMAN.HIST_",
  "D1.ROLE.HUMAN.SUB_",
  "D1.ROLE.HUMAN.CROWD",
] as const;

const IMAGE_INAPPLICABLE_PREFIXES = [
  "SND",
  "D3.MOVE",
  "D3.SPEED",
  "D3.EDIT",
  "D1.ACT.MOTION_QUALITY",
] as const;

function matchesSemanticPrefix(id: string, prefix: string): boolean {
  if (prefix.endsWith("_")) {
    return id.startsWith(prefix);
  }
  return id === prefix || id.startsWith(`${prefix}.`);
}

const CORE_AGE_GROUP_IDS = new Set([
  "D1.ROLE.GROUP.newborn_and_infant",
  "D1.ROLE.GROUP.young_child",
  "D1.ROLE.GROUP.teenager_and_adolescent",
  "D1.ROLE.GROUP.middle_aged_adult",
  "D1.ROLE.GROUP.elderly_person_and_senior",
]);

const CORE_TRAIT_GROUP_SLOT_MAP: Readonly<Record<string, string>> = {
  "D1.ROLE.GROUP.androgynous_figure": "D1.ROLE.GENDER",
  "D1.ROLE.GROUP.slender_and_slim_build": "D1.ROLE.BODY",
  "D1.ROLE.GROUP.athletic_and_muscular_build": "D1.ROLE.BODY",
  "D1.ROLE.GROUP.curvy_and_stout_build": "D1.ROLE.BODY",
  "D1.ROLE.GROUP.east_asian_caucasian_black_hispanic": "D1.ROLE.ETHNIC",
};

const CORE_HUMAN_PROFESSION_TRAIT_IDS = new Set([
  "D1.ROLE.GROUP.business_professional_and_corporate_executive",
  "D1.ROLE.GROUP.doctor_and_nurse",
  "D1.ROLE.GROUP.film_crew_and_stunt_performer",
  "D1.ROLE.GROUP.ancient_chinese_emperor_and_royal",
  "D1.ROLE.GROUP.ancient_chinese_scholar_and_court",
  "D1.ROLE.GROUP.chinese_wuxia_swordsman_and_armored",
  "D1.ROLE.GROUP.peking_opera_sheng_dan_jing",
  "D1.ROLE.GROUP.medieval_european_knight_and_aristocrat",
  "D1.ROLE.GROUP.japanese_samurai_and_ninja",
  "D1.ROLE.GROUP.ancient_egyptian_pharaoh_greek_philosopher",
]);

const CORE_ROLE_STATE_ATTACHMENT_IDS = new Set([
  "D1.ROLE.GROUP.freckles_facial_scars_tattoos_prosthetic",
  "D1.ROLE.GROUP.exhausted_and_wounded",
  "D1.ROLE.GROUP.contemplative_and_solitary_wanderer",
  "D1.ROLE.GROUP.ecstatic_and_frenzied",
  "D1.ROLE.GROUP.visually_impaired_and_wheelchair_user",
]);

export function isHumanAgeElement(elementId: string): boolean {
  const id = elementId.trim();
  return matchesSemanticPrefix(id, "D1.ROLE.HUMAN.AGE") || CORE_AGE_GROUP_IDS.has(id);
}

export function isHumanRoleTraitElement(elementId: string): boolean {
  const id = elementId.trim();
  return (
    Boolean(CORE_TRAIT_GROUP_SLOT_MAP[id]) ||
    CORE_HUMAN_PROFESSION_TRAIT_IDS.has(id) ||
    CORE_ROLE_STATE_ATTACHMENT_IDS.has(id) ||
    ROLE_TRAIT_PREFIXES.some((prefix) => matchesSemanticPrefix(id, prefix))
  );
}

function isCoreRoleGroupArchetype(id: string): boolean {
  return CORE_AGE_GROUP_IDS.has(id);
}

/**
 * Returns the mutually-exclusive physical slot group for an element ID,
 * or `null` when multiple elements in the same category may stack freely.
 */
export function getExclusiveSlotGroup(elementId: string): string | null {
  const id = elementId.trim();
  if (!id) {
    return null;
  }
  const exact = EXACT_EXCLUSIVE_SLOT_MAP[id];
  if (exact) {
    return exact;
  }
  if (isCoreRoleGroupArchetype(id)) {
    return "D1.ROLE.AGE";
  }
  const coreTraitSlot = CORE_TRAIT_GROUP_SLOT_MAP[id];
  if (coreTraitSlot) {
    return coreTraitSlot;
  }
  for (const [prefix, group] of EXCLUSIVE_SLOT_RULES) {
    if (matchesSemanticPrefix(id, prefix)) {
      return group;
    }
  }
  return null;
}

/**
 * Classifies an element into the "anchor (choose/replace)" vs "attachment (insert into host)" ontology.
 */
export function getElementAssetRole(elementId: string): ElementRoleDescriptor {
  const id = elementId.trim();
  const exclusiveSlot = getExclusiveSlotGroup(id);

  if (CORE_ROLE_STATE_ATTACHMENT_IDS.has(id)) {
    return {
      role: "attachment",
      scope: "subject",
      exclusiveSlot: null,
      isRoleTrait: true,
      isSubjectEntity: false,
    };
  }

  if (matchesSemanticPrefix(id, "D1.ROLE")) {
    const isRoleTrait = isHumanRoleTraitElement(id);
    return {
      role: "anchor",
      scope: "subject",
      exclusiveSlot,
      isRoleTrait,
      isSubjectEntity: true,
    };
  }

  if (isEnsembleInteractionElement(id)) {
    return {
      role: "attachment",
      scope: "scene",
      exclusiveSlot,
      isRoleTrait: false,
      isSubjectEntity: false,
    };
  }

  if (
    matchesSemanticPrefix(id, "D1.LOOK") ||
    matchesSemanticPrefix(id, "D1.ACT") ||
    (matchesSemanticPrefix(id, "SND.VOICE") && !isGlobalVoiceElement(id))
  ) {
    return {
      role: "attachment",
      scope: "subject",
      exclusiveSlot,
      isRoleTrait: false,
      isSubjectEntity: false,
    };
  }

  if (matchesSemanticPrefix(id, "SND")) {
    return {
      role: exclusiveSlot ? "anchor" : "attachment",
      scope: "audio",
      exclusiveSlot,
      isRoleTrait: false,
      isSubjectEntity: false,
    };
  }

  if (
    matchesSemanticPrefix(id, "D2.SCENE") ||
    matchesSemanticPrefix(id, "D2.ERA") ||
    matchesSemanticPrefix(id, "D2.TIME") ||
    matchesSemanticPrefix(id, "D2.WEATHER")
  ) {
    return {
      role: "anchor",
      scope: "scene",
      exclusiveSlot,
      isRoleTrait: false,
      isSubjectEntity: false,
    };
  }

  if (matchesSemanticPrefix(id, "D2.FX")) {
    return {
      role: "attachment",
      scope: "scene",
      exclusiveSlot,
      isRoleTrait: false,
      isSubjectEntity: false,
    };
  }

  if (matchesSemanticPrefix(id, "D3.FX")) {
    return {
      role: "attachment",
      scope: "camera",
      exclusiveSlot,
      isRoleTrait: false,
      isSubjectEntity: false,
    };
  }

  if (
    matchesSemanticPrefix(id, "D3.MOVE.STATIC") ||
    id === "D3.CAM.GROUP.static_locked_off_camera_no"
  ) {
    return {
      role: "anchor",
      scope: "camera",
      exclusiveSlot,
      isRoleTrait: false,
      isSubjectEntity: false,
    };
  }

  if (
    (matchesSemanticPrefix(id, "D3.MOVE") &&
      !matchesSemanticPrefix(id, "D3.MOVE.PARAM") &&
      !matchesSemanticPrefix(id, "D3.MOVE.RIG")) ||
    matchesSemanticPrefix(id, "D3.EDIT") ||
    matchesSemanticPrefix(id, "D3.MAT") ||
    (matchesSemanticPrefix(id, "D3.LOOK") && !matchesSemanticPrefix(id, "D3.LOOK.MONO"))
  ) {
    return {
      role: "attachment",
      scope: "camera",
      exclusiveSlot,
      isRoleTrait: false,
      isSubjectEntity: false,
    };
  }

  return {
    role: "anchor",
    scope: "camera",
    exclusiveSlot,
    isRoleTrait: false,
    isSubjectEntity: false,
  };
}

/**
 * Returns `"single"` when an element occupies a mutually-exclusive slot group,
 * otherwise `"multi"`.
 */
export function getElementSelectionMode(elementId: string): ElementSelectionMode {
  return getExclusiveSlotGroup(elementId) ? "single" : "multi";
}

/**
 * Toggles `targetId` within `currentIds`, automatically replacing any existing
 * element in the same exclusive slot group when adding a single-select element.
 */
export function toggleElementSelection(
  currentIds: readonly string[],
  targetId: string,
): SelectionToggleResult {
  const slotGroup = getExclusiveSlotGroup(targetId);

  if (currentIds.includes(targetId)) {
    return {
      nextIds: currentIds.filter((id) => id !== targetId),
      ...(slotGroup ? { slotGroup } : {}),
    };
  }

  if (!slotGroup) {
    return {
      nextIds: [...currentIds, targetId],
    };
  }

  let replacedId: string | undefined;
  const nextIds: string[] = [];
  for (const id of currentIds) {
    if (getExclusiveSlotGroup(id) === slotGroup) {
      replacedId ??= id;
      continue;
    }
    nextIds.push(id);
  }
  nextIds.push(targetId);

  return {
    nextIds,
    ...(replacedId !== undefined ? { replacedId } : {}),
    slotGroup,
  };
}

/**
 * Merges `incomingIds` onto `baseIds` without toggling off shared IDs;
 * incoming single-select elements supersede existing items in the same slot group.
 */
export function mergeElementSelections(
  baseIds: readonly string[],
  incomingIds: readonly string[],
): string[] {
  const result: string[] = [];
  for (const id of [...baseIds, ...incomingIds]) {
    if (result.includes(id)) {
      continue;
    }
    const slotGroup = getExclusiveSlotGroup(id);
    if (slotGroup) {
      for (let i = result.length - 1; i >= 0; i -= 1) {
        if (getExclusiveSlotGroup(result[i]!) === slotGroup) {
          result.splice(i, 1);
        }
      }
    }
    result.push(id);
  }
  return result;
}

export const EMPTY_ASSET_SELECTION_STATE: AssetSelectionState = {
  subjects: [],
  activeSubjectId: null,
  globalElementIds: [],
};

function nextSubjectId(subjects: readonly SubjectGroupState[]): string {
  let maxNum = 0;
  for (const s of subjects) {
    const match = /^subject-(\d+)$/.exec(s.id);
    if (match) {
      maxNum = Math.max(maxNum, Number(match[1]));
    }
  }
  return `subject-${maxNum + 1}`;
}

function isSubjectGroupEmpty(group: SubjectGroupState): boolean {
  return (
    group.anchorId === null &&
    group.traitIds.length === 0 &&
    group.lookIds.length === 0 &&
    group.actionIds.length === 0 &&
    group.voiceIds.length === 0
  );
}

function appendOrReplaceInBucket(
  bucket: readonly string[],
  elementId: string,
): { readonly next: string[]; readonly replacedId?: string | undefined } {
  if (bucket.includes(elementId)) {
    return { next: [...bucket] };
  }
  const slotGroup = getExclusiveSlotGroup(elementId);
  if (!slotGroup) {
    return { next: [...bucket, elementId] };
  }
  let replacedId: string | undefined;
  const filtered: string[] = [];
  for (const existing of bucket) {
    if (getExclusiveSlotGroup(existing) === slotGroup) {
      replacedId ??= existing;
      continue;
    }
    filtered.push(existing);
  }
  filtered.push(elementId);
  return { next: filtered, replacedId };
}

function makeEmptySubjectGroup(id: string, anchorId: string | null = null): SubjectGroupState {
  return {
    id,
    anchorId,
    traitIds: [],
    lookIds: [],
    actionIds: [],
    voiceIds: [],
  };
}

function getTargetSubjectIndex(
  subjects: readonly SubjectGroupState[],
  activeSubjectId: string | null,
  explicitTargetId?: string,
): number {
  if (explicitTargetId) {
    const idx = subjects.findIndex((s) => s.id === explicitTargetId);
    if (idx >= 0) return idx;
  }
  if (activeSubjectId) {
    const idx = subjects.findIndex((s) => s.id === activeSubjectId);
    if (idx >= 0) return idx;
  }
  return subjects.length > 0 ? 0 : -1;
}

/**
 * Checks whether an element ID exists anywhere inside `state`.
 */
export function isElementSelectedInState(
  state: AssetSelectionState,
  elementId: string,
): boolean {
  if (state.globalElementIds.includes(elementId)) {
    return true;
  }
  return state.subjects.some(
    (s) =>
      s.anchorId === elementId ||
      s.traitIds.includes(elementId) ||
      s.lookIds.includes(elementId) ||
      s.actionIds.includes(elementId) ||
      s.voiceIds.includes(elementId),
  );
}

/**
 * Checks whether an element ID exists specifically in the currently active subject (or global list).
 */
export function isElementSelectedInActiveScope(
  state: AssetSelectionState,
  elementId: string,
): boolean {
  const desc = getElementAssetRole(elementId);
  if (desc.scope !== "subject") {
    return state.globalElementIds.includes(elementId);
  }
  const targetIdx = getTargetSubjectIndex(state.subjects, state.activeSubjectId);
  if (targetIdx < 0) {
    return false;
  }
  const group = state.subjects[targetIdx]!;
  return (
    group.anchorId === elementId ||
    group.traitIds.includes(elementId) ||
    group.lookIds.includes(elementId) ||
    group.actionIds.includes(elementId) ||
    group.voiceIds.includes(elementId)
  );
}

/**
 * Flattens an `AssetSelectionState` into a deduplicated flat list of element IDs.
 */
export function flattenSelectionStateToIds(state: AssetSelectionState): string[] {
  const result: string[] = [];
  const pushUnique = (id: string | null | undefined): void => {
    if (id && !result.includes(id)) {
      result.push(id);
    }
  };
  for (const subject of state.subjects) {
    pushUnique(subject.anchorId);
    for (const id of subject.traitIds) pushUnique(id);
    for (const id of subject.lookIds) pushUnique(id);
    for (const id of subject.actionIds) pushUnique(id);
    for (const id of subject.voiceIds) pushUnique(id);
  }
  for (const id of state.globalElementIds) {
    pushUnique(id);
  }
  return result;
}

/**
 * Hydrates a structured `AssetSelectionState` from a flat legacy `elementIds` array.
 */
export function hydrateSelectionStateFromIds(elementIds: readonly string[]): AssetSelectionState {
  let state: AssetSelectionState = EMPTY_ASSET_SELECTION_STATE;
  for (const rawId of elementIds) {
    const id = rawId.trim();
    if (!id) continue;
    const desc = getElementAssetRole(id);
    if (desc.scope !== "subject") {
      state = applyAssetAction(state, id, desc.role === "anchor" ? "select" : "insert").nextState;
      continue;
    }
    if (desc.isSubjectEntity) {
      if (state.subjects.length === 0) {
        state = applyAssetAction(state, id, "select").nextState;
      } else if (desc.isRoleTrait) {
        const active = state.subjects[0]!;
        const anchorSlot = active.anchorId ? getExclusiveSlotGroup(active.anchorId) : null;
        const mySlot = getExclusiveSlotGroup(id);
        if (mySlot && anchorSlot === mySlot) {
          state = applyAssetAction(state, id, "new_subject").nextState;
        } else {
          state = applyAssetAction(state, id, "insert").nextState;
        }
      } else {
        const active = state.subjects[0]!;
        if (active.anchorId === null) {
          state = applyAssetAction(state, id, "select").nextState;
        } else {
          state = applyAssetAction(state, id, "new_subject").nextState;
        }
      }
    } else {
      state = applyAssetAction(state, id, "insert").nextState;
    }
  }
  return state;
}

const DYNAMIC_CAM_GROUP_MOVE_IDS = new Set<string>([
  "D3.CAM.GROUP.slow_or_crash_zoom_in",
  "D3.CAM.GROUP.slow_or_crash_zoom_out",
  "D3.CAM.GROUP.tracking_shot_steadicam_follow_shot",
  "D3.CAM.GROUP.fpv_racing_drone_fly_through",
  "D3.CAM.GROUP.compound_descend_back_forward_tilt",
]);

function isStaticCameraMove(id: string): boolean {
  return (
    matchesSemanticPrefix(id, "D3.MOVE.STATIC") ||
    id === "D3.CAM.GROUP.static_locked_off_camera_no"
  );
}

function isDynamicCameraMove(id: string): boolean {
  if (DYNAMIC_CAM_GROUP_MOVE_IDS.has(id)) {
    return true;
  }
  return (
    matchesSemanticPrefix(id, "D3.MOVE") &&
    !matchesSemanticPrefix(id, "D3.MOVE.STATIC") &&
    !matchesSemanticPrefix(id, "D3.MOVE.PARAM") &&
    !matchesSemanticPrefix(id, "D3.MOVE.RIG")
  );
}

function isPositiveBgmElement(id: string): boolean {
  return (
    matchesSemanticPrefix(id, "SND.MUSIC") ||
    matchesSemanticPrefix(id, "SND.BGM") ||
    matchesSemanticPrefix(id, "SND.MOOD")
  );
}

function isAnyPositiveGlobalAudio(id: string): boolean {
  return (
    isPositiveBgmElement(id) ||
    matchesSemanticPrefix(id, "SND.AMB") ||
    matchesSemanticPrefix(id, "SND.SFX") ||
    matchesSemanticPrefix(id, "SND.ASMR") ||
    (matchesSemanticPrefix(id, "SND.VOICE") &&
      id !== "SND.VOICE.GROUP.no_dialogue_no_narration_silent")
  );
}

function evictConflictingGlobalElements(
  currentIds: readonly string[],
  incomingId: string,
): { readonly filtered: string[]; readonly evictedId?: string | undefined } {
  const incomingIsStatic = isStaticCameraMove(incomingId);
  const incomingIsDynamic = isDynamicCameraMove(incomingId);
  const incomingIsSilent = incomingId === "SND.MIX.silent";
  const incomingIsNoBgm = incomingId === "SND.MIX.no_bgm";
  const incomingIsPositiveBgm = isPositiveBgmElement(incomingId);
  const incomingIsPositiveAudio = isAnyPositiveGlobalAudio(incomingId);
  const incomingIsNoDialogue =
    incomingId === "SND.MIX.no_dialogue" ||
    incomingId === "SND.VOICE.GROUP.no_dialogue_no_narration_silent";
  const incomingIsPositiveVoice =
    matchesSemanticPrefix(incomingId, "SND.VOICE") &&
    incomingId !== "SND.VOICE.GROUP.no_dialogue_no_narration_silent";

  let evictedId: string | undefined;
  const filtered: string[] = [];

  for (const existing of currentIds) {
    const conflict =
      (incomingIsStatic && isDynamicCameraMove(existing)) ||
      (incomingIsDynamic && isStaticCameraMove(existing)) ||
      (incomingIsSilent && isAnyPositiveGlobalAudio(existing)) ||
      (incomingIsNoBgm && isPositiveBgmElement(existing)) ||
      (incomingIsPositiveBgm && (existing === "SND.MIX.silent" || existing === "SND.MIX.no_bgm")) ||
      (incomingIsPositiveAudio && existing === "SND.MIX.silent") ||
      (incomingIsNoDialogue &&
        matchesSemanticPrefix(existing, "SND.VOICE") &&
        existing !== incomingId) ||
      (incomingIsPositiveVoice &&
        (existing === "SND.MIX.no_dialogue" ||
          existing === "SND.VOICE.GROUP.no_dialogue_no_narration_silent"));

    if (conflict) {
      evictedId ??= existing;
      continue;
    }
    filtered.push(existing);
  }

  return { filtered, evictedId };
}

/**
 * Pure state machine applying explicit `"select" | "insert" | "new_subject" | "remove"`
 * semantics on `AssetSelectionState`.
 */
export function applyAssetAction(
  state: AssetSelectionState,
  elementId: string,
  action: AssetActionKind,
  targetSubjectId?: string,
): ApplyAssetActionResult {
  const id = elementId.trim();
  if (!id) {
    return { nextState: state };
  }

  const desc = getElementAssetRole(id);

  if (action === "remove") {
    if (desc.scope !== "subject") {
      return {
        nextState: {
          ...state,
          globalElementIds: state.globalElementIds.filter((item) => item !== id),
        },
      };
    }

    const updatedSubjects: SubjectGroupState[] = [];
    for (const s of state.subjects) {
      if (targetSubjectId && s.id !== targetSubjectId) {
        updatedSubjects.push(s);
        continue;
      }
      const nextGroup: SubjectGroupState = {
        ...s,
        anchorId: s.anchorId === id ? null : s.anchorId,
        traitIds: s.traitIds.filter((item) => item !== id),
        lookIds: s.lookIds.filter((item) => item !== id),
        actionIds: s.actionIds.filter((item) => item !== id),
        voiceIds: s.voiceIds.filter((item) => item !== id),
      };
      if (!isSubjectGroupEmpty(nextGroup)) {
        updatedSubjects.push(nextGroup);
      }
    }
    const stillHasActive = updatedSubjects.some((s) => s.id === state.activeSubjectId);
    return {
      nextState: {
        ...state,
        subjects: updatedSubjects,
        activeSubjectId: stillHasActive ? state.activeSubjectId : (updatedSubjects[0]?.id ?? null),
      },
    };
  }

  // Non-subject scopes (scene / camera / audio) live in globalElementIds
  if (desc.scope !== "subject") {
    if (state.globalElementIds.includes(id)) {
      return { nextState: state };
    }
    const { filtered, evictedId } = evictConflictingGlobalElements(state.globalElementIds, id);
    const { next, replacedId } = appendOrReplaceInBucket(filtered, id);
    const effectiveReplacedId = replacedId ?? evictedId;
    return {
      nextState: {
        ...state,
        globalElementIds: next,
      },
      ...(effectiveReplacedId !== undefined
        ? { notice: "replaced_slot" as const, replacedId: effectiveReplacedId }
        : {}),
    };
  }

  // Subject scope: new_subject creates a new SubjectGroupState and activates it
  if (action === "new_subject") {
    const newId = nextSubjectId(state.subjects);
    const created: SubjectGroupState = makeEmptySubjectGroup(newId, id);
    return {
      nextState: {
        ...state,
        subjects: [...state.subjects, created],
        activeSubjectId: newId,
      },
      notice: "created_subject",
    };
  }

  const subjects = [...state.subjects];
  let targetIdx = getTargetSubjectIndex(subjects, state.activeSubjectId, targetSubjectId);
  let createdPlaceholder = false;

  // Selecting a D1.ROLE subject anchor creates a new independent subject whenever
  // the active subject already has an anchor; if active subject is an anchorless
  // placeholder (anchorId === null), fill it while preserving existing attachments.
  if (action === "select" && desc.isSubjectEntity) {
    if (targetIdx >= 0 && subjects[targetIdx]!.anchorId === null) {
      const currentGroup = subjects[targetIdx]!;
      const newSlot = getExclusiveSlotGroup(id);
      const filteredTraits = currentGroup.traitIds.filter((tid) => {
        if (tid === id) return false;
        const tSlot = getExclusiveSlotGroup(tid);
        return !(newSlot && tSlot === newSlot);
      });
      const updatedGroup: SubjectGroupState = {
        ...currentGroup,
        anchorId: id,
        traitIds: filteredTraits,
      };
      subjects[targetIdx] = updatedGroup;
      return {
        nextState: {
          ...state,
          subjects,
          activeSubjectId: updatedGroup.id,
        },
      };
    }

    const newId = nextSubjectId(subjects);
    const created: SubjectGroupState = makeEmptySubjectGroup(newId, id);
    const hadSubjects = subjects.length > 0;
    return {
      nextState: {
        ...state,
        subjects: [...subjects, created],
        activeSubjectId: newId,
      },
      ...(hadSubjects ? { notice: "created_subject" as const } : {}),
    };
  }

  if (targetIdx < 0) {
    const newId = nextSubjectId(subjects);
    subjects.push(makeEmptySubjectGroup(newId, null));
    targetIdx = subjects.length - 1;
    createdPlaceholder = desc.role === "attachment";
  }

  const currentGroup = subjects[targetIdx]!;

  // Inserting onto current subject (role trait or look/action/voice attachment)
  if (desc.isSubjectEntity) {
    // Same slot as anchor -> treat as anchor replacement if anchor exists, else insert into traits
    const anchorSlot = currentGroup.anchorId ? getExclusiveSlotGroup(currentGroup.anchorId) : null;
    const mySlot = getExclusiveSlotGroup(id);
    if (currentGroup.anchorId === id) {
      return { nextState: state };
    }
    if (anchorSlot && mySlot === anchorSlot) {
      const replacedId = currentGroup.anchorId ?? undefined;
      subjects[targetIdx] = { ...currentGroup, anchorId: id };
      return {
        nextState: {
          ...state,
          subjects,
          activeSubjectId: currentGroup.id,
        },
        ...(replacedId !== undefined ? { notice: "replaced_slot" as const, replacedId } : {}),
      };
    }

    if (currentGroup.anchorId === null && !desc.isRoleTrait) {
      subjects[targetIdx] = { ...currentGroup, anchorId: id };
      return {
        nextState: {
          ...state,
          subjects,
          activeSubjectId: currentGroup.id,
        },
      };
    }

    const crossSpecies =
      currentGroup.anchorId !== null &&
      matchesSemanticPrefix(currentGroup.anchorId, "D1.ROLE.OBJECT") &&
      (matchesSemanticPrefix(id, "D1.ROLE.HUMAN.GENDER") ||
        matchesSemanticPrefix(id, "D1.ROLE.HUMAN.AGE"));

    const { next: nextTraits, replacedId } = appendOrReplaceInBucket(currentGroup.traitIds, id);
    subjects[targetIdx] = { ...currentGroup, traitIds: nextTraits };
    return {
      nextState: {
        ...state,
        subjects,
        activeSubjectId: currentGroup.id,
      },
      ...(crossSpecies
        ? { notice: "cross_species_hint" as const }
        : replacedId !== undefined
          ? { notice: "replaced_slot" as const, replacedId }
          : {}),
    };
  }

  // Attachment buckets on current subject
  let updatedGroup = currentGroup;
  let replacedId: string | undefined;

  if (matchesSemanticPrefix(id, "D1.ROLE") || desc.isRoleTrait) {
    const res = appendOrReplaceInBucket(currentGroup.traitIds, id);
    updatedGroup = { ...currentGroup, traitIds: res.next };
    replacedId = res.replacedId;
  } else if (matchesSemanticPrefix(id, "D1.LOOK")) {
    const res = appendOrReplaceInBucket(currentGroup.lookIds, id);
    updatedGroup = { ...currentGroup, lookIds: res.next };
    replacedId = res.replacedId;
  } else if (matchesSemanticPrefix(id, "D1.ACT")) {
    const res = appendOrReplaceInBucket(currentGroup.actionIds, id);
    updatedGroup = { ...currentGroup, actionIds: res.next };
    replacedId = res.replacedId;
  } else {
    const res = appendOrReplaceInBucket(currentGroup.voiceIds, id);
    updatedGroup = { ...currentGroup, voiceIds: res.next };
    replacedId = res.replacedId;
  }

  subjects[targetIdx] = updatedGroup;
  return {
    nextState: {
      ...state,
      subjects,
      activeSubjectId: updatedGroup.id,
    },
    ...(createdPlaceholder
      ? { notice: "missing_subject_placeholder" as const }
      : replacedId !== undefined
        ? { notice: "replaced_slot" as const, replacedId }
        : {}),
  };
}

/**
 * Checks whether an element is applicable to the target generation modality.
 * Non-blocking for UI hints: returns `false` for temporal/audio elements on `"image"` models.
 */
export function isElementApplicableToModality(
  element: string | Pick<Element, "id" | "dimension">,
  modality: "video" | "image" | "multimodal",
): boolean {
  if (modality !== "image") {
    return true;
  }
  const id = typeof element === "string" ? element : element.id;
  const dimension = typeof element === "string" ? undefined : element.dimension;
  if (dimension === "SND") {
    return false;
  }
  return !IMAGE_INAPPLICABLE_PREFIXES.some((prefix) => matchesSemanticPrefix(id, prefix));
}
