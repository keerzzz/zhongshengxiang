import type { ModelAdapter, TargetModelId } from "../types.js";
import { fluxAdapter } from "./flux.js";
import { gptImageAdapter } from "./gpt-image.js";
import { hailuoAdapter } from "./hailuo.js";
import { klingAdapter } from "./kling.js";
import { lumaAdapter } from "./luma.js";
import { midjourneyAdapter } from "./midjourney.js";
import { nanoBananaAdapter } from "./nano-banana.js";
import { pikaAdapter } from "./pika.js";
import { pixverseAdapter } from "./pixverse.js";
import { qwenImageAdapter } from "./qwen-image.js";
import { runwayAdapter } from "./runway.js";
import { seedanceAdapter } from "./seedance.js";
import { seedreamAdapter } from "./seedream.js";
import { veoAdapter } from "./veo.js";
import { viduAdapter } from "./vidu.js";
import { wanAdapter } from "./wan.js";

export const MODEL_ADAPTERS: Record<TargetModelId, ModelAdapter> = {
  kling: klingAdapter,
  seedance: seedanceAdapter,
  hailuo: hailuoAdapter,
  vidu: viduAdapter,
  wan: wanAdapter,
  pixverse: pixverseAdapter,
  veo: veoAdapter,
  runway: runwayAdapter,
  luma: lumaAdapter,
  pika: pikaAdapter,
  midjourney: midjourneyAdapter,
  seedream: seedreamAdapter,
  nano_banana: nanoBananaAdapter,
  gpt_image: gptImageAdapter,
  flux: fluxAdapter,
  qwen_image: qwenImageAdapter,
};

export function getModelAdapter(model: TargetModelId): ModelAdapter {
  return MODEL_ADAPTERS[model];
}

export function listModelAdapters(): ModelAdapter[] {
  return Object.values(MODEL_ADAPTERS);
}
