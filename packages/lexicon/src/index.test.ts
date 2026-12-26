import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  ElementSchema,
  ModelProfileSchema,
  RecipeSchema,
  SpecItemSchema,
  validateLayerIsolation,
  type Element,
  type ModelProfile,
  type Recipe,
  type SpecItem,
} from "@zsx/spec";
import {
  createLexiconRegistry,
  inheritDefaultConflictRules,
  isMetaAnnotationText,
  mapLegacyId,
  mergeLexiconSources,
  parseCoreResearchMarkdown,
  parseCsv,
  parseCsvObjects,
  sanitizeCorePromptZh,
  sanitizeRecipePromptText,
  serializeCsv,
  validateLexiconIntegrity,
} from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_PATH = path.resolve(__dirname, "..", "fixtures", "sample-lexicon.json");

describe("@zsx/lexicon RFC 4180 CSV parser & serializer", () => {
  it("keeps the existing String conversion for non-null CSV cells", () => {
    const circular: Record<string, unknown> = {};
    circular["self"] = circular;
    const values = [[1, 2], circular, { nested: 1n }, Symbol("id"), 12n, false, null, undefined];
    const csv = serializeCsv(["field", "row"], values.map((value, index) => [value, index]));
    expect(parseCsv(csv).slice(1).map(([cell]) => cell)).toEqual([
      "1,2", "[object Object]", "[object Object]", "Symbol(id)", "12", "false", "", "",
    ]);
  });

  it("strips UTF-8 BOM and parses quoted commas, newlines, and escaped double quotes", () => {
    const csv =
      '\uFEFF"id","prompt","notes"\r\n' +
      '"AV.MOVE.DOLLY.push_in","slow push-in, ""dolly""\nsecond line","line 1"\r\n' +
      '"PER.ROLE.AGE.adult","an adult","ok"\r\n';

    const rows = parseCsv(csv);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual(["id", "prompt", "notes"]);
    expect(rows[1]).toEqual([
      "AV.MOVE.DOLLY.push_in",
      'slow push-in, "dolly"\nsecond line',
      "line 1",
    ]);
    expect(rows[2]).toEqual(["PER.ROLE.AGE.adult", "an adult", "ok"]);

    const objects = parseCsvObjects(csv);
    expect(objects).toHaveLength(2);
    expect(objects[0]?.["prompt"]).toBe('slow push-in, "dolly"\nsecond line');
  });

  it("round-trips serialized CSV cleanly and preserves single-column quoted empty rows", () => {
    const headers = ["extended_id", "notes", "similarity"] as const;
    const records = [
      { extended_id: "D1.ROLE.cat", notes: 'cute, "fluffy"\ncat', similarity: 0.85 },
      { extended_id: "D3.MOVE.pan", notes: "simple", similarity: 0.91 },
    ];
    const serialized = serializeCsv(headers, records);
    const parsed = parseCsvObjects(serialized);
    expect(parsed).toEqual([
      { extended_id: "D1.ROLE.cat", notes: 'cute, "fluffy"\ncat', similarity: "0.85" },
      { extended_id: "D3.MOVE.pan", notes: "simple", similarity: "0.91" },
    ]);

    // Single-column CSV with explicit quoted empty string rows must not drop trailing row
    expect(parseCsv('""\n')).toEqual([[""]]);
    expect(parseCsv('id\n""')).toEqual([["id"], [""]]);
    expect(parseCsv('id\n""\n')).toEqual([["id"], [""]]);
    // Mid-field unquoted quote stays literal without corrupting subsequent rows
    expect(parseCsv("id,notes\nD1.cat,5\" screen\n")).toEqual([
      ["id", "notes"],
      ["D1.cat", '5" screen'],
    ]);
  });
});

