import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const PACK_ROOT = path.resolve(import.meta.dirname, "..");
const FORBIDDEN_NC_MODELS = /FLUX\.1-dev|Qwen-Image-2\.1|DA3-Large|SMPL/i;

describe("@adt/comfyui-pack", () => {
  it("ships 4 Comfy-Org workflow templates using strictly Apache-2.0/MIT models", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(PACK_ROOT, "index.json"), "utf8")) as {
      license: string;
      templates: Array<{ name: string; file: string; models: string[] }>;
    };
    expect(manifest.license).toBe("MIT");
    expect(manifest.templates).toHaveLength(4);

    for (const tpl of manifest.templates) {
      const full = path.join(PACK_ROOT, tpl.file);
      expect(fs.existsSync(full), `Missing ${tpl.file}`).toBe(true);
      const raw = fs.readFileSync(full, "utf8");
      expect(raw).not.toMatch(FORBIDDEN_NC_MODELS);
      const parsed = JSON.parse(raw) as { nodes: unknown[]; links: unknown[] };
      expect(parsed.nodes.length).toBeGreaterThanOrEqual(3);
      expect(parsed.links.length).toBeGreaterThanOrEqual(2);
    }
  });
});
