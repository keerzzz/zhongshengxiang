import { useEffect, useMemo, useRef, useState } from "react";
import { StoryboardGraph, decodeDepth16Pixels } from "@adt/canvas-engine";
import { compileStagePrompt, evaluateStage, exportRealEstate10k, runPreflight } from "@adt/core";
import { ADT_COMMERCIAL_BADGES, ADT_MINOR_SAFE_BADGE, ADT_TIER_BADGES } from "@adt/ui-tokens";
import { type AdtCardEnvelope, type StagePayload, validateStage } from "@adt/schema";
import {
  ASSETS_BY_ID,
  CHARACTER_BODY_MAP,
  OFFLINE_CARDS,
  createInitialStage,
} from "./data/free-v1-minimal.js";
import {
  type ChannelView,
  build16BitDepthExport,
  synthesizeControlBuffers,
} from "./render/preview-channels.js";

type LiteTab = "wizard" | "studio" | "prompts";
type ThemePreference = "system" | "light" | "dark";

const MINOR_BANDS = new Set(["infant", "child", "teen"]);
const MAX_LITE_KEYFRAMES = 3;

function isMinorSafeCandidate(card: AdtCardEnvelope, hasMinorActor: boolean): boolean {
  if (!hasMinorActor) return true;
  const conflict = Boolean((card.motion as { conflict_flag?: boolean } | undefined)?.conflict_flag);
  return card.rating.minor_safe && card.rating.content_rating === "general" && card.rating.violence === "none" && !conflict;
}

function getSystemIsDark(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches;
}

