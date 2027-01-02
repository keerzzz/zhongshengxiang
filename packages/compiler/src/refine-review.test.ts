import { readFileSync } from "node:fs";
import { createLexiconRegistry } from "@zsx/lexicon";
import { ElementSchema, ModelProfileSchema, RecipeSchema, SpecItemSchema, type Element } from "@zsx/spec";
import { describe, expect, it } from "vitest";
import {
  createCompiler,
  listModelAdapters,
  reviewRefinedPrompt,
  type CompileInput,
  type CompileResult,
} from "./index.js";

const rawFixture: unknown = JSON.parse(
  readFileSync(new URL("../../lexicon/fixtures/sample-lexicon.json", import.meta.url), "utf8"),
);
if (typeof rawFixture !== "object" || rawFixture === null
  || !("elements" in rawFixture) || !("specs" in rawFixture)
  || !("recipes" in rawFixture) || !("models" in rawFixture)) {
  throw new Error("Invalid sample lexicon bundle");
}
const fixture = {
  elements: ElementSchema.array().parse(rawFixture.elements),
  specs: SpecItemSchema.array().parse(rawFixture.specs),
  recipes: RecipeSchema.array().parse(rawFixture.recipes),
  models: ModelProfileSchema.array().parse(rawFixture.models),
};

// The public fixture supplies model profiles. These authored elements follow the
// existing compiler test fixtures and the starter's red-scarf cat identity.
function makeElement(
  element: Pick<Element, "id" | "field" | "name" | "prompt">,
): Element {
  return {
    layer: "element",
    dimension: "D1",
    prompt_injection_allowed: true,
    lifecycle: "active",
    version: "0.1.0",
    path: ["测试", element.field],
    ...element,
  };
}

const doctorId = "D1.ROLE.HUMAN.JOB_MED.doctor";
const nurseId = "D1.ROLE.HUMAN.JOB_MED.nurse";
const chartId = "D1.ACT.INTERACT.hand_over_chart";
const handId = "D1.ACT.BODY.raise_left_hand";
const catId = "D1.ROLE.ANIMAL.cat_orange";
const elements = [
  makeElement({
    id: doctorId,
    field: "1.1_role",
    name: { zh: "医生", en: "doctor" },
    prompt: { zh: "一位穿白大褂的医生", en: "a doctor in a white lab coat" },
  }),
  makeElement({
    id: nurseId,
    field: "1.1_role",
    name: { zh: "护士", en: "nurse" },
    prompt: { zh: "一位穿蓝色工作服的护士", en: "a nurse in blue scrubs" },
  }),
  makeElement({
    id: chartId,
    field: "1.3_action",
    name: { zh: "递出病历", en: "hands over a medical chart" },
    prompt: { zh: "递出病历", en: "hands over a medical chart" },
  }),
  makeElement({
    id: handId,
    field: "1.3_action",
    name: { zh: "举起左手", en: "raises her left hand" },
    prompt: { zh: "举起左手", en: "raises her left hand" },
  }),
  makeElement({
    id: catId,
    field: "1.1_role",
    name: { zh: "橘猫（红围巾）", en: "Orange tabby cat (red scarf)" },
    prompt: {
      zh: "一只戴着红色针织围巾的橘猫",
      en: "exactly one orange tabby cat wearing a red knitted scarf",
    },
  }),
];
const registry = createLexiconRegistry({
  ...fixture,
  elements: [
    ...fixture.elements.filter(element => !elements.some(extra => extra.id === element.id)),
    ...elements,
  ],
});
const compiler = createCompiler(registry);

function medicalInput(language: "zh" | "en" = "zh"): CompileInput {
  return {
    elementIds: [doctorId, chartId, nurseId, handId],
    subjectGroups: [
      { id: "doctor", anchorId: doctorId, actionIds: [chartId] },
      { id: "nurse", anchorId: nurseId, actionIds: [handId] },
    ],
    targetModel: "kling",
    specs: { input_mode: "t2v" },
    language,
  };
}

function expectReady(result: CompileResult) {
  expect(result.blocked).toEqual([]);
  expect(result.productionIssues ?? []).toEqual([]);
  expect(result.prompt.trim()).not.toBe("");
}

function expectIssue(result: CompileResult, code: string) {
  expect(result.productionIssues?.map(issue => issue.code)).toContain(code);
}

const correctActions = {
  zh: "医生递出病历。护士举起左手。",
  en: "A doctor in a white lab coat hands over a medical chart. A nurse in blue scrubs raises her left hand.",
};
const swappedActions = {
  zh: "医生举起左手。护士递出病历。",
  en: "A doctor in a white lab coat raises her left hand. A nurse in blue scrubs hands over a medical chart.",
};

