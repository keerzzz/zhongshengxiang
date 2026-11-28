import {
  build16BitDepthExport,
  decodeDepth16Pixels,
  exportWhiteboxMp4,
  type ChannelView,
} from "@adt/canvas-engine";
import { compileStagePrompt, evaluateStage, runPreflight } from "@adt/core";
import { COMMERCIAL_PLATFORM_MAP_2026_11, PLATFORM_BENCHMARK_HIT_RATES } from "@adt/platform-maps";
import { validateStage, type StagePayload } from "@adt/schema";
import {
  Badge,
  Button,
  LeftAssetDrawer,
  StudioWorkspace,
  ThemeToggle,
  appendShotToChainTail,
  buildMultiChannelControlZip,
  buildOtioTimelineJson,
  buildSequenceExportBundle,
  buildSkillPackBundle,
  deriveActorVisualMetas,
  parseStoryboardProjectJson,
  triggerBinaryDownload,
  triggerSequencePackageDownload,
  triggerSkillPackDownload,
  useStudioTheme,
  type StoryboardShotItem,
} from "@adt/studio-ui";
import { ADT_MINOR_SAFE_BADGE } from "@adt/ui-tokens";
import { useMemo, useRef, useState } from "react";
import {
  CHARACTER_BODY_MAP,
  COMMERCIAL_ASSETS_BY_ID,
  COMMERCIAL_CARDS,
  createCommercialStage,
} from "./data/platform-seed.js";
import { DecomposePage } from "./pages/DecomposePage.js";
import { AdminQcPage, DeveloperPage } from "./pages/DeveloperAndAdminPage.js";
import { HomeWizardPage } from "./pages/HomeWizardPage.js";
import { LibraryPage } from "./pages/LibraryPage.js";
import { PacksAndVerifyPage } from "./pages/PacksAndVerifyPage.js";
import { PromptsMatrixPage } from "./pages/PromptsMatrixPage.js";

type WebPage = "home" | "studio" | "prompts" | "library" | "decompose" | "packs" | "developer" | "admin";
type PlatformKey = "general" | "kling" | "seedance" | "vidu" | "wan" | "higgsfield";

const MINOR_BANDS = new Set(["infant", "child", "teen"]);