describe("@zsx/lexicon legacy ID mapper & D4 RATIO stripping", () => {
  it("maps PER/WLD/AV prefixes deterministically and preserves original ID in aliasIds", () => {
    expect(mapLegacyId("PER.ROLE.HUMAN.AGE.young_adult")).toMatchObject({
      id: "D1.ROLE.HUMAN.AGE.young_adult",
      aliasIds: ["PER.ROLE.HUMAN.AGE.young_adult"],
      layer: "element",
      dimension: "D1",
      field: "1.1_role",
      promptInjectionAllowed: true,
    });

    expect(mapLegacyId("PER.ACT.EXPR.smile")).toMatchObject({
      id: "D1.ACT.EXPR.smile",
      dimension: "D1",
      field: "1.3_action",
    });

    expect(mapLegacyId("WLD.SCENE.NATURE.snow_peak")).toMatchObject({
      id: "D2.SCENE.NATURE.snow_peak",
      dimension: "D2",
      field: "2.1_scene",
    });

    expect(mapLegacyId("WLD.ART.ANIME.ghibli")).toMatchObject({
      id: "D3.ART.ANIME.ghibli",
      dimension: "D3",
      field: "3.1_art_style",
    });

    expect(mapLegacyId("WLD.MAT.METAL.chrome")).toMatchObject({
      id: "D3.MAT.METAL.chrome",
      dimension: "D3",
      field: "3.6_texture",
    });

    expect(mapLegacyId("AV.SOUND.AMB.wind")).toMatchObject({
      id: "SND.AMB.wind",
      dimension: "SND",
      field: "A.2_sfx",
    });

    expect(mapLegacyId("AV.MOVE.DOLLY.push_in")).toMatchObject({
      id: "D3.MOVE.DOLLY.push_in",
      dimension: "D3",
      field: "3.5_camera",
    });
  });

  it("strips AV.RATIO.* into SPC.RATIO.* spec layer with promptInjectionAllowed=false", () => {
    const mapped = mapLegacyId("AV.RATIO.VERT.9_16");
    expect(mapped).toEqual({
      id: "SPC.RATIO.VERT.9_16",
      originalId: "AV.RATIO.VERT.9_16",
      aliasIds: ["AV.RATIO.VERT.9_16"],
      layer: "spec",
      dimension: "D4",
      field: "4.3_aspect_ratio",
      promptInjectionAllowed: false,
    });
  });
});

