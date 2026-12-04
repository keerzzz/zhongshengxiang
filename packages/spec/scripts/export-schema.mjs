import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pkgRoot = resolve(__dirname, "..");
const distEntry = resolve(pkgRoot, "dist/index.js");
const schemaDir = resolve(pkgRoot, "schema");

if (!existsSync(distEntry)) {
  throw new Error(
    `Missing built entry "${distEntry}". Run "pnpm --filter @zsx/spec build" before exporting JSON Schemas.`,
  );
}

const specMod = await import(distEntry);

const SCHEMA_EXPORTS = [
  { filename: "element.schema.json", title: "ZsxElement", schema: specMod.ElementSchema },
  { filename: "spec-item.schema.json", title: "ZsxSpecItem", schema: specMod.SpecItemSchema },
  {
    filename: "spec-metadata.schema.json",
    title: "ZsxSpecMetadata",
    schema: specMod.SpecMetadataSchema,
  },
  { filename: "recipe.schema.json", title: "ZsxRecipe", schema: specMod.RecipeSchema },
  {
    filename: "character-pack.schema.json",
    title: "ZsxCharacterPack",
    schema: specMod.CharacterPackSchema,
  },
  { filename: "shot.schema.json", title: "ZsxShot", schema: specMod.ShotSchema },
  { filename: "project.schema.json", title: "ZsxProject", schema: specMod.ProjectSchema },
  {
    filename: "canonical-prompt.schema.json",
    title: "ZsxCanonicalPrompt",
    schema: specMod.CanonicalPromptSchema,
  },
  {
    filename: "model-profile.schema.json",
    title: "ZsxModelProfile",
    schema: specMod.ModelProfileSchema,
  },
];

mkdirSync(schemaDir, { recursive: true });

for (const entry of SCHEMA_EXPORTS) {
  const generated = z.toJSONSchema(entry.schema, {
    override({ zodSchema, jsonSchema }) {
      if (zodSchema === specMod.ConflictRulesSchema) {
        jsonSchema.propertyNames = {
          pattern: specMod.CONFLICT_RULE_KEY_REGEX.source,
        };
      }
    },
  });
  const document = {
    $schema: generated.$schema ?? "https://json-schema.org/draft/2020-12/schema",
    $id: `https://zhongshengxiang.dev/schemas/${entry.filename}`,
    title: entry.title,
    ...generated,
  };
  const outPath = resolve(schemaDir, entry.filename);
  writeFileSync(outPath, `${JSON.stringify(document, null, 2)}\n`, "utf8");
}

console.log(`Exported ${SCHEMA_EXPORTS.length} JSON Schema files to ${schemaDir}`);
