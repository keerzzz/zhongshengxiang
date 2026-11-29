import type { Project } from "@zsx/spec";
/** TODO: Implement mobile browse/copy/preview shell per apps/mobile/AGENTS.md. */
export interface MobileCapabilityScope { readonly canBrowseLexicon: true; readonly canEditNodeGraph: false; }
export type MobileProjectSummary = Project;
