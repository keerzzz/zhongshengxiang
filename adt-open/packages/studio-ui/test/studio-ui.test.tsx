import type { StagePayload } from "@adt/schema";
import { validateStage } from "@adt/schema";
import { Box } from "lucide-react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ActorBlockingControls,
  Badge,
  Card,
  DockIconButton,
  FloatingPanel,
  LeftAssetDrawer,
  StoryboardTimeline,
  StudioDockToolbar,
  addShotWithPreset,
  appendShotToChainTail,
  buildMultiChannelControlZip,
  buildOtioTimelineJson,
  buildSequenceExportBundle,
  buildSkillPackBundle,
  cn,
  compileSequenceBilingualPrompt,
  computeDagLayoutPositions,
  connectShotEdge,
  cycleShotTransition,
  deleteShotsFromDag,
  disconnectShotEdge,
  getTopologicalShotOrder,
  insertShotAfter,
  interpolateStageCamera,
  parseStoryboardProjectJson,
  serializeStoryboardProject,
  updateShotDuration,
  updateShotNote,
  type StoryboardShotItem,
} from "../src/index.js";

function makeDummyStage(id: string, next: string[] = []): StagePayload {
  return {
    canvas_node_id: id,
    next_shot_ids: next,
    scene: { id: "adt:scene:courtyard:1", variant: "day_clear" },
    style: "adt:style:guofeng:1",
    subject_slot: "A",
    actors: [
      {
        slot: "A",
        character: "adt:character:palace-lady-01:1",
        body: "adt:body:young-f-slim:1",
        outfit: "adt:outfit:song-ruqun-01:1",
        pose: "adt:pose:stand-greeting:1",
        transform: { pos: [0, 0, -2.0], rot_y_deg: 0, scale: 1 },
      },
    ],
    camera: {
      gate: { sensor_mm: [36, 24], fit: "vertical_crop_9x16", effective_mm: [13.5, 24] },
      fps: 16,
      frames: 81,
      duration_s: 4.0,
      keyframes: [
        { frame: 0, t_s: 0, focal_mm: 35, pos: [0, 1.4, 0], look_at: [0, 1, -2], roll_deg: 0, easing: "linear" },
        { frame: 64, t_s: 4.0, focal_mm: 55, pos: [1, 1.4, 0], look_at: [0, 1, -2], roll_deg: 10, easing: "linear" },
      ],
    },
    safe_area: { subtitle_bottom: 0.18, ui_top: 0.08 },
  };
}

