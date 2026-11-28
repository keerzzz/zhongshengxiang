import { decodeDepth16Pixels, exportWhiteboxMp4, type ChannelView } from "@adt/canvas-engine";
import { compileStagePrompt, evaluateStage, exportRealEstate10k, runPreflight } from "@adt/core";
import { type AdtCardEnvelope, type StagePayload, validateStage } from "@adt/schema";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  LeftAssetDrawer,
  StudioWorkspace,
  ThemeToggle,
  appendShotToChainTail,
  buildMultiChannelControlZip,
  buildOtioTimelineJson,
  buildSkillPackBundle,
  deriveActorVisualMetas,
  parseStoryboardProjectJson,
  serializeStoryboardProject,
  triggerBinaryDownload,
  triggerSkillPackDownload,
  useStudioTheme,
  type StoryboardShotItem,
} from "@adt/studio-ui";
import { ADT_COMMERCIAL_BADGES, ADT_MINOR_SAFE_BADGE, ADT_TIER_BADGES } from "@adt/ui-tokens";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ASSETS_BY_ID,
  CHARACTER_BODY_MAP,
  OFFLINE_CARDS,
  createInitialStage,
} from "./data/free-v1-minimal.js";
import { build16BitDepthExport } from "./render/preview-channels.js";

type LiteTab = "wizard" | "studio" | "prompts";

const MINOR_BANDS = new Set(["infant", "child", "teen"]);
const MAX_LITE_KEYFRAMES = 3;

function isMinorSafeCandidate(card: AdtCardEnvelope, hasMinorActor: boolean): boolean {
  if (!hasMinorActor) return true;
  const conflict = Boolean((card.motion as { conflict_flag?: boolean } | undefined)?.conflict_flag);
  return card.rating.minor_safe && card.rating.content_rating === "general" && card.rating.violence === "none" && !conflict;
}