describe("reviewRefinedPrompt subject and action protection", () => {
  it.each(["zh", "en"] as const)("detects swapped doctor and nurse actions in %s", language => {
    const input = medicalInput(language);
    expectReady(compiler.compile(input));
    const result = reviewRefinedPrompt(registry, input, swappedActions[language]);
    expect(result.blocked).toEqual([]);
    expect(result.prompt).toBe(swappedActions[language]);
    expectIssue(result, "ACTION_OWNER_CHANGED");
  });

  it.each(["zh", "en"] as const)("accepts preserved action ownership in %s", language => {
    const input = medicalInput(language);
    expectReady(compiler.compile(input));
    const before = JSON.stringify(input);
    const result = reviewRefinedPrompt(registry, input, correctActions[language]);
    expectReady(result);
    expect(result.prompt).toBe(correctActions[language]);
    expect(result.warnings.some(issue => issue.code === "ACTION_REVIEW_REQUIRED")).toBe(false);
    expect(JSON.stringify(input)).toBe(before);
  });

  it("accepts reordered clauses when each subject keeps its own action", () => {
    const result = reviewRefinedPrompt(registry, medicalInput(), "护士举起左手。医生递出病历。");
    expectReady(result);
    expect(result.warnings.some(issue => issue.code === "ACTION_OWNER_CHANGED")).toBe(false);
  });

  it.each([
    "医生递出病历。",
    "护士举起左手。",
  ])("rejects a replacement that loses one required subject (%s)", candidate => {
    expectIssue(reviewRefinedPrompt(registry, medicalInput(), candidate), "SUBJECT_IDENTITY_MISSING");
  });
});

const catInput: CompileInput = {
  elementIds: [catId],
  targetModel: "kling",
  specs: { input_mode: "t2v" },
  language: "zh",
};

describe("reviewRefinedPrompt identity, locked text and dialogue", () => {
  it.each([
    "橘猫走过雪后的巷口。",
    "戴着蓝色针织围巾的橘猫走过巷口。",
    "An orange tabby cat walks through the snowy alley.",
  ])("rejects a missing or changed red scarf (%s)", candidate => {
    expectReady(compiler.compile(catInput));
    expectIssue(reviewRefinedPrompt(registry, catInput, candidate), "SUBJECT_IDENTITY_MISSING");
  });

  it.each([
    "戴着红色针织围巾的橘猫走过巷口。",
    "An orange tabby cat wearing a red knitted scarf walks through the alley.",
  ])("preserves the red-scarf identity (%s)", candidate => {
    const result = reviewRefinedPrompt(registry, catInput, candidate);
    expectReady(result);
    expect(result.prompt).toBe(candidate);
  });

  const locked = "门上写着“急诊室”。";
  const lockedInput: CompileInput = {
    ...medicalInput(),
    protectedText: [locked],
    canonicalOverrides: { freeText: { zh: locked } },
  };

  it.each(["", "门上写着“候诊室”。"])("rejects lost or edited locked text (%s)", suffix => {
    expectReady(compiler.compile(lockedInput));
    expectIssue(
      reviewRefinedPrompt(registry, lockedInput, correctActions.zh + suffix),
      "PROTECTED_TEXT_MISSING",
    );
  });

  it("keeps locked text in a complete replacement without appending the draft", () => {
    const candidate = correctActions.zh + locked;
    const baseline = compiler.compile(lockedInput);
    expectReady(baseline);
    const result = reviewRefinedPrompt(registry, lockedInput, candidate);
    expectReady(result);
    expect(result.prompt).toBe(candidate);
    expect(result.params).toEqual(baseline.params);
    expect(result.negative).toBe(baseline.negative);
  });

  const dialogue = [
    { speaker: "医生", text: "请抬起左手。" },
    { speaker: "护士", text: "我马上记录。" },
  ];
  const dialogueInput: CompileInput = {
    ...medicalInput(),
    canonicalOverrides: { dialogue },
  };

  it.each([
    "",
    "医生说：请抬起右手。护士说：我马上记录。",
    "医生说：请抬起左手。",
    "护士说：我马上记录。医生说：请抬起左手。",
  ])("rejects omitted, edited or reordered dialogue (%s)", suffix => {
    expectReady(compiler.compile(dialogueInput));
    expectIssue(
      reviewRefinedPrompt(registry, dialogueInput, correctActions.zh + suffix),
      "PROTECTED_TEXT_MISSING",
    );
  });

  it("accepts both dialogue lines verbatim and in order", () => {
    const candidate = correctActions.zh + "医生说：请抬起左手。护士说：我马上记录。";
    const result = reviewRefinedPrompt(registry, dialogueInput, candidate);
    expectReady(result);
    expect(result.prompt).toBe(candidate);
  });
});