describe("@zsx/lexicon tree-based conflict rule inheritance", () => {
  it("inherits lighting, camera movement, speed, voice lip-sync, and 3.1/3.6 decoupling rules", () => {
    const lighting = inheritDefaultConflictRules({
      id: "D3.LIGHT.SUN.noon_hard",
      dimension: "D3",
      field: "3.3_lighting",
      path: ["美学", "光影", "日光"],
      nameZh: "正午强阳光",
      nameEn: "hard midday sunlight",
    });
    expect(lighting?.ruleName).toBe("tree.lighting_time_mutex");
    expect(lighting?.conflictRules.FORBID).toContain("D3.LIGHT.SOURCE.NATURAL.moonlight");

    const panMove = inheritDefaultConflictRules({
      id: "D3.MOVE.ROTATE.pan_left",
      dimension: "D3",
      field: "3.5_camera",
      path: ["镜头", "运镜", "摇镜"],
      nameZh: "左摇",
      nameEn: "pan left",
    });
    expect(panMove?.ruleName).toBe("tree.camera_move_pan_truck_mutex");
    expect(panMove?.conflictRules.FORBID).toContain("D3.MOVE.TRUCK.truck_left");

    const slowMo = inheritDefaultConflictRules({
      id: "D3.SPEED.SLOW.slowmo",
      dimension: "D3",
      field: "3.5_camera",
      path: ["镜头", "速度"],
      nameZh: "慢动作",
      nameEn: "slow motion",
    });
    expect(slowMo?.ruleName).toBe("tree.speed_time_mutex");
    expect(slowMo?.conflictRules.FORBID).toContain("D3.SPEED.LAPSE.timelapse");

    const voice = inheritDefaultConflictRules({
      id: "SND.VOICE.DIALOGUE.whisper",
      dimension: "SND",
      field: "A.3_voice",
      path: ["声音", "人声"],
      nameZh: "耳语对白",
      nameEn: "whispered dialogue",
    });
    expect(voice?.ruleName).toBe("tree.voice_lipsync_guard");
    expect(voice?.conflictRules.FORBID).toContain("D3.SHOT.STD.extreme_long");

    const style = inheritDefaultConflictRules({
      id: "D3.ART.DIGITAL.flat_vector",
      dimension: "D3",
      field: "3.1_art_style",
      path: ["美学", "画风"],
      nameZh: "扁平矢量",
      nameEn: "flat vector art",
    });
    expect(style?.ruleName).toBe("tree.style_texture_decouple");
    expect(style?.conflictRules.FORBID).toContain("D3.LOOK.FILM.grain_heavy");
  });

  it("matches singing/dialogue by semantic path and word boundaries, not raw 'sing' substrings (Defect B)", () => {
    const falsePositives = [
      { id: "D1.ACT.EXPR.MICRO.EYE.eyes_closed", nameZh: "闭眼", nameEn: "eyes closing" },
      { id: "D1.ACT.EXPR.MICRO.EYE.tear_drop", nameZh: "落泪", nameEn: "single tear" },
      { id: "D1.ACT.DAILY.RUN.chase", nameZh: "追赶", nameEn: "chasing" },
      { id: "D1.ACT.DAILY.SLEEP.toss_turn", nameZh: "辗转反侧", nameEn: "tossing and turning" },
      { id: "D1.ACT.DAILY.SHOP.browse_shelf", nameZh: "逛货架", nameEn: "browsing shelves" },
      { id: "D1.ACT.BODY.POSE.model_pose", nameZh: "模特摆拍", nameEn: "fashion posing" },
      { id: "D1.ACT.WORK.COOK.stir_fry", nameZh: "颠勺", nameEn: "wok tossing" },
      { id: "D1.ACT.WORK.REPAIR.wrench", nameZh: "拧螺丝", nameEn: "using a wrench" },
      { id: "D1.ACT.WORK.OFFICE.handshake_deal", nameZh: "握手成交", nameEn: "closing deal handshake" },
      { id: "D1.ACT.INTERACT.OBJECT.close_door", nameZh: "关门", nameEn: "closing a door" },
      { id: "D1.ACT.INTERACT.OBJECT.press_button", nameZh: "按按钮", nameEn: "pressing a button" },
      { id: "D1.ACT.INTERACT.OBJECT.release_balloon", nameZh: "放气球", nameEn: "releasing balloon" },
      { id: "D1.ACT.ANIMAL.CAT.cat_hiss", nameZh: "猫哈气", nameEn: "cat hissing" },
      { id: "D1.ACT.ANIMAL.SWIM.jellyfish", nameZh: "水母漂浮", nameEn: "jellyfish pulsing" },
      { id: "D1.ACT.MOTION_QUALITY.SEQUENCE.single_action", nameZh: "单一动作", nameEn: "one action per shot" },
      {
        id: "D1.ACT.GROUP.chopping_fresh_herbs_on_wooden",
        nameZh: "食材切配与烈火颠勺",
        nameEn: "chopping fresh herbs on wooden board and wok tossing",
      },
      {
        id: "D1.ACT.GROUP.raising_spirits_with_glowing_ground",
        nameZh: "召唤亡灵与驱动元素法阵",
        nameEn: "raising spirits with glowing ground runes",
      },
    ];
    for (const item of falsePositives) {
      const rule = inheritDefaultConflictRules({
        ...item,
        dimension: "D1",
        field: "1.3_action",
        path: ["人物和表演", "动作"],
      });
      expect(rule?.ruleName, item.id).toBe("tree.d1_action_decouple");
    }

    const truePositives = [
      { id: "D1.ACT.VOICE.SING.sing_solo", nameZh: "独唱", nameEn: "singing" },
      { id: "D1.ACT.VOICE.SING.sing_stage", nameZh: "舞台演唱", nameEn: "stage performance" },
      { id: "D1.ACT.VOICE.SING.karaoke", nameZh: "K歌", nameEn: "karaoke" },
      { id: "D1.ACT.VOICE.SING.opera", nameZh: "戏曲唱腔", nameEn: "Chinese opera singing" },
      { id: "D1.ACT.VOICE.SING.choir", nameZh: "合唱", nameEn: "choir" },
      { id: "D1.ACT.VOICE.SING.hum", nameZh: "哼歌", nameEn: "humming" },
      {
        id: "D1.ACT.GROUP.singing_passionately_with_vocal_breath",
        nameZh: "深情引吭高歌与呼吸换气",
        nameEn: "singing passionately with vocal breath",
      },
      { id: "D1.ACT.DIALOGUE.lip_sync", nameZh: "清晰对白口型", nameEn: "Clear lip-sync dialogue" },
      { id: "D1.ACT.VOICE.LIPSYNC.lipsync_song", nameZh: "对口型唱歌", nameEn: "lip-sync to song" },
    ];
    for (const item of truePositives) {
      const rule = inheritDefaultConflictRules({
        ...item,
        dimension: "D1",
        field: "1.3_action",
        path: ["人物和表演", "动作"],
      });
      expect(rule?.ruleName, item.id).toBe("tree.voice_lipsync_guard");
    }
  });
});