export function App() {
  const [activeTab, setActiveTab] = useState<LiteTab>("studio");
  const { themePref, resolvedScheme, setTheme, toggleScheme } = useStudioTheme("adt-canvas-lite-color-scheme", "dark");

  const [shots, setShots] = useState<StoryboardShotItem[]>(() => [
    {
      id: "shot_01",
      code: "S01",
      position: { x: 40, y: 120 },
      stage: { ...createInitialStage("adt:character:xiaoman:1"), canvas_node_id: "shot_01", next_shot_ids: [] },
    },
  ]);
  const [activeShotId, setActiveShotId] = useState<string>("shot_01");
  const activeShot = shots.find((s) => s.id === activeShotId) ?? shots[0];
  const stage = activeShot.stage;

  const updateActiveStage = (updater: (prev: StagePayload) => StagePayload) => {
    setShots((prev) => prev.map((s) => (s.id === activeShot.id ? { ...s, stage: updater(s.stage) } : s)));
  };

  const [channel, setChannel] = useState<ChannelView>("clay");
  const [capsuleMode, setCapsuleMode] = useState(false);
  const [showSafeArea, setShowSafeArea] = useState(true);
  const [activeActorSlot, setActiveActorSlot] = useState<number>(0);
  const [importError, setImportError] = useState<string | null>(null);
  const [skillToast, setSkillToast] = useState<string | null>(null);
  const [exportReport, setExportReport] = useState<{
    byteLength: number;
    bitDepth: number;
    aigcJson: string;
    uniqueGrayValues: number;
    trajectoryLines: number;
    downloadUrl: string;
  } | null>(null);

  const exportDialogRef = useRef<HTMLDialogElement | null>(null);
  const settingsDialogRef = useRef<HTMLDialogElement | null>(null);

  // Progressive closedby="any" light-dismiss fallback for browsers without native closedBy
  useEffect(() => {
    const dialogs = [exportDialogRef.current, settingsDialogRef.current].filter(
      (d): d is HTMLDialogElement => Boolean(d),
    );
    if ("closedBy" in HTMLDialogElement.prototype || dialogs.length === 0) return;

    const cleanups = dialogs.map((dialog) => {
      const outside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      let pressedOutside = false;
      const onDown = (e: PointerEvent) => {
        pressedOutside = outside(e);
      };
      const onUp = (e: PointerEvent) => {
        if (pressedOutside && outside(e)) dialog.close();
      };
      dialog.addEventListener("pointerdown", onDown);
      dialog.addEventListener("pointerup", onUp);
      return () => {
        dialog.removeEventListener("pointerdown", onDown);
        dialog.removeEventListener("pointerup", onUp);
      };
    });
    return () => cleanups.forEach((fn) => fn());
  }, []);

  const safeActorSlot = Math.min(activeActorSlot, Math.max(0, stage.actors.length - 1));
  const primaryActor = stage.actors[0];
  const hasMinor = useMemo(
    () =>
      stage.actors.some((a) => {
        const c = a.character ? ASSETS_BY_ID[a.character] : undefined;
        return Boolean(c && MINOR_BANDS.has(c.subject.age_band));
      }),
    [stage.actors],
  );

  const shotsWithStatus = useMemo<StoryboardShotItem[]>(
    () =>
      shots.map((s) => {
        const pf = runPreflight(s.stage, ASSETS_BY_ID);
        return {
          ...s,
          preflightStatus: !pf.ok ? "blocked" : pf.tier_resolved !== "free" ? "pro" : "pass",
        };
      }),
    [shots],
  );

  const preflight = useMemo(() => runPreflight(stage, ASSETS_BY_ID), [stage]);
  const derived = useMemo(() => evaluateStage(stage), [stage]);
  const compiledPrompt = useMemo(
    () =>
      compileStagePrompt(stage, derived, ASSETS_BY_ID, {
        platform: "general",
        capsuleMode,
        note: activeShot.note,
      }),
    [stage, derived, capsuleMode, activeShot.note],
  );
  const actorMetas = useMemo(
    () => deriveActorVisualMetas(stage, ASSETS_BY_ID, resolvedScheme),
    [stage, resolvedScheme],
  );
  const actorMeta = actorMetas[0];

  const characters = useMemo(() => OFFLINE_CARDS.filter((c) => c.type === "character"), []);

  const selectCharacter = (charId: string, slotIdx = safeActorSlot) => {
    const bodyId = CHARACTER_BODY_MAP[charId] ?? "adt:body:child-f-standard:1";
    const card = ASSETS_BY_ID[charId];
    const targetIsMinor = Boolean(card && MINOR_BANDS.has(card.subject.age_band));
    updateActiveStage((prev) => {
      const stageHasMinor =
        targetIsMinor ||
        prev.actors.some((a, idx) => {
          if (idx === slotIdx) return false;
          const c = a.character ? ASSETS_BY_ID[a.character] : undefined;
          return Boolean(c && MINOR_BANDS.has(c.subject.age_band));
        });
      const sanitizeActor = (a: StagePayload["actors"][number]) => {
        const curOutfit = a.outfit ? ASSETS_BY_ID[a.outfit] : undefined;
        const curPose = a.pose ? ASSETS_BY_ID[a.pose] : undefined;
        const curMotion = a.motion?.id ? ASSETS_BY_ID[a.motion.id] : undefined;
        const curExpr = a.expression ? ASSETS_BY_ID[a.expression] : undefined;
        return {
          ...a,
          outfit: curOutfit && isMinorSafeCandidate(curOutfit, stageHasMinor) ? curOutfit.id : "adt:outfit:daily-sweater-01:1",
          pose: curPose && isMinorSafeCandidate(curPose, stageHasMinor) ? curPose.id : "adt:pose:standing-idle:1",
          motion: curMotion && !isMinorSafeCandidate(curMotion, stageHasMinor) ? null : a.motion,
          expression: curExpr && !isMinorSafeCandidate(curExpr, stageHasMinor) ? null : a.expression,
        };
      };
      return {
        ...prev,
        actors: prev.actors.map((a, idx) =>
          sanitizeActor(idx === slotIdx ? { ...a, character: charId, body: bodyId } : a),
        ),
      };
    });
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

  const handleAddKeyframe = () => {
    updateActiveStage((prev) => {
      if (prev.camera.keyframes.length >= MAX_LITE_KEYFRAMES) return prev;
      const last = prev.camera.keyframes[prev.camera.keyframes.length - 1];
      const nextFrame = Math.min(80, last.frame === 80 ? 40 : last.frame + 20);
      const nextList = [
        ...prev.camera.keyframes,
        { ...last, frame: nextFrame, t_s: Number((nextFrame / prev.camera.fps).toFixed(2)) },
      ].sort((a, b) => a.frame - b.frame);
      return { ...prev, camera: { ...prev.camera, keyframes: nextList } };
    });
  };

  const handleAddShot = () => {
    const res = appendShotToChainTail(shots, stage);
    setShots(res.shots);
    setActiveShotId(res.insertedId);
  };

  const handleOpen16BitExport = () => {
    if (!preflight.ok) {
      setImportError("合规预检未通过，禁止导出 16-bit 控制图");
      return;
    }
    setImportError(null);
    const exported = build16BitDepthExport(stage, { capsuleMode });
    const readback = decodeDepth16Pixels(exported.png);
    const traj = exportRealEstate10k(stage.camera, { target: "wan_fun" }).split("\n");
    const blob = new Blob([new Uint8Array(exported.png)], { type: "image/png" });
    const url = URL.createObjectURL(blob);
    setExportReport({
      byteLength: exported.png.byteLength,
      bitDepth: readback.meta.bitDepth,
      aigcJson: readback.meta.aigcChunks[0] ?? "",
      uniqueGrayValues: new Set(readback.pixels).size,
      trajectoryLines: traj.length - 1,
      downloadUrl: url,
    });
    exportDialogRef.current?.showModal();
  };

  useEffect(() => {
    return () => {
      if (exportReport?.downloadUrl) URL.revokeObjectURL(exportReport.downloadUrl);
    };
  }, [exportReport?.downloadUrl]);

  const handleExportProjectJson = (timelineIds?: string[]) => {
    const payload = serializeStoryboardProject(
      shots,
      activeShotId,
      timelineIds ?? shots.map((s) => s.id),
    );
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `canvas-lite-${shots.length}shots.adt.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleExportSkillPackage = (timelineIds: string[]) => {
    setImportError(null);
    const skillBundle = buildSkillPackBundle(shots, timelineIds, OFFLINE_CARDS, {
      skillName: "adt-canvas-lite-skill",
      assetsById: ASSETS_BY_ID,
      compileShotPrompt: (shotItem) =>
        compileStagePrompt(shotItem.stage, evaluateStage(shotItem.stage), ASSETS_BY_ID, {
          platform: "general",
          capsuleMode,
          note: shotItem.note,
        }),
    });
    triggerSkillPackDownload(skillBundle.zipBytes, skillBundle.skillName);
    setSkillToast(
      `已导出 Agent Skill 包（${skillBundle.skillName}.zip · 含 SKILL.md、${skillBundle.cardCount} 张锁词卡、${skillBundle.clipCount} 镜 Stage 与编译脚本）。`,
    );
  };

  const handleExportMultiChannel = (timelineIds: string[]) => {
    if (!preflight.ok) {
      setImportError("合规预检未通过，禁止导出 5 通道控制图包");
      return;
    }
    setImportError(null);
    const zip = buildMultiChannelControlZip(shots, timelineIds, {
      projectTitle: "adt-canvas-lite-controls",
      capsuleMode,
      assetsById: ASSETS_BY_ID,
      compileShotPrompt: (shotItem) =>
        compileStagePrompt(shotItem.stage, evaluateStage(shotItem.stage), ASSETS_BY_ID, {
          platform: "general",
          capsuleMode,
          note: shotItem.note,
        }),
    });
    triggerBinaryDownload(zip.zipBytes, "adt-canvas-lite-5ch.zip", "application/zip");
    setSkillToast(`已导出 ${zip.clipCount} 镜 5 通道控制图包（16-bit 深度 + ScanNet 法线 + OpenPose + 线稿 + 白模 + .otio）。`);
  };

  const handleExportOtio = (timelineIds: string[]) => {
    const otioJson = buildOtioTimelineJson(shots, timelineIds, "adt-canvas-lite-sequence");
    triggerBinaryDownload(otioJson, "adt-canvas-lite-sequence.otio", "application/json");
    setSkillToast("已导出 OpenTimelineIO 时间线（adt-canvas-lite-sequence.otio）。");
  };

  const handleExportMp4 = async (timelineIds: string[]) => {
    if (!preflight.ok) {
      setImportError("合规预检未通过，禁止导出白模 MP4");
      return;
    }
    setImportError(null);
    const targetShot = shots.find((s) => s.id === (timelineIds[0] ?? activeShotId)) ?? shots[0];
    const res = await exportWhiteboxMp4(targetShot?.stage ?? stage, { capsuleMode });
    if (res.ok && res.mp4) {
      triggerBinaryDownload(
        res.mp4,
        `${targetShot?.code ?? "S01"}-${capsuleMode ? "whitebox_capsule" : "whitebox_clay"}.mp4`,
        "video/mp4",
      );
    }
    setSkillToast(res.message);
  };

  const handleImportProjectJson = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    setSkillToast(null);
    const res = parseStoryboardProjectJson(await file.text(), validateStage);
    if (!res.ok) {
      setImportError(res.error ?? "无效 JSON 文件");
      return;
    }
    if (res.mode === "project" && res.shots) {
      setShots(res.shots);
      if (res.activeShotId) setActiveShotId(res.activeShotId);
    } else if (res.stage) {
      updateActiveStage(() => res.stage!);
    }
  };

  const freeBadge = ADT_TIER_BADGES.free;
  const licBadge = ADT_COMMERCIAL_BADGES[preflight.license_resolved.commercial];

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col">
      <header className="sticky top-0 z-40 border-b border-border/80 bg-background/85 backdrop-blur-xl px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm sm:text-base font-bold tracking-tight">众生相 ADT Canvas Lite</span>
          <Badge variant="success">{freeBadge.labelZh} · 离线开源版</Badge>
          {hasMinor && (
            <Badge variant="success" data-testid="minor-safe-pill">
              {ADT_MINOR_SAFE_BADGE.labelZh}（已隐藏冲突项）
            </Badge>
          )}
        </div>

        <nav className="flex flex-wrap items-center gap-1.5" aria-label="工作台视图切换">
          <Button
            size="sm"
            variant={activeTab === "wizard" ? "default" : "ghost"}
            aria-pressed={activeTab === "wizard"}
            onClick={() => setActiveTab("wizard")}
          >
            快速捏人向导
          </Button>
          <Button
            size="sm"
            variant={activeTab === "studio" ? "default" : "ghost"}
            aria-pressed={activeTab === "studio"}
            onClick={() => setActiveTab("studio")}
          >
            无限分镜画布
          </Button>
          <Button
            size="sm"
            variant={activeTab === "prompts" ? "default" : "ghost"}
            aria-pressed={activeTab === "prompts"}
            onClick={() => setActiveTab("prompts")}
          >
            通用提示词矩阵
          </Button>
          <ThemeToggle resolvedScheme={resolvedScheme} onToggle={toggleScheme} />
          <Button size="sm" variant="outline" onClick={() => settingsDialogRef.current?.showModal()} aria-label="外观设置">
            外观设置
          </Button>
        </nav>
      </header>

      <main className="flex-1 min-h-0">
        {activeTab === "wizard" && (
          <div className="mx-auto max-w-[960px] px-4 py-6">
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Step 1 · 选择角色与安全档位（全离线 Free-v1 最小集）</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3">
                <div className="grid gap-2">
                  {characters.map((c) => (
                    <Button
                      key={c.id}
                      variant="outline"
                      aria-pressed={primaryActor?.character === c.id}
                      className="w-full justify-between"
                      onClick={() => selectCharacter(c.id, 0)}
                    >
                      <span>{c.title.zh}</span>
                      <Badge variant="outline">{c.subject.age_band}</Badge>
                    </Button>
                  ))}
                </div>
                <Button variant="default" className="w-fit" onClick={() => setActiveTab("studio")}>
                  进入 9:16 镜头画布开拍
                </Button>
              </CardContent>
            </Card>
          </div>
        )}

        {activeTab === "studio" && (
          <StudioWorkspace
            shots={shotsWithStatus}
            activeShotId={activeShotId}
            onSelectShot={setActiveShotId}
            onShotsChange={(nextShots, nextActiveId) => {
              setShots(nextShots);
              if (nextActiveId) setActiveShotId(nextActiveId);
            }}
            onAddShot={handleAddShot}
            stage={stage}
            onChangeStage={updateActiveStage}
            onOrbitCamera={handleOrbitCamera}
            onShotSnapshot={(id, url) =>
              setShots((prev) =>
                prev.some((s) => s.id === id && s.thumbnailUrl === url)
                  ? prev
                  : prev.map((s) => (s.id === id ? { ...s, thumbnailUrl: url } : s)),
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
            leftDockSubtitle="离线 Free-v1 过滤"
            topBadges={<Badge variant="outline" className="shrink-0 whitespace-nowrap">{licBadge.labelZh}</Badge>}
            exportLabel="导出真 16-bit 深度 PNG"
            onExport={handleOpen16BitExport}
            onExportSkill={handleExportSkillPackage}
            onExportMultiChannel={handleExportMultiChannel}
            onExportOtio={handleExportOtio}
            onExportMp4={handleExportMp4}
            onExportProject={handleExportProjectJson}
            onImportProject={handleImportProjectJson}
            onCopyPrompt={() => navigator.clipboard?.writeText(compiledPrompt.zh)}
            compileOneShotPrompt={(shotItem) =>
              compileStagePrompt(shotItem.stage, evaluateStage(shotItem.stage), ASSETS_BY_ID, {
                platform: "general",
                capsuleMode,
                note: shotItem.note,
              })
            }
            exportStatusMsg={importError ?? skillToast}
            sessionKey="adt-canvas-lite-studio"
            leftDockContent={
              <LeftAssetDrawer
                stage={stage}
                cards={OFFLINE_CARDS}
                assetsById={ASSETS_BY_ID}
                characterBodyMap={CHARACTER_BODY_MAP}
                activeSlotIndex={safeActorSlot}
                onChangeSlotIndex={setActiveActorSlot}
                onChangeStage={updateActiveStage}
                onSelectCharacter={selectCharacter}
              />
            }
            rightDockExtra={
              <div className="pt-2 border-t border-border/70 grid gap-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">
                    关键帧（上限 {MAX_LITE_KEYFRAMES}，当前 {stage.camera.keyframes.length}）
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={stage.camera.keyframes.length >= MAX_LITE_KEYFRAMES}
                    onClick={handleAddKeyframe}
                  >
                    + 关键帧
                  </Button>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  预检状态：{preflight.ok ? "通过（允许本地导出）" : preflight.errors.map((e) => e.code).join(", ")}
                </div>
              </div>
            }
          />
        )}

        {activeTab === "prompts" && (
          <div className="mx-auto max-w-[960px] px-4 py-6">
            <Card aria-label="通用提示词矩阵">
              <CardHeader>
                <CardTitle className="text-base">通用中英提示词编译输出（离线纯前端 · 仅通用词表）</CardTitle>
                <p className="text-xs text-muted-foreground m-0">
                  景别：{derived.shot_size_start} → {derived.shot_size_end} · 规则版本：{derived.rule_version}
                </p>
              </CardHeader>
              <CardContent className="grid gap-3">
                <div className="text-xs font-semibold">中文提示词</div>
                <pre className="m-0 rounded-lg border border-border bg-secondary/40 p-3 text-xs whitespace-pre-wrap" data-testid="prompt-zh">
                  {compiledPrompt.zh}
                </pre>
                <div className="text-xs font-semibold">English Prompt</div>
                <pre className="m-0 rounded-lg border border-border bg-secondary/40 p-3 text-xs whitespace-pre-wrap" data-testid="prompt-en">
                  {compiledPrompt.en}
                </pre>
              </CardContent>
            </Card>
          </div>
        )}
      </main>

      <dialog
        ref={exportDialogRef}
        {...({ closedby: "any" } as Record<string, string>)}
        aria-labelledby="export-dialog-title"
      >
        <div className="p-6 space-y-3">
          <h1 id="export-dialog-title" className="text-lg font-bold m-0">
            16-bit 深度图与轨迹导出校验完成
          </h1>
          {exportReport && (
            <div className="space-y-2 text-sm">
              <p className="m-0">
                PNG 位深：<strong>{exportReport.bitDepth}-bit 灰度</strong> · 非零不同灰度值：
                <strong>{exportReport.uniqueGrayValues} 级</strong> · 体积：{exportReport.byteLength} 字节
              </p>
              <p className="m-0">Wan / RealEstate10K 轨迹帧数：{exportReport.trajectoryLines} 帧（满足 4k+1）</p>
              <p className="text-xs text-muted-foreground m-0">隐式 AIGC 元数据：</p>
              <pre className="m-0 rounded-lg border border-border bg-secondary/40 p-3 text-xs whitespace-pre-wrap">
                {exportReport.aigcJson}
              </pre>
              <div className="flex justify-end gap-2 pt-2">
                <a
                  href={exportReport.downloadUrl}
                  download={`${stage.canvas_node_id ?? "shot"}_depth16.png`}
                  className="inline-flex items-center rounded-lg bg-primary px-3.5 py-2 text-xs font-semibold text-primary-foreground no-underline"
                >
                  下载 16-bit PNG
                </a>
                <form method="dialog">
                  <Button type="submit" value="close" autoFocus variant="outline">
                    关闭
                  </Button>
                </form>
              </div>
            </div>
          )}
        </div>
      </dialog>

      <dialog
        ref={settingsDialogRef}
        {...({ closedby: "any" } as Record<string, string>)}
        aria-labelledby="settings-dialog-title"
      >
        <div className="p-6 space-y-4">
          <h1 id="settings-dialog-title" className="text-lg font-bold m-0">
            工作台外观设置
          </h1>
          <p className="text-xs text-muted-foreground m-0">默认深色专业创作台；手动固定主题将保存在本地浏览器中。</p>
          <div className="flex flex-wrap gap-2" role="group" aria-label="主题模式选择">
            <Button variant={themePref === "system" ? "default" : "outline"} aria-pressed={themePref === "system"} onClick={() => setTheme("system")}>
              跟随系统
            </Button>
            <Button variant={themePref === "light" ? "default" : "outline"} aria-pressed={themePref === "light"} onClick={() => setTheme("light")}>
              浅色工作台
            </Button>
            <Button variant={themePref === "dark" ? "default" : "outline"} aria-pressed={themePref === "dark"} onClick={() => setTheme("dark")}>
              深色工作台
            </Button>
          </div>
          <form method="dialog" className="flex justify-end">
            <Button type="submit" value="close" autoFocus variant="outline">
              完成
            </Button>
          </form>
        </div>
      </dialog>
    </div>
  );
}
