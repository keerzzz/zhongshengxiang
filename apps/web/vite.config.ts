import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_GENERATED_DIR = path.resolve(__dirname, "..", "..", "data", "generated");

function localLexiconDevPlugin(): Plugin {
  return {
    name: "zsx-local-lexicon-dev-middleware",
    configureServer(server) {
      server.middlewares.use("/__zsx_local_lexicon.json", (_req, res) => {
        const files = ["elements.json", "specs.json", "recipes.json", "models.json"] as const;
        const paths = files.map((file) => path.join(LOCAL_GENERATED_DIR, file));
        if (!paths.every((p) => existsSync(p))) {
          res.statusCode = 404;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: "Local generated lexicon not available" }));
          return;
        }

        try {
          const [elementsRaw, specsRaw, recipesRaw, modelsRaw] = paths.map((p) =>
            readFileSync(p, "utf8"),
          );
          const payload = JSON.stringify({
            elements: JSON.parse(elementsRaw ?? "[]"),
            specs: JSON.parse(specsRaw ?? "[]"),
            recipes: JSON.parse(recipesRaw ?? "[]"),
            models: JSON.parse(modelsRaw ?? "[]"),
          });
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(payload);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : "Failed to read local lexicon",
            }),
          );
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localLexiconDevPlugin()],
  build: {
    outDir: "dist/app",
    emptyOutDir: true,
  },
});