describe("@zsx/lexicon core-parser & 3-tier funnel merge", () => {
  const sampleCoreMd = `
## **二、元素词库层（语义槽位 MECE 全量词表）**

### **维度三：美学与视觉语言（独立六大字段全集）**

#### **字段 3.5：摄影、镜头与运镜（Cinematography & Camera）**

* **L2：运镜方式（Camera Movement）**
  * **L3：纵深推拉（Dolly）**
    * **L4：物理推镜头**（dolly push in）：摄影机沿纵深轨道物理靠近主体
    * **L4：轨道横移跟拍**（dolly tracking lateral）：沿侧面轨道稳定跟随主体移动

### **维度一：主体与动作（Subject & Action）**

#### **1\\. 角色主体（Who）**

* **L2：人类（Humans）**
  * **L3：古代人物（Historical）**
    * **L4：敦煌飞天舞者**（Dunhuang flying apsaras dancer）：敦煌壁画飞天形象

## **三、资产规格层（维度四：生产与技术规格——严禁入词）**

### **3.1 八大核心规格字段全量枚举值与跨模型映射表**

#### **1\\. 输入方式（input_mode）**

| 枚举标准值（Enum） | 中文标签 | 业务定义与输入约束 | 跨模型接口适配与路由映射 |
| :---- | :---- | :---- | :---- |
| i2v | 单图生视频 | 传入单张图片作为首帧 | Vidu/Runway/Kling |

## **六、全局收口、去重统计与归一化验证（工程交付基线）**

### **6.2 跨字段去重与边界校验（Mutex & Lock Rules）**

| 选中配方（Recipe） | 强制锁定槽位与规格（FORCE_LOCK） | 互斥禁用词条与规格（MUTEX_FORBID） | 工程防崩坏原因 |
| :---- | :---- | :---- | :---- |
| 万物捏捏乐 (Squish It) | input_mode = i2v；motion_amplitude = level_2_moderate | 禁用 orbit、fpv_drone、level_3_intense | 防止手部穿模 |

### **6.4 可导入数据字典格式说明（Database & CSV Import Schema）**

Field\\_ID,Layer\\_Type,Dimension,L1,L2,L3,L4,CN\\_Term,EN\\_Canonical\\_Term,Prompt\\_Injection\\_Allowed,API\\_Param\\_Bindings,Conflict\\_Rules,Lifecycle\\_Status,Example\\_Usage
ELM\\_3\\_5\\_014,Element,维度三：美学与视觉语言,3.5 摄影镜头与运镜,运镜方式,纵深推拉与光学变焦,物理推镜头,物理推镜头,dolly push in,TRUE,"{""hailuo"":""[Push in]"",""kling"":""forward_up""}","{""FORBID"":\\[""dolly\\_pull\\_out"",""zoom\\_in""\\]}","ACTIVE","推近主体"
RCP\\_R1\\_001,Recipe,配方层,R.1 材质变换与解压类,软体挤压特效,捏捏乐,万物捏捏乐,万物捏捏乐,Squish It,FALSE,"{""pika"":{""pikaffect"":""Squish""}}","{""FORCE\\_LOCK"":\\[""SPC\\_4\\_1\\_002(i2v)""\\],""FORBID"":\\[""orbit""\\]}","ACTIVE","挤压回弹"
`;

  it("parses core markdown sections and merges extended + core via 3-tier funnel", () => {
    const coreParsed = parseCoreResearchMarkdown(sampleCoreMd);
    expect(coreParsed.elements).toHaveLength(3);
    expect(coreParsed.specs).toHaveLength(1);
    expect(coreParsed.recipeLockRules).toHaveLength(1);
    expect(coreParsed.csvDictionaryEntries).toHaveLength(2);

    const perRoleCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n' +
      '"PER.ROLE.HISTORICAL.apsara","人物","角色","古代","飞天","飞天舞者","Dunhuang flying apsara dancer","敦煌飞天","Dunhuang flying apsara dancer","","test"\n';
    const perActCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n';
    const worldStyleCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n' +
      '"WLD.LIGHT.SUN.midday","世界","光影","阳光","","正午阳光","midday sunlight","正午强烈阳光","hard midday sunlight","","test"\n';
    const avCameraCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n' +
      '"AV.MOVE.DOLLY.push_in","视听","运镜","推拉","","推镜头","push in / dolly in","镜头推进","the camera pushes in","","test"\n' +
      '"AV.RATIO.VERT.9_16","视听","画幅","竖屏","","9:16竖屏","9:16 vertical","9:16","9:16 vertical","","test"\n';
    const elemPermodelLongCsv =
      '"original_id","model","support","prompt","native_param","diff_type","notes"\n' +
      '"AV.MOVE.DOLLY.push_in","kling","native","缓慢推近","","param",""\n';

    const bundle = mergeLexiconSources({
      perRoleCsv,
      perActCsv,
      worldStyleCsv,
      avCameraCsv,
      elemPermodelLongCsv,
      coreResearchMd: sampleCoreMd,
    });

    // Tier 1 exact match on dolly push in
    const pushIn = bundle.elements.find((e) => e.id === "D3.MOVE.DOLLY.push_in");
    expect(pushIn).toBeDefined();
    expect(pushIn?.tier).toBe("core");
    expect(pushIn?.alias_ids).toContain("AV.MOVE.DOLLY.push_in");
    expect(pushIn?.alias_ids).toContain("ELM_3_5_014");
    expect(pushIn?.api_param_bindings?.["hailuo"]).toBe("[Push in]");
    expect(pushIn?.overrides?.["kling"]?.prompt).toBe("缓慢推近");
    expect(pushIn?.conflict_rules?.FORBID).toContain("dolly_pull_out");

    // Tier 2 fuzzy review queue (Dunhuang flying apsara dancer vs Dunhuang flying apsaras dancer)
    expect(bundle.reviewQueue.length).toBeGreaterThanOrEqual(1);
    const fuzzyEntry = bundle.reviewQueue.find(
      (q) => q.extended_id === "D1.ROLE.HISTORICAL.apsara",
    );
    expect(fuzzyEntry).toBeDefined();
    expect(fuzzyEntry?.status).toBe("needs_review");
    expect(fuzzyEntry?.similarity).toBeGreaterThanOrEqual(0.8);
    expect(fuzzyEntry?.similarity).toBeLessThanOrEqual(0.95);
    // Fuzzy pair must NOT auto-overwrite extended to core
    const apsaraExt = bundle.elements.find((e) => e.id === "D1.ROLE.HISTORICAL.apsara");
    expect(apsaraExt?.tier).toBe("extended");

    // Tier 3 extended inherited rule
    const middayLight = bundle.elements.find((e) => e.id === "D3.LIGHT.SUN.midday");
    expect(middayLight?.tier).toBe("extended");
    expect(middayLight?.conflict_rules?.FORBID).toContain("D3.LIGHT.SOURCE.NATURAL.moonlight");

    // AV.RATIO.* stripped out of elements into specs[]
    expect(bundle.elements.some((e) => e.id.includes("RATIO"))).toBe(false);
    const ratioSpec = bundle.specs.find((s) => s.id === "SPC.RATIO.VERT.9_16");
    expect(ratioSpec).toMatchObject({
      layer: "spec",
      dimension: "D4",
      prompt_injection_allowed: false,
      alias_ids: ["AV.RATIO.VERT.9_16"],
    });
  });

  it("sanitizes polluted core prompt.zh meta-notes and locked scenarios while preserving examples", () => {
    expect(
      sanitizeCorePromptZh(
        "中文普通话与方言",
        "支持 Kling 3.0 与 Seedance 的高准确度中文多声部口型同步",
        "SND",
        "A.3_voice",
      ),
    ).toBe("中文普通话与方言");
    expect(
      sanitizeCorePromptZh(
        "银发长者",
        "满头银发、坐在摇椅读报的老人",
        "D1",
        "1.1_role",
      ),
    ).toBe("银发长者");
    expect(
      sanitizeCorePromptZh(
        "破晓蓝光微明（日出前晨曦）",
        "滑雪场天际线刚刚泛起淡蓝鱼肚白的时刻",
        "D2",
        "2.3_atmosphere",
      ),
    ).toBe("破晓蓝光微明");
    expect(
      sanitizeCorePromptZh(
        "含蓄微笑与释然回眸",
        "转头望向窗外轻轻扬起嘴角",
        "D1",
        "1.3_action",
      ),
    ).toBe("转头望向窗外轻轻扬起嘴角");
  });
});

