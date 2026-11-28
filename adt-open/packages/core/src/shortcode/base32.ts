import type { CardType } from "@adt/schema";

const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const TYPE_PREFIX: Record<CardType | "recipe" | "pack", string> = {
  character: "C",
  outfit: "O",
  pose: "P",
  motion: "M",
  scene: "S",
  prop: "R",
  expression: "E",
  voice: "V",
  style: "Y",
  shot: "H",
  camera: "K",
  transition: "T",
  body: "B",
  stage: "G",
  recipe: "X",
  pack: "Z",
};

export function generateShortCode(type: CardType | "recipe" | "pack", seedString: string): string {
  const prefix = TYPE_PREFIX[type];
  let hash = 2166136261;
  for (let i = 0; i < seedString.length; i++) {
    hash ^= seedString.charCodeAt(i);
    hash = Math.imul(hash, 16777619) >>> 0;
  }
  let code = "";
  let val = hash;
  for (let i = 0; i < 6; i++) {
    code += CROCKFORD_ALPHABET[val & 31];
    val = (val >>> 5) ^ ((hash >> (i * 3)) & 31);
  }
  return prefix + code;
}

export function isValidShortCode(code: string): boolean {
  return /^[CBOPMSREVHYKTGXZ][0-9A-HJKMNP-TV-Z]{6}$/.test(code);
}
