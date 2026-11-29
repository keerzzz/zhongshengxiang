import { z } from "zod";
import { AspectRatioSchema, SemanticIdSchema, SupportLevelSchema } from "./primitives.js";

export const InputModeSchema = z.enum([
  "t2v",
  "i2v",
  "flf2v",
  "r2v",
  "v2v",
  "edit",
  "t2i",
  "i2i",
]);
export type InputMode = z.infer<typeof InputModeSchema>;

export const ModelCompatibilitySchema = z.object({
  primary_routed_model: z.string().trim().min(1),
  compatible_models: z.array(z.string().trim().min(1)),
  retired_fallback_map: z.record(z.string().min(1), z.string().trim().min(1)).optional(),
  support_tier: SupportLevelSchema.optional(),
  api_feature_bindings: z.record(z.string().min(1), z.unknown()).optional(),
});
export type ModelCompatibility = z.infer<typeof ModelCompatibilitySchema>;

export const DurationAndFpsSchema = z.object({
  duration_sec: z.number().positive(),
  fps: z.number().int().positive().optional(),
  frame_count: z.number().int().positive().optional(),
  speed_mode: z.enum(["std", "pro", "fast", "turbo"]).optional(),
});
export type DurationAndFps = z.infer<typeof DurationAndFpsSchema>;

export const ResolutionAndQualitySchema = z.object({
  resolution: z.enum(["480p", "540p", "720p", "1080p", "2k", "4k"]).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
  dynamic_range: z.enum(["sdr", "hdr"]).optional(),
  bitrate_kbps: z.number().int().positive().optional(),
  quality_tier: z.enum(["draft", "standard", "high", "ultra"]).optional(),
});
export type ResolutionAndQuality = z.infer<typeof ResolutionAndQualitySchema>;

export const AiReusabilitySchema = z.object({
  loop_mode: z.enum(["none", "seamless", "ping_pong"]).optional(),
  keying_friendliness: z
    .enum(["none", "low", "medium", "high", "green_screen", "alpha"])
    .optional(),
  motion_amplitude_level: z
    .union([z.literal(1), z.literal(2), z.literal(3), z.enum(["auto", "small", "medium", "large"])])
    .optional(),
  consistency_asset_type: z
    .enum(["character", "scene", "prop", "style", "shot", "none"])
    .optional(),
  character_pack_id: z.string().trim().min(1).optional(),
});
export type AiReusability = z.infer<typeof AiReusabilitySchema>;

export const AudioTrackSpecSchema = z.object({
  enabled: z.boolean(),
  mode: z
    .enum(["mute", "native_sync", "voice_driven", "bgm_only", "sfx_only", "full"])
    .optional(),
  channels: z.enum(["mono", "stereo"]).optional(),
  sample_rate_hz: z.number().int().positive().optional(),
  voice_profile_id: z.string().trim().min(1).optional(),
  preset_voice_id: z.string().trim().min(1).optional(),
  has_subtitles: z.boolean().optional(),
  has_bgm: z.boolean().optional(),
});
export type AudioTrackSpec = z.infer<typeof AudioTrackSpecSchema>;

export const WatermarkProvenanceSchema = z.union([
  z.string().trim().min(1),
  z.object({
    watermark_enabled: z.boolean().optional(),
    provenance_tag: z.string().trim().min(1).optional(),
    c2pa_signed: z.boolean().optional(),
  }),
]);
export type WatermarkProvenance = z.infer<typeof WatermarkProvenanceSchema>;

export const RightsAndComplianceSchema = z.object({
  commercial_license_tier: z.enum(["commercial", "non_commercial", "editorial", "internal_only"]),
  watermark_provenance: WatermarkProvenanceSchema.optional(),
  compliance_audit_tags: z.array(z.string().trim().min(1)).optional(),
  audit_record_hash: z.string().trim().min(1).optional(),
});
export type RightsAndCompliance = z.infer<typeof RightsAndComplianceSchema>;

/**
 * Shared D4 Master Metadata field shape (STANDARD.md §3.1).
 * Strictly isolated from prompt text injection.
 */
export const SpecMetadataFields = {
  input_mode: InputModeSchema.optional(),
  model_compatibility: ModelCompatibilitySchema.optional(),
  aspect_ratio: AspectRatioSchema.optional(),
  duration_and_fps: DurationAndFpsSchema.optional(),
  resolution_and_quality: ResolutionAndQualitySchema.optional(),
  ai_reusability: AiReusabilitySchema.optional(),
  audio_track_spec: AudioTrackSpecSchema.optional(),
  rights_and_compliance: RightsAndComplianceSchema.optional(),
  seed: z.number().int().nonnegative().optional(),
} as const;

export const SpecMetadataSchema = z
  .object({
    id: SemanticIdSchema.optional(),
    layer: z.literal("spec").optional(),
    prompt_injection_allowed: z.literal(false).optional(),
    ...SpecMetadataFields,
  })
  .superRefine((val, ctx) => {
    if (val.id !== undefined && !val.id.startsWith("SPC.")) {
      ctx.addIssue({
        code: "custom",
        path: ["id"],
        message: `Spec metadata id "${val.id}" must start with "SPC."`,
      });
    }
  });
export type SpecMetadata = z.infer<typeof SpecMetadataSchema>;