export function App() {
  const [activeTab, setActiveTab] = useState<LiteTab>("studio");
  const [stage, setStage] = useState<StagePayload>(() => createInitialStage("adt:character:xiaoman:1"));
  const [channel, setChannel] = useState<ChannelView>("clay");
  const [capsuleMode, setCapsuleMode] = useState(false);
  const [showSafeArea, setShowSafeArea] = useState(true);
  const [distMeters, setDistMeters] = useState(2.3);
  const [yawDeg, setYawDeg] = useState(0);
  const [pitchDeg, setPitchDeg] = useState(0);
  const [importError, setImportError] = useState<string | null>(null);
  const [exportReport, setExportReport] = useState<{
    byteLength: number;
    bitDepth: number;
    aigcJson: string;
    uniqueGrayValues: number;
    trajectoryLines: number;
    downloadUrl: string;
  } | null>(null);
  const [themePref, setThemePref] = useState<ThemePreference>(() => {
    try {
      const saved = localStorage.getItem("adt-canvas-lite-color-scheme");
      return saved === "light" || saved === "dark" ? saved : "system";
    } catch {
      return "system";
    }
  });
  const [systemDark, setSystemDark] = useState(getSystemIsDark);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const exportDialogRef = useRef<HTMLDialogElement | null>(null);
  const settingsDialogRef = useRef<HTMLDialogElement | null>(null);

  // Sync system dark mode preference & cross-tab storage overrides without deleting stored manual pins
  useEffect(() => {
    const mq = window.matchMedia?.("(prefers-color-scheme: dark)");
    const onMq = () => setSystemDark(Boolean(mq?.matches));
    mq?.addEventListener?.("change", onMq);

    const onStorage = (ev: StorageEvent) => {
      if (ev.key === "adt-canvas-lite-color-scheme") {
        setThemePref(ev.newValue === "light" || ev.newValue === "dark" ? ev.newValue : "system");
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      mq?.removeEventListener?.("change", onMq);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (meta) {
      meta.content = themePref === "system" ? "light dark" : themePref;
    }
  }, [themePref]);

  const applyThemeChoice = (next: ThemePreference) => {
    setThemePref(next);
    try {
      if (next === "system") localStorage.removeItem("adt-canvas-lite-color-scheme");
      else localStorage.setItem("adt-canvas-lite-color-scheme", next);
    } catch {
      // Storage blocked fallback: theme still updates in current document <meta>
    }
  };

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

  const primaryActor = stage.actors[0];
  const primaryChar = primaryActor?.character ? ASSETS_BY_ID[primaryActor.character] : undefined;
  const hasMinor = Boolean(primaryChar && MINOR_BANDS.has(primaryChar.subject.age_band));

  const preflight = useMemo(() => runPreflight(stage, ASSETS_BY_ID), [stage]);
  const derived = useMemo(() => evaluateStage(stage), [stage]);
  const compiledPrompt = useMemo(
    () => compileStagePrompt(stage, derived, ASSETS_BY_ID, { platform: "general" }),
    [stage, derived],
  );

  // Maintain StoryboardGraph instance aligned with Lite frame state
  const graphSummary = useMemo(() => {
    const g = new StoryboardGraph();
    return g.addShotFrame({ id: stage.canvas_node_id ?? "shot_01", shotCode: "S01", x: 0, y: 0, stage });
  }, [stage]);

  const characters = useMemo(() => OFFLINE_CARDS.filter((c) => c.type === "character"), []);
  const outfits = useMemo(
    () => OFFLINE_CARDS.filter((c) => c.type === "outfit" && isMinorSafeCandidate(c, hasMinor)),
    [hasMinor],
  );
  const posesAndMotions = useMemo(
    () => OFFLINE_CARDS.filter((c) => (c.type === "pose" || c.type === "motion") && isMinorSafeCandidate(c, hasMinor)),
    [hasMinor],
  );
  const scenes = useMemo(() => OFFLINE_CARDS.filter((c) => c.type === "scene"), []);

  // Re-render live 2D/4-channel projection onto <canvas> whenever controls change
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { width, height, rgba } = synthesizeControlBuffers(stage, channel, {
      capsuleMode,
      showSafeArea,
    });
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
    ctx.putImageData(imgData, 0, 0);
  }, [stage, channel, capsuleMode, showSafeArea]);

  const updateCameraOrbit = (nextFocal: number, nextDist: number, nextYaw: number, nextPitch: number, nextRoll: number) => {
    const target = stage.actors[0].transform.pos;
    const yawRad = (nextYaw * Math.PI) / 180;
    const pitchRad = (nextPitch * Math.PI) / 180;
    const lookY = target[1] + (hasMinor ? 0.6 : 1.05);
    const camX = target[0] + nextDist * Math.sin(yawRad) * Math.cos(pitchRad);
    const camY = lookY + nextDist * Math.sin(pitchRad);
    const camZ = target[2] + nextDist * Math.cos(yawRad) * Math.cos(pitchRad);

    setDistMeters(nextDist);
    setYawDeg(nextYaw);
    setPitchDeg(nextPitch);
    setStage((prev) => ({
      ...prev,
      camera: {
        ...prev.camera,
        keyframes: prev.camera.keyframes.map((kf, idx) =>
          idx === 0
            ? {
                ...kf,
                focal_mm: nextFocal,
                pos: [Number(camX.toFixed(3)), Number(Math.max(0.1, camY).toFixed(3)), Number(camZ.toFixed(3))],
                look_at: [target[0], Number(lookY.toFixed(3)), target[2]],
                roll_deg: nextRoll,
              }
            : kf,
        ),
      },
    }));
  };

  const selectCharacter = (charId: string) => {
    const bodyId = CHARACTER_BODY_MAP[charId] ?? "adt:body:child-f-standard:1";
    const card = ASSETS_BY_ID[charId];
    const targetIsMinor = Boolean(card && MINOR_BANDS.has(card.subject.age_band));
    setStage((prev) => {
      const currentOutfit = prev.actors[0]?.outfit ? ASSETS_BY_ID[prev.actors[0].outfit] : undefined;
      const safeOutfit = currentOutfit && isMinorSafeCandidate(currentOutfit, targetIsMinor)
        ? currentOutfit.id
        : "adt:outfit:daily-sweater-01:1";
      return {
        ...prev,
        actors: [
          {
            ...prev.actors[0],
            character: charId,
            body: bodyId,
            outfit: safeOutfit,
          },
        ],
      };
    });
  };

  const handleAddKeyframe = () => {
    setStage((prev) => {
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

  const handleOpen16BitExport = () => {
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

  const handleExportProjectJson = () => {
    const blob = new Blob([JSON.stringify({ adt_version: "0.2", stage }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${stage.canvas_node_id ?? "shot"}.adt.json`;
    a.click();
  };

  const handleImportProjectJson = async (file: File | undefined) => {
    if (!file) return;
    setImportError(null);
    try {
      const parsed = JSON.parse(await file.text()) as { stage?: unknown };
      const check = validateStage(parsed.stage ?? parsed);
      if (!check.ok || !check.data) {
        setImportError(check.errors.map((e) => `${e.path}: ${e.message}`).join("; "));
        return;
      }
      setStage(check.data);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : "无效 JSON 文件");
    }
  };

  const k0 = stage.camera.keyframes[0];
  const freeBadge = ADT_TIER_BADGES.free;
  const licBadge = ADT_COMMERCIAL_BADGES[preflight.license_resolved.commercial];

  return (
    <div>
      <header className="topbar">
        <div className="brand">
          <span>众生相 ADT Canvas Lite</span>
          <span className="pill" style={{ background: freeBadge.bg, color: freeBadge.fg }}>
            {freeBadge.labelZh} · 离线开源版
          </span>
          {hasMinor && (
            <span className="pill safe" data-testid="minor-safe-pill">
              {ADT_MINOR_SAFE_BADGE.labelZh}（已隐藏冲突项）
            </span>
          )}
        </div>

        <nav className="tabs" aria-label="工作台视图切换">
          <button type="button" aria-pressed={activeTab === "wizard"} onClick={() => setActiveTab("wizard")}>
            快速捏人向导
          </button>
          <button type="button" aria-pressed={activeTab === "studio"} onClick={() => setActiveTab("studio")}>
            无限分镜画布
          </button>
          <button type="button" aria-pressed={activeTab === "prompts"} onClick={() => setActiveTab("prompts")}>
            通用提示词矩阵
          </button>
          <button
            type="button"
            onClick={() => settingsDialogRef.current?.showModal()}
            aria-label="外观设置"
          >
            外观设置
          </button>
        </nav>
      </header>

      <main className="main-shell">
        {activeTab === "wizard" && (
          <section className="wizard-grid" aria-label="快速捏人向导">
            <div className="panel-card">
              <h2>Step 1 · 选择角色与安全档位（全离线 Free-v1 最小集）</h2>
              <div className="option-list">
                {characters.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="option-item"
                    aria-pressed={primaryActor?.character === c.id}
                    onClick={() => selectCharacter(c.id)}
                  >
                    <span>{c.title.zh}</span>
                    <span className="muted">{c.subject.age_band}</span>
                  </button>
                ))}
              </div>
              <div style={{ marginTop: 14 }}>
                <button type="button" className="primary" onClick={() => setActiveTab("studio")}>
                  进入 9:16 镜头画布开拍
                </button>
              </div>
            </div>
          </section>
        )}

        {activeTab === "studio" && (
          <section className="studio-layout" aria-label="分镜画布工作区">
            <aside className="panel-card" aria-label="左侧换装过滤面板">
              <h2>1. 角色与安全过滤库</h2>
              <div className="option-list" data-testid="character-list">
                {characters.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    className="option-item"
                    aria-pressed={primaryActor?.character === c.id}
                    onClick={() => selectCharacter(c.id)}
                  >
                    <span>{c.title.zh}</span>
                    <span className="muted">{c.license.spdx}</span>
                  </button>
                ))}
              </div>

              <h3 style={{ marginTop: 14 }}>服装（已过滤不合规项）</h3>
              <div className="option-list" data-testid="outfit-list">
                {outfits.map((o) => (
                  <button
                    key={o.id}
                    type="button"
                    className="option-item"
                    aria-pressed={primaryActor?.outfit === o.id}
                    onClick={() =>
                      setStage((p) => ({ ...p, actors: [{ ...p.actors[0], outfit: o.id }] }))
                    }
                  >
                    <span>{o.title.zh}</span>
                    <span className="muted">{o.rating.content_rating}</span>
                  </button>
                ))}
              </div>

              <h3 style={{ marginTop: 14 }}>姿势 / 动作</h3>
              <div className="option-list" data-testid="pose-list">
                {posesAndMotions.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    className="option-item"
                    aria-pressed={primaryActor?.pose === m.id}
                    onClick={() =>
                      setStage((p) => ({ ...p, actors: [{ ...p.actors[0], pose: m.id }] }))
                    }
                  >
                    <span>{m.title.zh}</span>
                    <span className="muted">{m.type}</span>
                  </button>
                ))}
              </div>

              <h3 style={{ marginTop: 14 }}>场景</h3>
              <div className="option-list">
                {scenes.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="option-item"
                    aria-pressed={stage.scene.id === s.id}
                    onClick={() => setStage((p) => ({ ...p, scene: { ...p.scene, id: s.id } }))}
                  >
                    <span>{s.title.zh}</span>
                  </button>
                ))}
              </div>
            </aside>

            <div className="panel-card viewport-frame">
              <div className="shot-strip" style={{ width: "100%", justifyContent: "space-between" }}>
                <strong>
                  镜号 {graphSummary.shotCode} ·{" "}
                  <span data-testid="derived-shot-size">{derived.shot_size_start}</span> ·{" "}
                  {derived.angle_start} · 等效 {derived.metrics.eq_focal_ff_mm[0].toFixed(0)}mm
                </strong>
                <span className="pill">{licBadge.labelZh}</span>
              </div>

              <div className="shot-strip">
                {(["clay", "depth", "normal", "openpose"] as ChannelView[]).map((ch) => (
                  <button key={ch} type="button" aria-pressed={channel === ch} onClick={() => setChannel(ch)}>
                    {ch === "clay" ? "白模" : ch === "depth" ? "16-bit 深度" : ch === "normal" ? "ScanNet 法线" : "OpenPose"}
                  </button>
                ))}
                <button type="button" aria-pressed={capsuleMode} onClick={() => setCapsuleMode((v) => !v)}>
                  {capsuleMode ? "胶囊替身: 开" : "胶囊替身: 关"}
                </button>
                <button type="button" aria-pressed={showSafeArea} onClick={() => setShowSafeArea((v) => !v)}>
                  安全区遮罩
                </button>
              </div>

              <canvas ref={canvasRef} className="viewport-canvas" aria-label="四通道控制图实时视口" />

              <div className="shot-strip">
                <button type="button" className="primary" onClick={handleOpen16BitExport} data-testid="btn-export-16bit">
                  导出真 16-bit 深度 PNG 与轨迹
                </button>
                <button type="button" onClick={handleExportProjectJson}>
                  保存 .adt.json
                </button>
                <label className="pill" style={{ cursor: "pointer" }}>
                  打开 .adt.json
                  <input
                    type="file"
                    accept=".json"
                    style={{ display: "none" }}
                    onChange={(e) => handleImportProjectJson(e.target.files?.[0])}
                  />
                </label>
              </div>
              {importError && <p role="alert">{importError}</p>}
            </div>

            <aside className="panel-card" aria-label="右侧镜头陀螺仪与关键帧面板">
              <h2>2. 镜头参数与三环陀螺仪</h2>
              <div className="control-group">
                <label className="control-row">
                  <span>门罩比例（9:16 竖屏 / 16:9 横屏）</span>
                  <select
                    value={stage.camera.gate.fit}
                    onChange={(e) => {
                      const fit = e.target.value as "vertical_crop_9x16" | "horizontal_16x9";
                      setStage((p) => ({
                        ...p,
                        camera: {
                          ...p.camera,
                          gate: {
                            ...p.camera.gate,
                            fit,
                            effective_mm: fit === "vertical_crop_9x16" ? [13.5, 24] : [36, 20.25],
                          },
                        },
                      }));
                    }}
                  >
                    <option value="vertical_crop_9x16">9:16 竖屏短剧门罩</option>
                    <option value="horizontal_16x9">16:9 横屏电影门罩</option>
                  </select>
                </label>

                <label className="control-row">
                  <span>焦距 Focal ({k0.focal_mm} mm)</span>
                  <input
                    type="range"
                    min={14}
                    max={135}
                    step={1}
                    value={k0.focal_mm}
                    data-testid="slider-focal"
                    onChange={(e) => updateCameraOrbit(Number(e.target.value), distMeters, yawDeg, pitchDeg, k0.roll_deg)}
                  />
                </label>

                <label className="control-row">
                  <span>物距 Distance ({distMeters.toFixed(2)} m)</span>
                  <input
                    type="range"
                    min={0.6}
                    max={8.0}
                    step={0.1}
                    value={distMeters}
                    onChange={(e) => updateCameraOrbit(k0.focal_mm, Number(e.target.value), yawDeg, pitchDeg, k0.roll_deg)}
                  />
                </label>

                <label className="control-row">
                  <span>偏航环 Yaw ({yawDeg}°)</span>
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={5}
                    value={yawDeg}
                    onChange={(e) => updateCameraOrbit(k0.focal_mm, distMeters, Number(e.target.value), pitchDeg, k0.roll_deg)}
                  />
                </label>

                <label className="control-row">
                  <span>俯仰环 Pitch ({pitchDeg}°)</span>
                  <input
                    type="range"
                    min={-45}
                    max={45}
                    step={1}
                    value={pitchDeg}
                    onChange={(e) => updateCameraOrbit(k0.focal_mm, distMeters, yawDeg, Number(e.target.value), k0.roll_deg)}
                  />
                </label>

                <label className="control-row">
                  <span>荷兰滚转 Roll ({k0.roll_deg}°)</span>
                  <input
                    type="range"
                    min={-30}
                    max={30}
                    step={1}
                    value={k0.roll_deg}
                    onChange={(e) => updateCameraOrbit(k0.focal_mm, distMeters, yawDeg, pitchDeg, Number(e.target.value))}
                  />
                </label>
              </div>

              <h3 style={{ marginTop: 14 }}>
                关键帧时间轴（Lite 上限 {MAX_LITE_KEYFRAMES} 帧，当前 {stage.camera.keyframes.length} 帧）
              </h3>
              <div className="shot-strip">
                <button
                  type="button"
                  disabled={stage.camera.keyframes.length >= MAX_LITE_KEYFRAMES}
                  onClick={handleAddKeyframe}
                >
                  + 添加关键帧
                </button>
              </div>
              <p className="muted" style={{ marginTop: 10 }}>
                预检状态：{preflight.ok ? "通过（允许本地导出）" : preflight.errors.map((e) => e.code).join(", ")}
              </p>
            </aside>
          </section>
        )}

        {activeTab === "prompts" && (
          <section className="panel-card" aria-label="通用提示词矩阵">
            <h2>通用中英提示词编译输出（离线纯前端 · 仅通用词表）</h2>
            <p className="muted">
              景别：{derived.shot_size_start} → {derived.shot_size_end} · 规则版本：{derived.rule_version}
            </p>
            <h3>中文提示词</h3>
            <pre className="prompt-pre" data-testid="prompt-zh">{compiledPrompt.zh}</pre>
            <h3>English Prompt</h3>
            <pre className="prompt-pre" data-testid="prompt-en">{compiledPrompt.en}</pre>
          </section>
        )}
      </main>

      <dialog
        ref={exportDialogRef}
        {...({ closedby: "any" } as Record<string, string>)}
        aria-labelledby="export-dialog-title"
      >
        <h1 id="export-dialog-title" style={{ marginTop: 0, fontSize: 18 }}>
          16-bit 深度图与轨迹导出校验完成
        </h1>
        {exportReport && (
          <div>
            <p>
              PNG 位深：<strong>{exportReport.bitDepth}-bit 灰度</strong> · 非零不同灰度值：
              <strong>{exportReport.uniqueGrayValues} 级</strong> · 体积：{exportReport.byteLength} 字节
            </p>
            <p>Wan / RealEstate10K 轨迹帧数：{exportReport.trajectoryLines} 帧（满足 4k+1）</p>
            <p className="muted">隐式 AIGC 元数据：</p>
            <pre className="prompt-pre">{exportReport.aigcJson}</pre>
            <div className="shot-strip" style={{ justifyContent: "flex-end", marginTop: 14 }}>
              <a
                href={exportReport.downloadUrl}
                download={`${stage.canvas_node_id ?? "shot"}_depth16.png`}
                className="pill"
                style={{ textDecoration: "none" }}
              >
                下载 16-bit PNG
              </a>
              <form method="dialog">
                <button type="submit" value="close" autoFocus>
                  关闭
                </button>
              </form>
            </div>
          </div>
        )}
      </dialog>

      <dialog
        ref={settingsDialogRef}
        {...({ closedby: "any" } as Record<string, string>)}
        aria-labelledby="settings-dialog-title"
      >
        <h1 id="settings-dialog-title" style={{ marginTop: 0, fontSize: 18 }}>
          工作台外观设置
        </h1>
        <p className="muted">默认跟随系统主题；手动固定主题将保存在本地浏览器中。</p>
        <div className="shot-strip" role="group" aria-label="主题模式选择">
          <button type="button" aria-pressed={themePref === "system"} onClick={() => applyThemeChoice("system")}>
            跟随系统（当前{systemDark ? "深色" : "浅色"}）
          </button>
          <button type="button" aria-pressed={themePref === "light"} onClick={() => applyThemeChoice("light")}>
            浅色工作台
          </button>
          <button type="button" aria-pressed={themePref === "dark"} onClick={() => applyThemeChoice("dark")}>
            深色工作台
          </button>
        </div>
        <form method="dialog" style={{ display: "flex", justifyContent: "flex-end", marginTop: 16 }}>
          <button type="submit" value="close" autoFocus>
            完成
          </button>
        </form>
      </dialog>
    </div>
  );
}