describe("@adt/studio-ui", () => {
  it("renders accessible shadcn studio primitives, icon dock tooltips, edge-dock panels & timeline", () => {
    expect(cn("px-2 text-sm", "px-4")).toBe("text-sm px-4");

    const shots: StoryboardShotItem[] = [
      { id: "shot_01", code: "S01", stage: makeDummyStage("shot_01", ["shot_02"]) },
      { id: "shot_02", code: "S02", stage: makeDummyStage("shot_02", []) },
    ];

    const html = renderToStaticMarkup(
      <Card>
        <FloatingPanel dockSide="left" title="1. 选角、换装与场景" subtitle="三级联动">
          <StudioDockToolbar label="通道工具栏">
            <DockIconButton label="白模预览" icon={<Box />} pressed />
            <Badge variant="success">可商用</Badge>
          </StudioDockToolbar>
          <StoryboardTimeline
            shots={shots}
            timelineIds={["shot_01", "shot_02"]}
            activeShotId="shot_01"
            isPlaying={false}
            playheadSec={1.5}
            onTogglePlay={() => {}}
            onResetPlayhead={() => {}}
            onSeekSec={() => {}}
            onUpdateClipDuration={() => {}}
            onDropShotToTimeline={() => {}}
            onReorderClip={() => {}}
            onRemoveClip={() => {}}
            onImportFromDag={() => {}}
            onClearTimeline={() => {}}
          />
        </FloatingPanel>
      </Card>,
    );

    expect(html).toContain("1. 选角、换装与场景");
    expect(html).toContain('role="toolbar"');
    expect(html).toContain('role="tooltip"');
    expect(html).toContain("白模预览");
    expect(html).toContain('data-testid="storyboard-timeline"');
    expect(html).toContain("no-scrollbar");
    expect(html).toContain("1.5s / 8.0s");
  });

  it("supports DAG skip-node linking, non-overlapping insert, duration 4k+1 adjust & sequence prompts", () => {
    let shots: StoryboardShotItem[] = [
      { id: "shot_01", code: "S01", position: { x: 40, y: 120 }, stage: makeDummyStage("shot_01", ["shot_02"]) },
      { id: "shot_02", code: "S02", position: { x: 335, y: 120 }, stage: makeDummyStage("shot_02", ["shot_03"]) },
      { id: "shot_03", code: "S03", position: { x: 630, y: 120 }, stage: makeDummyStage("shot_03", []) },
    ];

    // Skip-node parallel edge S01 -> S03 & cycle rejection S03 -> S01
    shots = connectShotEdge(shots, "shot_01", "shot_03");
    expect(shots[0].stage.next_shot_ids).toEqual(["shot_02", "shot_03"]);
    const cycleAttempt = connectShotEdge(shots, "shot_03", "shot_01");
    expect(cycleAttempt[2].stage.next_shot_ids).toEqual([]);

    // Disconnect edge
    shots = disconnectShotEdge(shots, "shot_01", "shot_03");
    expect(shots[0].stage.next_shot_ids).toEqual(["shot_02"]);

    // Insert node after S01 -> splices S01 -> S04 -> S02 -> S03 AND opens full 360px clearance cleanly
    const inserted = insertShotAfter(shots, "shot_01");
    expect(inserted.insertedId).toBe("shot_04");
    expect(inserted.shots.find((s) => s.id === "shot_01")?.stage.next_shot_ids).toEqual(["shot_04"]);
    expect(inserted.shots.find((s) => s.id === "shot_04")?.stage.next_shot_ids).toEqual(["shot_02"]);
    expect(inserted.shots.find((s) => s.id === "shot_04")?.position?.x).toBe(400);
    expect(inserted.shots.find((s) => s.id === "shot_02")?.position?.x).toBe(760);
    expect(getTopologicalShotOrder(inserted.shots)).toEqual(["shot_01", "shot_04", "shot_02", "shot_03"]);

    // Preserve secondary parallel branch & support vertical insert axis cleanly
    const branchedShots: StoryboardShotItem[] = [
      { id: "shot_01", code: "S01", position: { x: 40, y: 120 }, stage: makeDummyStage("shot_01", ["shot_02", "shot_03"]) },
      { id: "shot_02", code: "S02", position: { x: 40, y: 430 }, stage: makeDummyStage("shot_02", []) },
      { id: "shot_03", code: "S03", position: { x: 400, y: 120 }, stage: makeDummyStage("shot_03", []) },
    ];
    const verticalInsert = insertShotAfter(branchedShots, "shot_01");
    expect(verticalInsert.shots.find((s) => s.id === "shot_01")?.stage.next_shot_ids).toEqual(["shot_04", "shot_03"]);
    expect(verticalInsert.shots.find((s) => s.id === "shot_04")?.position).toEqual({ x: 40, y: 430 });
    expect(verticalInsert.shots.find((s) => s.id === "shot_02")?.position).toEqual({ x: 40, y: 740 });

    // Append to chain tail links onto tail node cleanly
    const appended = appendShotToChainTail(inserted.shots, makeDummyStage("tpl"));
    expect(appended.insertedId).toBe("shot_05");
    expect(appended.shots.find((s) => s.id === "shot_03")?.stage.next_shot_ids).toEqual(["shot_05"]);

    // Duration adjustment aligns frames to 4k+1 & scales keyframes
    const durUpdated = updateShotDuration(shots, "shot_01", 6.5);
    const s01Cam = durUpdated[0].stage.camera;
    expect(s01Cam.duration_s).toBe(6.5);
    expect((s01Cam.frames - 1) % 4).toBe(0);
    expect(s01Cam.keyframes[1].t_s).toBe(6.5);

    // Master sequence bilingual prompt builder
    const seqPrompt = compileSequenceBilingualPrompt(durUpdated, ["shot_01", "shot_02"], (s) => ({
      zh: `镜头 ${s.code} 中文`,
      en: `Shot ${s.code} EN`,
      shotSize: "MWS",
      focalMm: 35,
    }));
    expect(seqPrompt.clipCount).toBe(2);
    expect(seqPrompt.totalSec).toBe(10.5);
    expect(seqPrompt.zh).toContain("[S01 · 0.0s-6.5s · MWS 35mm]");
    expect(seqPrompt.en).toContain("[S02 · 6.5s-10.5s · MWS 35mm]");

    // Delete S04 & S02 -> bridges cleanly S01 -> S03 and prevents deleting last node
    const afterDel = deleteShotsFromDag(inserted.shots, new Set(["shot_04", "shot_02"]), true);
    expect(afterDel.shots.map((s) => s.id)).toEqual(["shot_01", "shot_03"]);
    expect(afterDel.shots[0].stage.next_shot_ids).toEqual(["shot_03"]);
    expect(deleteShotsFromDag(afterDel.shots, new Set(["shot_01", "shot_03"]), true).shots).toHaveLength(1);

    // Layout presets preserve selection bounding box center in-place & camera midpoint interpolation
    const displaced: StoryboardShotItem[] = [
      { ...afterDel.shots[0], position: { x: 400, y: 200 } },
      { ...afterDel.shots[1], position: { x: 900, y: 500 } },
    ];
    const centerBefore = {
      cx: (400 + (900 + 232)) / 2,
      cy: (200 + (500 + 204)) / 2,
    };
    const laidH = computeDagLayoutPositions(displaced, "horizontal");
    const minHX = Math.min(...laidH.map((s) => s.position!.x));
    const maxHX = Math.max(...laidH.map((s) => s.position!.x + 232));
    const minHY = Math.min(...laidH.map((s) => s.position!.y));
    const maxHY = Math.max(...laidH.map((s) => s.position!.y + 204));
    expect(Math.abs((minHX + maxHX) / 2 - centerBefore.cx)).toBeLessThanOrEqual(1);
    expect(Math.abs((minHY + maxHY) / 2 - centerBefore.cy)).toBeLessThanOrEqual(1);
    expect(laidH[1].position!.x).toBeGreaterThan(laidH[0].position!.x);

    const laidV = computeDagLayoutPositions(displaced, "vertical");
    expect(laidV[1].position!.y).toBeGreaterThan(laidV[0].position!.y);

    // Subset layout keeps unselected card stationary
    const threeCards: StoryboardShotItem[] = [
      { id: "shot_01", code: "S01", position: { x: 100, y: 100 }, stage: makeDummyStage("shot_01", ["shot_02"]) },
      { id: "shot_02", code: "S02", position: { x: 500, y: 100 }, stage: makeDummyStage("shot_02", []) },
      { id: "shot_03", code: "S03", position: { x: 1200, y: 900 }, stage: makeDummyStage("shot_03", []) },
    ];
    const laidSubset = computeDagLayoutPositions(threeCards, "vertical", new Set(["shot_01", "shot_02"]));
    expect(laidSubset[2].position).toEqual({ x: 1200, y: 900 });

    const mid = interpolateStageCamera(shots[0].stage, 2.0);
    expect(mid.camera.keyframes[0].focal_mm).toBe(45);
    expect(mid.camera.keyframes[0].pos[0]).toBe(0.5);
  });

  it("supports transition cycling, shot notes, multi-shot .adt.json round-trip, sequence export & Actor B UI", () => {
    let shots: StoryboardShotItem[] = [
      { id: "shot_01", code: "S01", stage: makeDummyStage("shot_01", ["shot_02"]) },
      { id: "shot_02", code: "S02", stage: makeDummyStage("shot_02", []) },
    ];

    shots = cycleShotTransition(shots, "shot_01");
    expect(shots[0].transitionLabel).toBe("dissolve");
    shots = cycleShotTransition(shots, "shot_01");
    expect(shots[0].transitionLabel).toBe("match_cut");
    shots = cycleShotTransition(shots, "shot_01");
    expect(shots[0].transitionLabel).toBe("cut");

    shots = updateShotNote(shots, "shot_02", "主角转身离场");
    expect(shots[1].note).toBe("主角转身离场");

    const projectJson = JSON.stringify(serializeStoryboardProject(shots, "shot_02", ["shot_01", "shot_02"]));
    const parsed = parseStoryboardProjectJson(projectJson, validateStage);
    expect(parsed.ok).toBe(true);
    expect(parsed.mode).toBe("project");
    expect(parsed.shots).toHaveLength(2);
    expect(parsed.activeShotId).toBe("shot_02");
    expect(parsed.shots?.[1].note).toBe("主角转身离场");

    const bundle = buildSequenceExportBundle(shots, ["shot_01", "shot_02"], { capsuleMode: false });
    expect(bundle.clip_count).toBe(2);
    expect(bundle.total_duration_s).toBe(8.0);
    expect(bundle.clips[0].depthBitDepth).toBe(16);
    expect(bundle.clips[0].aigcChunkJson).toContain("ContentProducer");
    expect(bundle.clips[0].aigcChunkJson).toContain("ProduceID");
    expect(bundle.combinedCameraTxt).toContain("# CLIP 1 S01");

    const actorControlsHtml = renderToStaticMarkup(
      <ActorBlockingControls
        stage={shots[0].stage}
        activeSlotIndex={0}
        onChangeSlotIndex={() => {}}
        onChangeStage={() => {}}
      />,
    );
    expect(actorControlsHtml).toContain("添加角色 B");
    expect(actorControlsHtml).toContain("A 横向位置 X");

    // 4 preset shot builders: inherit chain tail cleanly, reset camera, avoid overlap, detached branch
    const baseTail: StoryboardShotItem[] = [
      { id: "shot_01", code: "S01", position: { x: 40, y: 120 }, stage: makeDummyStage("shot_01", ["shot_02"]) },
      {
        id: "shot_02",
        code: "S02",
        position: { x: 335, y: 120 },
        stage: { ...makeDummyStage("shot_02", []), scene: { id: "adt:scene:warm-living:1", variant: "day_clear" } },
      },
    ];
    const tailCont = addShotWithPreset(baseTail, "continue_tail", { anchorShotId: "shot_01" });
    expect(tailCont.shouldSyncTimeline).toBe(true);
    expect(tailCont.shots[1].stage.next_shot_ids).toEqual(["shot_03"]);
    expect(tailCont.shots[2].stage.scene.id).toBe("adt:scene:warm-living:1");
    expect(tailCont.shots[2].stage.camera.keyframes).toHaveLength(1);

    const revClose = addShotWithPreset(tailCont.shots, "reverse_closeup", { anchorShotId: "shot_01" });
    expect(revClose.shots[3].note).toBe("正反打近景切镜");
    expect(revClose.shots[3].stage.camera.keyframes[0].focal_mm).toBe(65);

    const wideShot = addShotWithPreset(revClose.shots, "establishing_wide");
    expect(wideShot.shots[4].note).toBe("环境建立与气氛过渡");
    expect(wideShot.shots[4].stage.camera.keyframes[0].focal_mm).toBe(24);

    const blankDetached = addShotWithPreset(wideShot.shots, "blank_detached", {
      blankStageTemplate: baseTail[0].stage,
      viewportCenterFlow: { x: 450, y: 230 },
    });
    expect(blankDetached.shouldSyncTimeline).toBe(false);
    expect(blankDetached.shots[4].stage.next_shot_ids).toEqual([]);
    expect(blankDetached.shots[5].stage.next_shot_ids).toEqual([]);

    const twoActorStage: StagePayload = {
      ...shots[0].stage,
      actors: [
        shots[0].stage.actors[0],
        { ...shots[0].stage.actors[0], slot: "B", transform: { pos: [0.45, 0, -2.0], rot_y_deg: -18, scale: 1.0 } },
      ],
    };
    const drawerHtml = renderToStaticMarkup(
      <LeftAssetDrawer
        stage={twoActorStage}
        cards={[
          {
            adt_version: "0.2",
            id: "adt:character:test:1",
            short_code: "T1A2B3C",
            type: "character",
            tier: "free",
            title: { zh: "测试角色甲", en: "Test Char A" },
            tags: ["测试"],
            subject: { species: "human", age_band: "young", gender: "female", body_type: "standard", skeleton_family: "human_adult" },
            rating: { content_rating: "general", minor_safe: true, violence: "none" },
            files: [{ role: "image", format: "png", uri: "local://test.png" }],
            license: {
              spdx: "CC0-1.0",
              license_url: "https://creativecommons.org/publicdomain/zero/1.0/",
              source_url: "https://adt.zhongshengxiang.cn/test",
              authors: ["Test"],
              commercial: "allowed",
              conditions: [],
              redistribute: true,
              modification: "allowed",
              credit: "optional",
              ai_use: { as_reference: true, train: false },
              verified_by: "test",
              verified_at: "2026-11-28",
            },
            provenance: {
              origin: "self_rendered",
              ai_generated: false,
              content_id: "ADT-TEST-01",
              gb45438: { label_explicit: true, producer: "001101110000000000000000001", content_id: "ADT-TEST-01" },
            },
            qc: { status: "pass", reject_reason: null },
          },
          {
            adt_version: "0.2",
            id: "adt:body:test:1",
            short_code: "B1A2B3C",
            type: "body",
            tier: "free",
            title: { zh: "测试白模体型", en: "Test Body" },
            tags: ["白模"],
            subject: { species: "human", age_band: "young", gender: "female", body_type: "standard", skeleton_family: "human_adult" },
            rating: { content_rating: "general", minor_safe: true, violence: "none" },
            files: [{ role: "web_proxy_glb", format: "glb", uri: "local://body.glb" }],
            license: {
              spdx: "CC0-1.0",
              license_url: "https://creativecommons.org/publicdomain/zero/1.0/",
              source_url: "https://adt.zhongshengxiang.cn/test",
              authors: ["Test"],
              commercial: "allowed",
              conditions: [],
              redistribute: true,
              modification: "allowed",
              credit: "optional",
              ai_use: { as_reference: true, train: false },
              verified_by: "test",
              verified_at: "2026-11-28",
            },
            provenance: {
              origin: "self_rendered",
              ai_generated: false,
              content_id: "ADT-TEST-02",
              gb45438: { label_explicit: true, producer: "001101110000000000000000001", content_id: "ADT-TEST-02" },
            },
            qc: { status: "pass", reject_reason: null },
          },
        ]}
        assetsById={{}}
        characterBodyMap={{ "adt:character:test:1": "adt:body:test:1" }}
        activeSlotIndex={0}
        onChangeSlotIndex={() => {}}
        onChangeStage={() => {}}
        showTierFilter
      />,
    );
    expect(drawerHtml).toContain("选角");
    expect(drawerHtml).toContain("装扮");
    expect(drawerHtml).toContain("场景");
    expect(drawerHtml).toContain("授权过滤");
    expect(drawerHtml).toContain("测试白模体型");
    expect(drawerHtml).toContain("景别与视线主主体");

    const skillPack = buildSkillPackBundle(
      [
        {
          id: "shot_01",
          code: "S01",
          position: { x: 40, y: 120 },
          note: "开场对话",
          stage: makeDummyStage("shot_01", []),
        },
      ],
      ["shot_01"],
      [
        {
          adt_version: "0.2",
          id: "adt:character:xiaoman:1",
          short_code: "C7K2Q9A",
          type: "character",
          tier: "free",
          title: { zh: "小满", en: "Xiaoman" },
          tags: ["儿童"],
          subject: { species: "human", age_band: "child", gender: "female", body_type: "standard", skeleton_family: "human_child" },
          rating: { content_rating: "general", minor_safe: true, violence: "none" },
          files: [{ role: "image", format: "png", uri: "local://test.png" }],
          license: {
            spdx: "CC0-1.0",
            license_url: "https://creativecommons.org/publicdomain/zero/1.0/",
            source_url: "https://adt.zhongshengxiang.cn/test",
            authors: ["Test"],
            commercial: "allowed",
            conditions: [],
            redistribute: true,
            modification: "allowed",
            credit: "optional",
            ai_use: { as_reference: true, train: false },
            verified_by: "test",
            verified_at: "2026-11-28",
          },
          provenance: {
            origin: "self_rendered",
            ai_generated: false,
            content_id: "ADT-TEST-01",
            gb45438: { label_explicit: true, producer: "001101110000000000000000001", content_id: "ADT-TEST-01" },
          },
          qc: { status: "pass", reject_reason: null },
        },
      ],
      { skillName: "test-skill-zip" },
    );
    expect(skillPack.clipCount).toBe(1);
    expect(skillPack.zipBytes[0]).toBe(0x50); // 'P'
    expect(skillPack.zipBytes[1]).toBe(0x4b); // 'K'
    expect(skillPack.files["test-skill-zip/SKILL.md"]).toContain("LOCK-<ROLE>");
    expect(skillPack.files["test-skill-zip/SKILL.md"]).toContain("开场对话");
    expect(skillPack.files["test-skill-zip/catalog.csv"]).toContain("LOCK-C7K2Q9A");
    expect(skillPack.files["test-skill-zip/stages.json"]).not.toContain('"derived"');
    expect(skillPack.files["test-skill-zip/scripts/compile_shot.mjs"]).toContain("evaluateStage");

    expect(parseStoryboardProjectJson("null", validateStage).ok).toBe(false);
    expect(() => addShotWithPreset([], "blank_detached")).toThrow();

    const otio = JSON.parse(
      buildOtioTimelineJson(
        [{ id: "shot_01", code: "S01", position: { x: 40, y: 120 }, stage: makeDummyStage("shot_01", []) }],
        ["shot_01"],
        "unit-otio",
      ),
    ) as { OTIO_SCHEMA: string; tracks: { children: Array<{ children: Array<{ name: string }> }> } };
    expect(otio.OTIO_SCHEMA).toBe("Timeline.1");
    expect(otio.tracks.children[0].children[0].name).toBe("S01");

    const mcZip = buildMultiChannelControlZip(
      [{ id: "shot_01", code: "S01", position: { x: 40, y: 120 }, stage: makeDummyStage("shot_01", []) }],
      ["shot_01"],
      { projectTitle: "unit-5ch", capsuleMode: false },
    );
    expect(mcZip.zipBytes[0]).toBe(0x50);
    expect(mcZip.zipBytes[1]).toBe(0x4b);
    expect(mcZip.filePaths).toContain("unit-5ch/controls/S01/normal_scannet.png");
    expect(mcZip.filePaths).toContain("unit-5ch/timeline.otio");
  });
});
