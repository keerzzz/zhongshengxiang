import type { AdtLicense, CommercialLevel, Tier } from "@adt/schema";

const COMMERCIAL_RANK: Record<CommercialLevel, number> = {
  non_commercial: 0,
  image_only: 1,
  allowed_with_conditions: 2,
  allowed: 3,
};

const TIER_RANK: Record<Tier, number> = {
  free: 0,
  pro: 1,
  pack: 2,
};

export interface ResolvedLicense {
  commercial: CommercialLevel;
  redistribute: boolean;
  modification: "allowed" | "prohibited";
  credit: "required" | "optional";
  credit_texts: string[];
  conditions: string[];
}

export function resolveLicense(licenses: AdtLicense[]): ResolvedLicense {
  if (licenses.length === 0) {
    return {
      commercial: "allowed",
      redistribute: true,
      modification: "allowed",
      credit: "optional",
      credit_texts: [],
      conditions: [],
    };
  }

  let minComm: CommercialLevel = "allowed";
  let redistribute = true;
  let modification: "allowed" | "prohibited" = "allowed";
  let credit: "required" | "optional" = "optional";
  const creditSet = new Set<string>();
  const condSet = new Set<string>();

  for (const lic of licenses) {
    if (COMMERCIAL_RANK[lic.commercial] < COMMERCIAL_RANK[minComm]) {
      minComm = lic.commercial;
    }
    if (!lic.redistribute) redistribute = false;
    if (lic.modification === "prohibited") modification = "prohibited";
    if (lic.credit === "required") {
      credit = "required";
      if (lic.credit_text) creditSet.add(lic.credit_text);
    }
    for (const c of lic.conditions) condSet.add(c);
  }

  return {
    commercial: minComm,
    redistribute,
    modification,
    credit,
    credit_texts: Array.from(creditSet),
    conditions: Array.from(condSet),
  };
}

export function resolveHighestTier(tiers: Tier[]): Tier {
  let highest: Tier = "free";
  for (const t of tiers) {
    if (TIER_RANK[t] > TIER_RANK[highest]) highest = t;
  }
  return highest;
}
