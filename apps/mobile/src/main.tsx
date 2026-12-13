import { createLexiconRegistry, type LexiconBundleInput } from "@zsx/lexicon";
import sampleLexicon from "@zsx/lexicon/fixtures/sample-lexicon.json" with { type: "json" };
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MobileShellApp } from "./MobileShellApp.js";
import "./styles.css";

const registry = createLexiconRegistry(sampleLexicon as unknown as LexiconBundleInput);

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <MobileShellApp registry={registry} />
    </StrictMode>,
  );
}