describe("reviewRefinedPrompt 12,000-character candidates", () => {
  const identity = "戴着红色针织围巾的橘猫站在巷口。";
  const locked = "石门上刻着“归途”。";
  const speech = "我们到家了。";
  const input: CompileInput = {
    ...catInput,
    protectedText: [locked],
    canonicalOverrides: { freeText: { zh: locked }, dialogue: [{ speaker: "猫", text: speech }] },
  };

  it("requires final-text review even when trimming retains every protected phrase", () => {
    expectReady(compiler.compile(input));
    const prefix = identity + locked + speech;
    const candidate = prefix + "雪".repeat(12_000 - prefix.length);
    expect(candidate).toHaveLength(12_000);
    const result = reviewRefinedPrompt(registry, input, candidate);
    expectReady(result);
    expect(result.prompt.length).toBeLessThan(candidate.length);
    expect(result.prompt).toContain(prefix);
    expect(result.warnings.map(issue => issue.code)).toEqual(
      expect.arrayContaining(["R12_PROMPT_TRUNCATED", "REFINED_PROMPT_REVIEW_REQUIRED"]),
    );
  });

  it.each(["locked", "dialogue"] as const)("rejects a %s phrase lost at the truncation boundary", kind => {
    const prefix = identity + (kind === "locked" ? speech : locked);
    const suffix = kind === "locked" ? locked : speech;
    const candidate = prefix + "雪".repeat(12_000 - prefix.length - suffix.length) + suffix;
    expect(candidate).toHaveLength(12_000);
    const result = reviewRefinedPrompt(registry, input, candidate);
    expect(result.blocked).toEqual([]);
    expect(result.prompt.length).toBeLessThan(candidate.length);
    expect(result.prompt).not.toContain(suffix);
    expectIssue(result, "PROTECTED_TEXT_MISSING");
    expect(result.warnings.map(issue => issue.code)).toEqual(
      expect.arrayContaining(["R12_PROMPT_TRUNCATED", "REFINED_PROMPT_REVIEW_REQUIRED"]),
    );
  });
});

describe("reviewRefinedPrompt D4 isolation and positive controls", () => {
  const story = "On July 1, 1997, nine paper cranes rest beside door 240 in a snowy alley.";

  for (const { id, modality } of listModelAdapters()) {
    const input: CompileInput = {
      elementIds: [],
      targetModel: id,
      language: "en",
      specs: { input_mode: modality === "image" ? "t2i" : "t2v", aspect_ratio: "9:16" },
      canonicalOverrides: { freeText: { en: story } },
    };

    it.each(["9:16", "240fps"])(id + " rejects D4 in the candidate body (%s)", specification => {
      expectReady(compiler.compile(input));
      const result = reviewRefinedPrompt(registry, input, story + " " + specification);
      expect(result.blocked.map(issue => issue.ruleId)).toContain("D4_SPEC_IN_FREETEXT_FORBIDDEN");
      expect([result.prompt, result.negative, result.params]).toEqual(["", undefined, {}]);
    });

    it.each(["9:16", "240fps"])(id + " rejects D4 in negative hints (%s)", specification => {
      const result = reviewRefinedPrompt(
        registry,
        { ...input, canonicalOverrides: { ...input.canonicalOverrides, negativeHints: [specification] } },
        story,
      );
      expect(result.blocked.map(issue => issue.ruleId)).toContain("D4_SPEC_IN_FREETEXT_FORBIDDEN");
      expect([result.prompt, result.negative, result.params]).toEqual(["", undefined, {}]);
    });

    it(id + " preserves legal story numbers, structured specifications and the actual negative payload", () => {
      const withNegative: CompileInput = {
        ...input,
        canonicalOverrides: { ...input.canonicalOverrides, negativeHints: ["blur"] },
      };
      const baseline = compiler.compile(withNegative);
      expectReady(baseline);
      const result = reviewRefinedPrompt(registry, withNegative, story);
      expectReady(result);
      expect(result.prompt).toBe(story);
      expect(result.prompt).not.toContain("9:16");
      expect(result.negative).toBe(baseline.negative);
      expect(result.params).toEqual(baseline.params);
      expect(result.warnings.some(issue => issue.code === "REFINED_PROMPT_REVIEW_REQUIRED")).toBe(false);
    });
  }
});