describe("@zsx/lexicon Golden Fixture & Registry integrity", () => {
  const fixture = JSON.parse(readFileSync(FIXTURE_PATH, "utf8")) as {
    elements: Element[];
    specs: SpecItem[];
    recipes: Recipe[];
    models: ModelProfile[];
  };

  it("validates every Golden Fixture entry against @zsx/spec schemas & layer isolation", () => {
    expect(fixture.elements.length).toBeGreaterThanOrEqual(8);
    expect(fixture.specs.some((s) => s.id === "SPC.RATIO.9_16")).toBe(true);
    expect(fixture.specs.some((s) => s.id === "SPC.INPUT.i2v")).toBe(true);
    expect(fixture.recipes.some((r) => r.id === "RCP.001")).toBe(true);
    expect(fixture.recipes.some((r) => r.alias_ids?.includes("RCP.squish_it"))).toBe(true);
    expect(fixture.models.map((m) => m.id)).toEqual(expect.arrayContaining(["kling", "veo"]));

    for (const el of fixture.elements) {
      expect(ElementSchema.safeParse(el).success).toBe(true);
      expect(validateLayerIsolation(el).valid).toBe(true);
    }
    for (const spec of fixture.specs) {
      expect(SpecItemSchema.safeParse(spec).success).toBe(true);
      expect(validateLayerIsolation(spec).valid).toBe(true);
    }
    for (const recipe of fixture.recipes) {
      expect(RecipeSchema.safeParse(recipe).success).toBe(true);
      expect(validateLayerIsolation(recipe).valid).toBe(true);
    }
    for (const model of fixture.models) {
      expect(ModelProfileSchema.safeParse(model).success).toBe(true);
    }
    const klingModel = fixture.models.find((m) => m.id === "kling");
    expect(klingModel?.maxLength.limit).toBe(8000);
    expect(klingModel?.negativePolicy.mode).toBe("inline_selective");
  });

  it("supports ID/alias lookups, searchElements, and validateIntegrity() via LexiconRegistry", () => {
    const registry = createLexiconRegistry(fixture);

    expect(registry.getElement("D3.MOVE.DOLLY.push_in")?.id).toBe("D3.MOVE.DOLLY.push_in");
    expect(registry.getElement("AV.MOVE.DOLLY.push_in")?.id).toBe("D3.MOVE.DOLLY.push_in");
    expect(registry.getElement("ELM_3_5_014")?.id).toBe("D3.MOVE.DOLLY.push_in");

    expect(registry.getSpecItem("SPC.RATIO.9_16")?.prompt_injection_allowed).toBe(false);
    expect(registry.getSpecItem("AV.RATIO.VERT.9_16")?.id).toBe("SPC.RATIO.VERT.9_16");
    expect(registry.listSpecs()).toHaveLength(fixture.specs.length);

    expect(registry.getRecipe("RCP.001")?.id).toBe("RCP.001");
    expect(registry.getRecipe("RCP.squish_it")?.id).toBe("RCP.009");
    expect(registry.listRecipes()).toHaveLength(fixture.recipes.length);

    expect(registry.getModelProfile("kling")?.id).toBe("kling");
    expect(registry.listModelProfiles()).toHaveLength(fixture.models.length);

    const camResults = registry.searchElements({ text: "push", dimension: "D3", model: "hailuo" });
    expect(camResults.some((e) => e.id === "D3.MOVE.DOLLY.push_in")).toBe(true);

    const integrity = registry.validateIntegrity();
    expect(integrity.valid).toBe(true);
    expect(integrity.errors).toEqual([]);
  });

  it("detects RATIO leakage and missing recipe element references in validateLexiconIntegrity", () => {
    const badBundle = {
      ...fixture,
      elements: [
        ...fixture.elements,
        {
          ...fixture.elements[0]!,
          id: "D3.RATIO.9_16",
          field: "4.3_aspect_ratio",
        },
      ],
      recipes: [
        ...fixture.recipes,
        {
          ...fixture.recipes[0]!,
          id: "RCP.999",
          elements: ["D1.MISSING.element"],
        },
      ],
    };

    const result = validateLexiconIntegrity(badBundle);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.includes("Spec leakage"))).toBe(true);
    expect(result.errors.some((e) => e.includes("D1.MISSING.element"))).toBe(true);
  });

  it("filters polluted meta-annotation overrides while preserving clean overrides, support, and bindings", () => {
    expect(
      isMetaAnnotationText(
        "camera_control type=forward_up (push+rise preset) or prompt; 4.0 prompt: ...",
      ),
    ).toBe(true);
    expect(isMetaAnnotationText("缓慢推近")).toBe(false);
    expect(isMetaAnnotationText("远景，人物只占画面很小位置，环境为主")).toBe(false);
    expect(isMetaAnnotationText("an extreme close-up")).toBe(false);

    const perRoleCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n';
    const perActCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n';
    const worldStyleCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n';
    const avCameraCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n' +
      '"AV.MOVE.DOLLY.push_in","视听","运镜","推拉","","推镜头","push in / dolly in","镜头推进","the camera pushes in","","test"\n';
    const elemPermodelLongCsv =
      '"original_id","model","support","prompt","native_param","diff_type","notes"\n' +
      '"AV.MOVE.DOLLY.push_in","kling","native","camera_control type=forward_up (push+rise preset) or prompt; 4.0 prompt: ...","forward_up","param","手调映射"\n' +
      '"AV.MOVE.DOLLY.push_in","seedance","prompt","缓慢推近","","prompt",""\n' +
      '"AV.MOVE.DOLLY.push_in","runway","unsupported","","","drop","该模型不生成音频"\n';
    const cameraMappingCsv =
      '"id","name_zh","kling","hailuo","luma"\n' +
      '"AV.MOVE.DOLLY.push_in","推镜头","","native: [Push in]","native: key=push_in"\n';

    const bundle = mergeLexiconSources({
      perRoleCsv,
      perActCsv,
      worldStyleCsv,
      avCameraCsv,
      elemPermodelLongCsv,
      cameraMappingCsv,
    });

    const pushIn = bundle.elements.find((e) => e.id === "D3.MOVE.DOLLY.push_in");
    expect(pushIn).toBeDefined();
    expect(pushIn?.support?.["kling"]).toBe("native");
    expect(pushIn?.support?.["hailuo"]).toBe("native");
    expect(pushIn?.support?.["luma"]).toBe("native");
    expect(pushIn?.support?.["runway"]).toBe("unsupported");
    expect(pushIn?.api_param_bindings?.["kling"]).toBe("forward_up");
    expect(pushIn?.api_param_bindings?.["hailuo"]).toBe("[Push in]");
    expect(pushIn?.api_param_bindings?.["luma"]).toBe("key=push_in");

    expect(pushIn?.overrides?.["kling"]).toBeUndefined();
    expect(pushIn?.overrides?.["hailuo"]).toBeUndefined();
    expect(pushIn?.overrides?.["luma"]).toBeUndefined();
    expect(pushIn?.overrides?.["runway"]).toBeUndefined();
    expect(pushIn?.overrides?.["seedance"]?.prompt).toBe("缓慢推近");
  });

  it("preserves SND.SYNTAX.* elements with lifecycle='deprecated' while normal SND.AMB.* and D1.* elements remain 'active'", () => {
    const perRoleCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n' +
      '"PER.ROLE.HUMAN.AGE.young_adult","人物","角色","人类","青年","青年","young adult","一名青年","a young adult","","test"\n';
    const perActCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n';
    const worldStyleCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n';
    const avCameraCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n' +
      '"AV.SOUND.SYNTAX.veo_dialogue","视听","声音","原生音频提示写法","Veo对白写法","Veo对白写法","Veo: quoted dialogue","人物 说：\\"台词\\"","A woman says, \\"hello\\"","","test"\n' +
      '"AV.SOUND.SYNTAX.sd_ts","视听","声音","原生音频提示写法","Seedance时间戳声音","Seedance时间戳声音","Seedance: timestamped sound","0-3秒：声音设计","0-3s: Sound design","","test"\n' +
      '"AV.SOUND.AMB.wind","视听","声音","环境音","","微风","soft wind","轻柔的风声","soft wind blowing","","test"\n';

    const bundle = mergeLexiconSources({
      perRoleCsv,
      perActCsv,
      worldStyleCsv,
      avCameraCsv,
    });

    const veoDialogue = bundle.elements.find((e) => e.id === "SND.SYNTAX.veo_dialogue");
    const sdTs = bundle.elements.find((e) => e.id === "SND.SYNTAX.sd_ts");
    const ambWind = bundle.elements.find((e) => e.id === "SND.AMB.wind");
    const youngAdult = bundle.elements.find((e) => e.id === "D1.ROLE.HUMAN.AGE.young_adult");

    expect(veoDialogue).toBeDefined();
    expect(veoDialogue?.lifecycle).toBe("deprecated");
    expect(veoDialogue?.alias_ids).toContain("AV.SOUND.SYNTAX.veo_dialogue");

    expect(sdTs).toBeDefined();
    expect(sdTs?.lifecycle).toBe("deprecated");

    expect(ambWind?.lifecycle).toBe("active");
    expect(youngAdult?.lifecycle).toBe("active");
  });

  it("generates clean bilingual fallback_prompt from recipes.csv and strips D4/meta tokens without nameEn truncation", () => {
    expect(
      sanitizeRecipePromptText(
        "[整体设定] 5秒，9:16竖屏。\n[画面] {subject}身上突然涌出黑色油亮的黏液。\n[音频] 低吼。无字幕。",
      ),
    ).toBe("{subject}身上突然涌出黑色油亮的黏液。");
    expect(
      sanitizeRecipePromptText(
        "5s, 9:16.\nintegrated_multimodal_description: Glossy black ooze erupts from {subject}.\noverall_soundscape: (见声音列，按英文补写)\nnon_diegetic_music: N/A",
      ),
    ).toBe("Glossy black ooze erupts from {subject}.");

    const emptyElemCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n';
    const recipesCsv =
      '"recipe_id","name_zh","name_en","category","input_type","shot_angle","prompt_zh","prompt_en","trend_note","source"\n' +
      '"RCP.027","毒液变身","Venom Transformation","04 变身变装","单图","中景","{subject}身上突然涌出黑色油亮的黏液，迅速包裹全身变成毒液式的共生体怪物","Glossy black ooze erupts from {subject} and rapidly engulfs the body, transforming it into a Venom-like symbiote monster","test","test"\n';
    const recipesPermodelCsv =
      '"recipe_id","name_zh","model","mode","native_template","prompt","negative_prompt","params_json","notes"\n' +
      '"RCP.027","毒液变身","kling","native_template+prompt","黑蜘蛛","[整体设定] 5秒，9:16竖屏。\n[画面] {subject}身上突然涌出黑色油亮的黏液。\n[音频] 低吼。无字幕。","","{""duration"":5,""aspect_ratio"":""9:16""}",""\n' +
      '"RCP.027","毒液变身","hailuo","prompt","","5s, 9:16.\nintegrated_multimodal_description: Glossy black ooze erupts from {subject}.\noverall_soundscape: (见声音列，按英文补写)\nnon_diegetic_music: N/A","","{""duration"":6,""aspect_ratio"":""9:16""}",""\n' +
      '"RCP.027","毒液变身","pika","prompt","","Glossy black ooze erupts from {subject}.\nNo subtitles. No other text.","","{""duration"":5,""aspect_ratio"":""9:16""}",""\n';

    const bundle = mergeLexiconSources({
      perRoleCsv: emptyElemCsv,
      perActCsv: emptyElemCsv,
      worldStyleCsv: emptyElemCsv,
      avCameraCsv: emptyElemCsv,
      recipesCsv,
      recipesPermodelCsv,
    });

    const rcp27 = bundle.recipes.find((r) => r.id === "RCP.027");
    expect(rcp27).toBeDefined();

    for (const modelKey of ["kling", "hailuo", "pika", "default"] as const) {
      const binding = rcp27?.native_templates?.[modelKey];
      expect(binding && typeof binding === "object").toBe(true);
      if (binding && typeof binding === "object") {
        expect(binding.fallback_prompt?.zh).toBe(
          "{subject}身上突然涌出黑色油亮的黏液，迅速包裹全身变成毒液式的共生体怪物",
        );
        expect(binding.fallback_prompt?.en).toBe(
          "Glossy black ooze erupts from {subject} and rapidly engulfs the body, transforming it into a Venom-like symbiote monster",
        );
        expect(binding.fallback_prompt?.en).not.toBe("Venom Transformation");
        expect(binding.fallback_prompt?.zh).not.toMatch(/9:16|5秒|5s|\[整体设定\]|见声音列/);
        expect(binding.fallback_prompt?.en).not.toMatch(/9:16|5秒|5s|\[整体设定\]|见声音列/);
      }
    }
  });

  it("populates bilingual fallback_prompt for unmatched §6.2 core recipes (ai_baby_podcast & miniature_world)", () => {
    const emptyElemCsv =
      '"id","L1","L2","L3","L4","name_zh","name_en","prompt_zh","prompt_en","notes","source"\n';
    const coreMd = `
### **6.2 跨字段去重与边界校验（Mutex & Lock Rules）**

| 选中配方（Recipe） | 强制锁定槽位与规格（FORCE_LOCK） | 互斥禁用词条与规格（MUTEX_FORBID） | 工程防崩坏原因 |
| :---- | :---- | :---- | :---- |
| AI 萌娃播客 (AI Baby Podcast) | input_mode = audio_driven_lipsync | 禁用 whip pan | 保持口型同步稳定 |
| 微观小人国 (Miniature World) | 3.5 镜头 = tilt-shift macro lens | 禁用 deep focus | 保留微缩错觉 |
`;
    const bundle = mergeLexiconSources({
      perRoleCsv: emptyElemCsv,
      perActCsv: emptyElemCsv,
      worldStyleCsv: emptyElemCsv,
      avCameraCsv: emptyElemCsv,
      coreResearchMd: coreMd,
    });
    for (const rcpId of ["RCP.ai_baby_podcast", "RCP.miniature_world"] as const) {
      const rcp = bundle.recipes.find((r) => r.id === rcpId);
      expect(rcp).toBeDefined();
      const def = rcp?.native_templates?.["default"];
      expect(def && typeof def === "object").toBe(true);
      if (def && typeof def === "object") {
        expect(def.fallback_prompt?.zh).toContain("{subject}");
        expect(def.fallback_prompt?.en).toContain("{subject}");
        expect(def.fallback_prompt?.zh).not.toMatch(/9:16|1080p|5秒/);
      }
    }
  });
});