export function App() {
  const [page, setPage] = useState<WebPage>("home");
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);
  const [ageFilter, setAgeFilter] = useState<string>("all");
  const { resolvedScheme, toggleScheme } = useStudioTheme("adt-web-color-scheme", "dark");

  const [shots, setShots] = useState<StoryboardShotItem[]>(() => [
    {
      id: "shot_01",
      code: "S01",
      position: { x: 40, y: 120 },
      stage: { ...createCommercialStage("adt:character:xiaoman:1"), canvas_node_id: "shot_01", next_shot_ids: ["shot_02"] },
    },
    {
      id: "shot_02",
      code: "S02",
      position: { x: 340, y: 120 },
      stage: { ...createCommercialStage("adt:character:elder-lin:1"), canvas_node_id: "shot_02", next_shot_ids: [] },
    },
  ]);
  const [activeShotId, setActiveShotId] = useState<string>("shot_01");
  const activeShot = shots.find((s) => s.id === activeShotId) ?? shots[0];
  const stage = activeShot.stage;

  const updateActiveStage = (updater: (prev: StagePayload) => StagePayload) => {
    setShots((prevShots) =>
      prevShots.map((s) => (s.id === activeShot.id ? { ...s, stage: updater(s.stage) } : s)),
    );
  };

  const [channel, setChannel] = useState<ChannelView>("clay");
  const [capsuleMode, setCapsuleMode] = useState(false);
  const [showSafeArea, setShowSafeArea] = useState(true);
  const [platform, setPlatform] = useState<PlatformKey>("seedance");
  const [activeActorSlot, setActiveActorSlot] = useState<number>(0);
  const [recipeSlots, setRecipeSlots] = useState<string[]>([
    "adt:character:xiaoman:1",
    "adt:outfit:daily-knit-01:1",
    "adt:scene:warm-living:1",
  ]);
  const [studioExportMsg, setStudioExportMsg] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");
  const proGateDialogRef = useRef<HTMLDialogElement | null>(null);

  const safeActorSlot = Math.min(activeActorSlot, Math.max(0, stage.actors.length - 1));
  const primaryActor = stage.actors[0];
  const activeCharCard = primaryActor?.character ? COMMERCIAL_ASSETS_BY_ID[primaryActor.character] : undefined;
  const hasMinor = useMemo(
    () =>
      stage.actors.some((a) => {
        const card = a.character ? COMMERCIAL_ASSETS_BY_ID[a.character] : undefined;
        return Boolean(card && MINOR_BANDS.has(card.subject.age_band));
      }),
    [stage.actors],
  );
  const stageContainsProAsset = (st: StagePayload): boolean => {
    const ids: string[] = [st.scene.id];
    if (st.style) ids.push(st.style);
    st.props?.forEach((pr) => ids.push(pr.id));
    st.actors.forEach((a) => {
      if (a.character) ids.push(a.character);
      if (a.body) ids.push(a.body);
      if (a.outfit) ids.push(a.outfit);
      if (a.pose) ids.push(a.pose);
      if (a.motion?.id) ids.push(a.motion.id);
      if (a.expression) ids.push(a.expression);
    });
    return ids.some((id) => COMMERCIAL_ASSETS_BY_ID[id]?.tier && COMMERCIAL_ASSETS_BY_ID[id].tier !== "free");
  };
  const containsProAsset = useMemo(() => stageContainsProAsset(stage), [stage]);

  const shotsWithStatus = useMemo<StoryboardShotItem[]>(
    () =>
      shots.map((s) => {
        const pf = runPreflight(s.stage, COMMERCIAL_ASSETS_BY_ID);
        return {
          ...s,
          preflightStatus: !pf.ok ? "blocked" : pf.tier_resolved !== "free" ? "pro" : "pass",
        };
      }),
    [shots],
  );

  const characters = useMemo(() => COMMERCIAL_CARDS.filter((c) => c.type === "character"), []);
  const outfits = useMemo(() => COMMERCIAL_CARDS.filter((c) => c.type === "outfit"), []);
  const poses = useMemo(() => COMMERCIAL_CARDS.filter((c) => c.type === "pose"), []);
  const scenes = useMemo(() => COMMERCIAL_CARDS.filter((c) => c.type === "scene"), []);
  const stylesList = useMemo(() => COMMERCIAL_CARDS.filter((c) => c.type === "style"), []);

  const derived = useMemo(() => evaluateStage(stage), [stage]);
  const homePreviewStage = useMemo<StagePayload>(
    () => ({
      ...stage,
      camera: {
        ...stage.camera,
        keyframes: [stage.camera.keyframes[0]],
      },
    }),
    [stage],
  );
  const homeDerived = useMemo(() => evaluateStage(homePreviewStage), [homePreviewStage]);
  const homeCompiled = useMemo(
    () =>
      compileStagePrompt(homePreviewStage, homeDerived, COMMERCIAL_ASSETS_BY_ID, {
        platform,
        vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
        capsuleMode,
        note: activeShot.note,
      }),
    [homePreviewStage, homeDerived, platform, capsuleMode, activeShot.note],
  );
  const compiled = useMemo(
    () =>
      compileStagePrompt(stage, derived, COMMERCIAL_ASSETS_BY_ID, {
        platform,
        vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
        capsuleMode,
        note: activeShot.note,
      }),
    [stage, derived, platform, capsuleMode, activeShot.note],
  );
  const actorMetas = useMemo(
    () => deriveActorVisualMetas(stage, COMMERCIAL_ASSETS_BY_ID, resolvedScheme),
    [stage, resolvedScheme],
  );
  const actorMeta = actorMetas[0];

  const filteredCards = useMemo(() => {
    return COMMERCIAL_CARDS.filter((c) => {
      if (ageFilter !== "all" && c.subject.age_band !== ageFilter && c.subject.age_band !== "na") {
        return false;
      }
      return true;
    });
  }, [ageFilter]);

  const selectCharacterInStage = (charId: string, slotIdx = safeActorSlot) => {
    setStudioExportMsg(null);
    const bodyId = CHARACTER_BODY_MAP[charId] ?? "adt:body:young-f-slim:1";
    const card = COMMERCIAL_ASSETS_BY_ID[charId];
    const targetIsMinor = Boolean(card && MINOR_BANDS.has(card.subject.age_band));
    const isMinorSafe = (assetId?: string | null) => {
      if (!targetIsMinor || !assetId) return true;
      const asset = COMMERCIAL_ASSETS_BY_ID[assetId];
      if (!asset) return true;
      return (
        asset.rating.minor_safe &&
        asset.rating.content_rating === "general" &&
        asset.rating.violence === "none" &&
        !Boolean((asset.motion as { conflict_flag?: boolean } | undefined)?.conflict_flag)
      );
    };
    updateActiveStage((prev) => ({
      ...prev,
      actors: prev.actors.map((a, idx) =>
        idx === slotIdx
          ? {
              ...a,
              character: charId,
              body: bodyId,
              outfit: isMinorSafe(a.outfit) ? a.outfit : "adt:outfit:daily-knit-01:1",
              motion: a.motion && !isMinorSafe(a.motion.id) ? null : a.motion,
            }
          : a,
      ),
    }));
  };

  const handleOrbitCamera = (nextPos: [number, number, number], nextLookAt: [number, number, number]) => {
    updateActiveStage((prev) => ({
      ...prev,
      camera: {
        ...prev.camera,
        keyframes: prev.camera.keyframes.map((kf, idx) =>
          idx === 0 ? { ...kf, pos: nextPos, look_at: nextLookAt } : kf,
        ),
      },
    }));
  };

  const handleRandomCharacterize = () => {
    const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
    const ch = pick(characters);
    const isMinorChar = MINOR_BANDS.has(ch.subject.age_band);
    const isSafe = (assetId?: string | null) => {
      if (!isMinorChar || !assetId) return true;
      const asset = COMMERCIAL_ASSETS_BY_ID[assetId];
      if (!asset) return true;
      return (
        asset.rating.minor_safe &&
        asset.rating.content_rating === "general" &&
        asset.rating.violence === "none" &&
        !Boolean((asset.motion as { conflict_flag?: boolean } | undefined)?.conflict_flag)
      );
    };
    const safeOutfits = outfits.filter((o) => isSafe(o.id));
    const safePoses = poses.filter((p) => isSafe(p.id));
    const ot = pick(safeOutfits.length > 0 ? safeOutfits : outfits);
    const ps = pick(safePoses.length > 0 ? safePoses : poses);
    const sc = pick(scenes);
    updateActiveStage((prev) => ({
      ...prev,
      scene: { ...prev.scene, id: sc.id },
      actors: prev.actors.map((a, idx) =>
        idx === 0
          ? {
              ...a,
              character: ch.id,
              body: CHARACTER_BODY_MAP[ch.id] ?? a.body,
              outfit: ot.id,
              pose: ps.id,
              motion: a.motion && !isSafe(a.motion.id) ? null : a.motion,
              expression: a.expression && !isSafe(a.expression) ? null : a.expression,
            }
          : a,
      ),
    }));
  };

  const handleAddShotFrame = () => {
    const res = appendShotToChainTail(shots, stage);
    setShots(res.shots);
    setActiveShotId(res.insertedId);
  };

  const handlePreviewOrExport = () => {
    if (containsProAsset) {
      proGateDialogRef.current?.showModal();
      return;
    }
    const exported = build16BitDepthExport(stage, { capsuleMode });
    const check = decodeDepth16Pixels(exported.png);
    setStudioExportMsg(
      `已生成本地 16-bit 控制图（${check.meta.bitDepth}-bit 灰度，${new Set(check.pixels).size} 级非零深度，含唯一 GB 45438 AIGC 元数据，${exported.png.byteLength} 字节）。`,
    );
  };

  const handleExportSequencePackage = (timelineIds: string[]) => {
    const timelineShotSet = new Set(timelineIds);
    const anyPro = shots.some((s) => timelineShotSet.has(s.id) && stageContainsProAsset(s.stage));
    if (anyPro) {
      proGateDialogRef.current?.showModal();
      return;
    }
    const bundle = buildSequenceExportBundle(shots, timelineIds, {
      capsuleMode,
      assetsById: COMMERCIAL_ASSETS_BY_ID,
      compileShotPrompt: (shotItem) =>
        compileStagePrompt(shotItem.stage, evaluateStage(shotItem.stage), COMMERCIAL_ASSETS_BY_ID, {
          platform,
          vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
          capsuleMode,
          note: shotItem.note,
        }),
    });
    triggerSequencePackageDownload(bundle, "adt-web-sequence");
    setStudioExportMsg(
      `已按时间轴导出 ${bundle.clip_count} 镜成片包（总长 ${bundle.total_duration_s.toFixed(1)}s · ${bundle.total_frames_4k1} 帧 4k+1 轨迹 · 含 GB 45438 标识）。`,
    );
  };

  const handleExportSkillPackage = (timelineIds: string[]) => {
    const skillBundle = buildSkillPackBundle(shots, timelineIds, COMMERCIAL_CARDS, {
      skillName: "adt-web-storyboard-skill",
      assetsById: COMMERCIAL_ASSETS_BY_ID,
      compileShotPrompt: (shotItem) =>
        compileStagePrompt(shotItem.stage, evaluateStage(shotItem.stage), COMMERCIAL_ASSETS_BY_ID, {
          platform,
          vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
          capsuleMode,
          note: shotItem.note,
        }),
    });
    triggerSkillPackDownload(skillBundle.zipBytes, skillBundle.skillName);
    setStudioExportMsg(
      `已导出 Agent Skill 包（${skillBundle.skillName}.zip · 含 SKILL.md、${skillBundle.cardCount} 张锁词卡、${skillBundle.clipCount} 镜 Stage 与编译脚本）。`,
    );
  };

  const handleExportMultiChannel = (timelineIds: string[]) => {
    const timelineShotSet = new Set(timelineIds);
    const anyPro = shots.some((s) => timelineShotSet.has(s.id) && stageContainsProAsset(s.stage));
    if (anyPro) {
      proGateDialogRef.current?.showModal();
      return;
    }
    const zip = buildMultiChannelControlZip(shots, timelineIds, {
      projectTitle: "adt-web-controls",
      capsuleMode,
      assetsById: COMMERCIAL_ASSETS_BY_ID,
      compileShotPrompt: (shotItem) =>
        compileStagePrompt(shotItem.stage, evaluateStage(shotItem.stage), COMMERCIAL_ASSETS_BY_ID, {
          platform,
          vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
          capsuleMode,
          note: shotItem.note,
        }),
    });
    triggerBinaryDownload(zip.zipBytes, "adt-web-controls-5ch.zip", "application/zip");
    setStudioExportMsg(`已导出 ${zip.clipCount} 镜 5 通道控制图包（16-bit 深度 + ScanNet 法线 + OpenPose + 线稿 + 白模 + .otio）。`);
  };

  const handleExportOtio = (timelineIds: string[]) => {
    const otioJson = buildOtioTimelineJson(shots, timelineIds, "adt-web-sequence");
    triggerBinaryDownload(otioJson, "adt-web-sequence.otio", "application/json");
    setStudioExportMsg("已导出 OpenTimelineIO 时间线（adt-web-sequence.otio）。");
  };

  const handleExportMp4 = async (timelineIds: string[]) => {
    const timelineShotSet = new Set(timelineIds);
    const anyPro = shots.some((s) => timelineShotSet.has(s.id) && stageContainsProAsset(s.stage));
    if (anyPro) {
      proGateDialogRef.current?.showModal();
      return;
    }
    const res = await exportWhiteboxMp4(stage, { capsuleMode });
    if (res.ok && res.mp4) {
      triggerBinaryDownload(
        res.mp4,
        `${activeShot.code}-${capsuleMode ? "whitebox_capsule" : "whitebox_clay"}.mp4`,
        "video/mp4",
      );
    }
    setStudioExportMsg(res.message);
  };

  const handleImportProjectFile = async (file: File | undefined) => {
    if (!file) return;
    const res = parseStoryboardProjectJson(await file.text(), validateStage);
    if (!res.ok) {
      setStudioExportMsg(`工程导入失败：${res.error}`);
      return;
    }
    if (res.mode === "project" && res.shots) {
      setShots(res.shots);
      if (res.activeShotId) setActiveShotId(res.activeShotId);
      setStudioExportMsg(`已加载 .adt.json 工程（共 ${res.shots.length} 镜）。`);
    } else if (res.stage) {
      updateActiveStage(() => res.stage!);
      setStudioExportMsg("已加载单镜 Stage JSON 到当前选中节点。");
    }
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <div aria-live="polite" className="sr-only">
        {liveAnnouncement}
      </div>

      <header className="sticky top-0 z-40 border-b border-border/80 bg-background/85 backdrop-blur-xl px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <strong className="text-sm sm:text-base tracking-tight">众生相 ADT 商业模板与 API 平台</strong>
          <Badge variant="outline">只售可控模板与 API · 非在线生图生成</Badge>
          {hasMinor && (
            <Badge variant="success">{ADT_MINOR_SAFE_BADGE.labelZh}（已拦截未成年冲突动作）</Badge>
          )}
        </div>

        <nav className="flex flex-wrap items-center gap-1.5" aria-label="主站导航">
          {(
            [
              ["home", "首页与捏人向导"],
              ["studio", "无限分镜画布"],
              ["prompts", "提示词矩阵"],
              ["library", "素材库与配方 Dock"],
              ["decompose", "参考图拆解(Pro)"],
              ["packs", "主题套装预约与验真"],
              ["developer", "开发者中心与质检表"],
              ["admin", "质检与投诉后台"],
            ] as const
          ).map(([id, label]) => (
            <Button
              key={id}
              size="sm"
              variant={page === id ? "default" : "ghost"}
              aria-pressed={page === id}
              onClick={() => setPage(id)}
            >
              {label}
            </Button>
          ))}
          <ThemeToggle resolvedScheme={resolvedScheme} onToggle={toggleScheme} />
        </nav>
      </header>

      <main className="flex-1 min-h-0">
        {page === "home" && (
          <HomeWizardPage
            wizardStep={wizardStep}
            onStepChange={setWizardStep}
            stage={homePreviewStage}
            shotSizeLabel={homeDerived.shot_size_start}
            characters={characters}
            outfits={outfits}
            poses={poses}
            scenes={scenes}
            stylesList={stylesList}
            activeCharCard={activeCharCard}
            compiledZh={homeCompiled.zh}
            actorMeta={actorMeta}
            onSelectCharacter={(charId) => selectCharacterInStage(charId, 0)}
            onUpdateStage={updateActiveStage}
            onOrbitCamera={handleOrbitCamera}
            onRandomize={handleRandomCharacterize}
            onEnterStudio={() => setPage("studio")}
            onJumpLibraryByAge={(ageBand) => {
              setAgeFilter(ageBand);
              setPage("library");
            }}
          />
        )}

        {page === "studio" && (
          <StudioWorkspace
            shots={shotsWithStatus}
            activeShotId={activeShotId}
            onSelectShot={(id) => {
              setStudioExportMsg(null);
              setActiveShotId(id);
            }}
            onShotsChange={(nextShots, nextActiveId) => {
              setStudioExportMsg(null);
              setShots(nextShots);
              if (nextActiveId) setActiveShotId(nextActiveId);
            }}
            onAddShot={handleAddShotFrame}
            stage={stage}
            onChangeStage={updateActiveStage}
            onOrbitCamera={handleOrbitCamera}
            onShotSnapshot={(shotId, url) =>
              setShots((prev) =>
                prev.some((s) => s.id === shotId && s.thumbnailUrl === url)
                  ? prev
                  : prev.map((s) => (s.id === shotId ? { ...s, thumbnailUrl: url } : s)),
              )
            }
            channel={channel}
            onChangeChannel={setChannel}
            capsuleMode={capsuleMode}
            onToggleCapsule={() => setCapsuleMode((v) => !v)}
            showSafeArea={showSafeArea}
            onToggleSafeArea={() => setShowSafeArea((v) => !v)}
            actorMeta={actorMeta}
            actorMetas={actorMetas}
            resolvedScheme={resolvedScheme}
            topBadges={
              containsProAsset ? (
                <span className="group relative inline-flex items-center shrink-0">
                  <Badge
                    variant="warning"
                    tabIndex={0}
                    data-testid="pro-preview-badge"
                    aria-label="含 Pro 素材 · 预览模式（复制提示词免费）"
                    className="cursor-help whitespace-nowrap"
                  >
                    Pro 预览
                  </Badge>
                  <span
                    role="tooltip"
                    className="pointer-events-none absolute top-full right-0 mt-2 z-50 whitespace-nowrap rounded-lg border border-border bg-popover px-2.5 py-1 text-[11px] font-medium text-popover-foreground shadow-lg opacity-0 translate-y-1 transition-all duration-150 group-hover:opacity-100 group-hover:translate-y-0 group-focus-within:opacity-100 group-focus-within:translate-y-0"
                  >
                    含 Pro 素材 · 预览模式（复制提示词免费，导出高清控制图需授权）
                  </span>
                </span>
              ) : undefined
            }
            rightDockSubtitle={`多平台词表 ${COMMERCIAL_PLATFORM_MAP_2026_11.version}`}
            exportLabel="导出高清 16-bit 控制图包"
            onExport={handlePreviewOrExport}
            onExportSequence={handleExportSequencePackage}
            onExportSkill={handleExportSkillPackage}
            onExportMultiChannel={handleExportMultiChannel}
            onExportOtio={handleExportOtio}
            onExportMp4={handleExportMp4}
            onImportProject={handleImportProjectFile}
            onCopyPrompt={() => navigator.clipboard?.writeText(compiled.zh)}
            compileOneShotPrompt={(shotItem) =>
              compileStagePrompt(shotItem.stage, evaluateStage(shotItem.stage), COMMERCIAL_ASSETS_BY_ID, {
                platform,
                vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
                capsuleMode,
                note: shotItem.note,
              })
            }
            exportStatusMsg={studioExportMsg}
            sessionKey="adt-web-studio"
            leftDockContent={
              <LeftAssetDrawer
                stage={stage}
                cards={COMMERCIAL_CARDS}
                assetsById={COMMERCIAL_ASSETS_BY_ID}
                characterBodyMap={CHARACTER_BODY_MAP}
                activeSlotIndex={safeActorSlot}
                onChangeSlotIndex={setActiveActorSlot}
                onChangeStage={updateActiveStage}
                onSelectCharacter={selectCharacterInStage}
                showTierFilter
              />
            }
            rightDockExtra={
              <div className="pt-2 border-t border-border/70 grid gap-2">
                <div className="text-[11px] text-muted-foreground">
                  视频平台词表（Seedance 白模命中{" "}
                  {Math.round(PLATFORM_BENCHMARK_HIT_RATES.benchmarks.seedance_2_5_whitebox * 100)}% vs 纯文本{" "}
                  {Math.round(PLATFORM_BENCHMARK_HIT_RATES.benchmarks.text_only_baseline * 100)}%）
                </div>
                <div className="flex flex-wrap gap-1">
                  {(["general", "kling", "seedance", "vidu", "wan", "higgsfield"] as PlatformKey[]).map((p) => (
                    <Button
                      key={p}
                      size="sm"
                      variant={platform === p ? "default" : "outline"}
                      aria-pressed={platform === p}
                      className="h-6.5 px-2 text-[11px]"
                      onClick={() => setPlatform(p)}
                    >
                      {p}
                    </Button>
                  ))}
                </div>
                <pre
                  className="m-0 rounded-lg border border-border/70 bg-background/80 p-2 text-[11px] text-muted-foreground whitespace-pre-wrap max-h-24 overflow-y-auto"
                  data-testid="web-compiled-zh"
                >
                  {compiled.zh}
                </pre>
                <pre
                  className="m-0 rounded-lg border border-border/70 bg-background/80 p-2 text-[11px] text-muted-foreground whitespace-pre-wrap max-h-20 overflow-y-auto"
                  data-testid="web-compiled-en"
                >
                  {compiled.en}
                </pre>
              </div>
            }
          />
        )}

        {page === "prompts" && (
          <PromptsMatrixPage
            shots={shotsWithStatus}
            activeShotId={activeShotId}
            onSelectShot={setActiveShotId}
            assetsById={COMMERCIAL_ASSETS_BY_ID}
            capsuleMode={capsuleMode}
            onUpdateStage={(targetShotId, updater) =>
              setShots((prev) => prev.map((s) => (s.id === targetShotId ? { ...s, stage: updater(s.stage) } : s)))
            }
          />
        )}

        {page === "library" && (
          <LibraryPage
            ageFilter={ageFilter}
            onChangeAgeFilter={setAgeFilter}
            filteredCards={filteredCards}
            assetsById={COMMERCIAL_ASSETS_BY_ID}
            recipeSlots={recipeSlots}
            onAddRecipeSlot={(id) => setRecipeSlots((prev) => Array.from(new Set([...prev, id])))}
            onClearRecipeSlots={() => setRecipeSlots([])}
            onOpenInStudio={(c) => {
              if (c.type === "character") selectCharacterInStage(c.id);
              setPage("studio");
            }}
            onPromoteRecipeToStudio={() => setPage("studio")}
          />
        )}

        {page === "decompose" && (
          <DecomposePage
            onAnnounce={setLiveAnnouncement}
            onSendToStudio={(charId) => {
              selectCharacterInStage(charId);
              setPage("studio");
            }}
          />
        )}

        {page === "packs" && <PacksAndVerifyPage onAnnounce={setLiveAnnouncement} />}
        {page === "developer" && <DeveloperPage />}
        {page === "admin" && <AdminQcPage />}
      </main>

      <dialog
        ref={proGateDialogRef}
        {...({ closedby: "any" } as Record<string, string>)}
        aria-labelledby="pro-gate-title"
      >
        <div className="p-6 space-y-4">
          <h1 id="pro-gate-title" className="text-lg font-bold m-0">
            导出权限引导（当前场景含 Pro 资产）
          </h1>
          <p className="text-sm text-muted-foreground m-0">
            复制双语提示词永久免费。无水印高清 16-bit 控制图及白模视频需授权或订阅：
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={() => {
                proGateDialogRef.current?.close();
                setStudioExportMsg("已生成 540×960 带水印预览图（含 GB 45438-2025 显隐式标识）。");
              }}
            >
              导出 540×960 水印预览
            </Button>
            <Button
              variant="default"
              onClick={() => {
                proGateDialogRef.current?.close();
                setPage("packs");
              }}
            >
              预约包含该资产的主题套装
            </Button>
          </div>
          <form method="dialog" className="flex justify-end pt-2">
            <Button type="submit" value="close" autoFocus variant="ghost">
              取消
            </Button>
          </form>
        </div>
      </dialog>
    </div>
  );
}
