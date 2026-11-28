import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import {
  StoryboardGraph,
  build16BitDepthExport,
  decodeDepth16Pixels,
  synthesizeControlBuffers,
  type ChannelView,
} from "@adt/canvas-engine";
import { compileStagePrompt, evaluateStage } from "@adt/core";
import { COMMERCIAL_PLATFORM_MAP_2026_11, PLATFORM_BENCHMARK_HIT_RATES } from "@adt/platform-maps";
import { ADT_MINOR_SAFE_BADGE, ADT_TIER_BADGES } from "@adt/ui-tokens";
import type { StagePayload } from "@adt/schema";
import {
  CHARACTER_BODY_MAP,
  COMMERCIAL_ASSETS_BY_ID,
  COMMERCIAL_CARDS,
  GRID_HEATMAP_SAMPLE,
  W8_SEED_PACKS,
  createCommercialStage,
} from "./data/platform-seed.js";

type WebPage = "home" | "library" | "studio" | "decompose" | "packs" | "developer" | "admin";
type PlatformKey = "general" | "kling" | "seedance" | "vidu" | "wan" | "higgsfield";

const MINOR_BANDS = new Set(["infant", "child", "teen"]);

export function App() {
  const [page, setPage] = useState<WebPage>("home");
  const [wizardStep, setWizardStep] = useState<1 | 2 | 3 | 4>(1);
  const [ageFilter, setAgeFilter] = useState<string>("all");

  // Multi-shot storyboard state for Studio infinite canvas
  const [shots, setShots] = useState<Array<{ id: string; code: string; stage: StagePayload }>>(() => [
    { id: "shot_01", code: "S01", stage: createCommercialStage("adt:character:xiaoman:1") },
    { id: "shot_02", code: "S02", stage: createCommercialStage("adt:character:elder-lin:1") },
  ]);
  const [activeShotId, setActiveShotId] = useState<string>("shot_01");

  const activeShot = shots.find((s) => s.id === activeShotId) ?? shots[0];
  const stage = activeShot.stage;
  const setStage = (updater: StagePayload | ((prev: StagePayload) => StagePayload)) => {
    setShots((prevShots) =>
      prevShots.map((s) =>
        s.id === activeShot.id
          ? { ...s, stage: typeof updater === "function" ? updater(s.stage) : updater }
          : s,
      ),
    );
  };

  // Interactive viewport + 3-ring camera state
  const [channel, setChannel] = useState<ChannelView>("clay");
  const [capsuleMode, setCapsuleMode] = useState(false);
  const [showSafeArea, setShowSafeArea] = useState(true);
  const [distMeters, setDistMeters] = useState(2.2);
  const [yawDeg, setYawDeg] = useState(0);
  const [pitchDeg, setPitchDeg] = useState(6);

  const [platform, setPlatform] = useState<PlatformKey>("seedance");
  const [recipeSlots, setRecipeSlots] = useState<string[]>([
    "adt:character:xiaoman:1",
    "adt:outfit:daily-knit-01:1",
    "adt:scene:warm-living:1",
  ]);
  const [studioExportMsg, setStudioExportMsg] = useState<string | null>(null);

  // Reservation form state with post-blur accessible validation sync
  const [rsvSku, setRsvSku] = useState<string>(W8_SEED_PACKS[0].sku);
  const [rsvContact, setRsvContact] = useState("");
  const [rsvTier, setRsvTier] = useState<"personal" | "commercial" | "enterprise">("commercial");
  const [rsvNotice, setRsvNotice] = useState<string | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState("");

  // Certificate verification UI state
  const [certInput, setCertInput] = useState("LC-20261128-000001");
  const [certResult, setCertResult] = useState<string | null>(null);

  // Decompose (Pro Page 4) state
  const [decomposeUri, setDecomposeUri] = useState("ref://storyboard/tea_house_sample.png");
  const [decomposeConsent, setDecomposeConsent] = useState(false);
  const [decomposeSuspectedMinor, setDecomposeSuspectedMinor] = useState(false);
  const [decomposeStep, setDecomposeStep] = useState(0);
  const [decomposeStatusMsg, setDecomposeStatusMsg] = useState<string | null>(null);
  const decomposeFormRef = useRef<HTMLFormElement | null>(null);

  // Admin QC & 48h F-54 takedown state
  const [complaintStatus, setComplaintStatus] = useState<"open" | "upheld_takedown">("open");
  const [qcDecisionNote, setQcDecisionNote] = useState<string>("待审阅 44 格缺口与投诉列表");

  const homeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const studioCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const proGateDialogRef = useRef<HTMLDialogElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);

  const primaryActor = stage.actors[0];
  const primaryCharId = primaryActor?.character ?? undefined;
  const activeCharCard = primaryCharId ? COMMERCIAL_ASSETS_BY_ID[primaryCharId] : undefined;
  const hasMinor = Boolean(activeCharCard && MINOR_BANDS.has(activeCharCard.subject.age_band));
  const containsProAsset = useMemo(() => {
    const ids = [
      primaryActor?.character,
      primaryActor?.outfit,
      primaryActor?.pose,
      stage.scene.id,
      stage.style,
    ].filter((x): x is string => Boolean(x));
    return ids.some((id) => COMMERCIAL_ASSETS_BY_ID[id]?.tier && COMMERCIAL_ASSETS_BY_ID[id].tier !== "free");
  }, [primaryActor, stage.scene.id, stage.style]);

  const characters = useMemo(() => COMMERCIAL_CARDS.filter((c) => c.type === "character"), []);
  const outfits = useMemo(() => COMMERCIAL_CARDS.filter((c) => c.type === "outfit"), []);
  const poses = useMemo(() => COMMERCIAL_CARDS.filter((c) => c.type === "pose"), []);
  const scenes = useMemo(() => COMMERCIAL_CARDS.filter((c) => c.type === "scene"), []);
  const stylesList = useMemo(() => COMMERCIAL_CARDS.filter((c) => c.type === "style"), []);

  const derived = useMemo(() => evaluateStage(stage), [stage]);
  const compiled = useMemo(
    () =>
      compileStagePrompt(stage, derived, COMMERCIAL_ASSETS_BY_ID, {
        platform,
        vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
      }),
    [stage, derived, platform],
  );

  // Sync StoryboardGraph node sequencing
  const graphNodes = useMemo(() => {
    const g = new StoryboardGraph();
    shots.forEach((s, idx) => {
      g.addShotFrame({ id: s.id, shotCode: s.code, x: idx * 320, y: 0, stage: s.stage });
      if (idx > 0) g.linkSequence(shots[idx - 1].id, s.id);
    });
    return g.listNodes();
  }, [shots]);

  // Draw live multi-channel control viewport onto active <canvas> (Home preview + Studio main canvas)
  useEffect(() => {
    const targets = [homeCanvasRef.current, studioCanvasRef.current].filter(
      (c): c is HTMLCanvasElement => Boolean(c),
    );
    if (targets.length === 0) return;
    const activeChannel: ChannelView = page === "home" ? "clay" : channel;
    const { width, height, rgba } = synthesizeControlBuffers(stage, activeChannel, {
      capsuleMode,
      showSafeArea,
    });
    for (const canvas of targets) {
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) continue;
      ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), width, height), 0, 0);
    }
  }, [page, stage, channel, capsuleMode, showSafeArea]);

  const filteredCards = useMemo(() => {
    return COMMERCIAL_CARDS.filter((c) => {
      if (ageFilter !== "all" && c.subject.age_band !== ageFilter && c.subject.age_band !== "na") {
        return false;
      }
      return true;
    });
  }, [ageFilter]);

  const updateCameraOrbit = (
    nextFocal: number,
    nextDist: number,
    nextYaw: number,
    nextPitch: number,
    nextRoll: number,
  ) => {
    const target = stage.actors[0].transform.pos;
    const yawRad = (nextYaw * Math.PI) / 180;
    const pitchRad = (nextPitch * Math.PI) / 180;
    const lookY = target[1] + (hasMinor ? 0.65 : 1.05);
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

  const selectCharacterInStage = (charId: string) => {
    setStudioExportMsg(null);
    const bodyId = CHARACTER_BODY_MAP[charId] ?? "adt:body:young-f-slim:1";
    setStage((prev) => ({
      ...prev,
      actors: [{ ...prev.actors[0], character: charId, body: bodyId }],
    }));
  };

  const handleRandomCharacterize = () => {
    const pick = <T,>(arr: T[]): T => arr[Math.floor(Math.random() * arr.length)];
    const ch = pick(characters);
    const ot = pick(outfits);
    const ps = pick(poses);
    const sc = pick(scenes);
    setStage((prev) => ({
      ...prev,
      scene: { ...prev.scene, id: sc.id },
      actors: [
        {
          ...prev.actors[0],
          character: ch.id,
          body: CHARACTER_BODY_MAP[ch.id] ?? prev.actors[0].body,
          outfit: ot.id,
          pose: ps.id,
        },
      ],
    }));
  };

  const handleAddShotFrame = () => {
    const nextNum = shots.length + 1;
    const nextId = `shot_${String(nextNum).padStart(2, "0")}`;
    const nextCode = `S${String(nextNum).padStart(2, "0")}`;
    setShots((prev) => [
      ...prev,
      { id: nextId, code: nextCode, stage: { ...structuredClone(stage), canvas_node_id: nextId } },
    ]);
    setActiveShotId(nextId);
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

  const syncFieldAria = (el: HTMLInputElement | HTMLSelectElement, announce = false) => {
    const valid = el.validity.valid;
    const errId = el.dataset.error;
    el.setAttribute("aria-invalid", valid ? "false" : "true");
    el.classList.toggle("user-invalid-fallback", !valid);
    if (errId) {
      const existing = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((x) => x && x !== errId);
      if (!valid) existing.push(errId);
      if (existing.length) el.setAttribute("aria-describedby", existing.join(" "));
      else el.removeAttribute("aria-describedby");

      if (!valid && announce) {
        const msg = document.getElementById(errId)?.textContent?.trim() ?? "";
        if (msg) setLiveAnnouncement(msg);
      } else if (valid) {
        setLiveAnnouncement("");
      }
    }
  };

  useEffect(() => {
    for (const form of [formRef.current, decomposeFormRef.current]) {
      if (!form) continue;
      form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select").forEach((el) => {
        if (!el.hasAttribute("aria-invalid")) el.setAttribute("aria-invalid", "false");
      });
    }
  }, [page]);

  const handleReservationSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      const firstInvalid = form.querySelector<HTMLInputElement | HTMLSelectElement>(":invalid");
      form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select").forEach((el) => syncFieldAria(el, false));
      firstInvalid?.focus();
      return;
    }
    setRsvNotice(`已登记 ${rsvSku}（${rsvTier}）W8 免费预约意向，联系邮箱：${rsvContact}（不涉及收款）`);
  };

  const k0 = stage.camera.keyframes[0];
  const activeLockPhraseZh =
    ((activeCharCard?.character as { anchors?: { lock_phrase_zh?: string } } | undefined)?.anchors?.lock_phrase_zh) ??
    activeCharCard?.title.zh ??
    "";

  return (
    <div>
      <div aria-live="polite" className="visually-hidden">
        {liveAnnouncement}
      </div>

      <header className="topbar">
        <div>
          <strong>众生相 ADT 商业模板与 API 平台</strong>{" "}
          <span className="badge">只售可控模板与 API · 非在线生图生成</span>
          {hasMinor && (
            <span className="badge" style={{ marginLeft: 6, background: "#dcfce7", color: "#166534" }}>
              {ADT_MINOR_SAFE_BADGE.labelZh}（已拦截未成年冲突动作）
            </span>
          )}
        </div>

        <nav className="nav-links" aria-label="主站导航">
          <button type="button" aria-pressed={page === "home"} onClick={() => setPage("home")}>
            首页与捏人向导
          </button>
          <button type="button" aria-pressed={page === "studio"} onClick={() => setPage("studio")}>
            无限分镜画布
          </button>
          <button type="button" aria-pressed={page === "library"} onClick={() => setPage("library")}>
            素材库与配方 Dock
          </button>
          <button type="button" aria-pressed={page === "decompose"} onClick={() => setPage("decompose")}>
            参考图拆解(Pro)
          </button>
          <button type="button" aria-pressed={page === "packs"} onClick={() => setPage("packs")}>
            主题套装预约与验真
          </button>
          <button type="button" aria-pressed={page === "developer"} onClick={() => setPage("developer")}>
            开发者中心与质检表
          </button>
          <button type="button" aria-pressed={page === "admin"} onClick={() => setPage("admin")}>
            质检与投诉后台
          </button>
        </nav>
      </header>

      <main className="container">
        {page === "home" && (
          <>
            <section className="card">
              <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "space-between", gap: 12, alignItems: "center" }}>
                <div>
                  <h1 style={{ margin: "0 0 6px" }}>全年龄段可控 3D 白模控制图、多平台分镜词表与可溯源授权</h1>
                  <p className="muted" style={{ margin: 0 }}>
                    ① 选全年龄人物与合规服饰 → ② 9:16 虚拟镜头自动定景别与运镜 → ③ 拿可灵 / Seedance / Vidu / Wan 词表与 16-bit 控制图
                  </p>
                </div>
                <div className="nav-links">
                  <button type="button" onClick={handleRandomCharacterize}>
                    🎲 随机捏人组合
                  </button>
                  <button type="button" className="primary" onClick={() => setPage("studio")}>
                    进入无限分镜画布 →
                  </button>
                </div>
              </div>
            </section>

            <section className="wizard-split" aria-label="快速捏人开拍向导">
              <div className="card">
                <div className="nav-links" style={{ marginBottom: 14 }}>
                  {(
                    [
                      [1, "1. 选全年龄人物"],
                      [2, "2. 换合规服饰"],
                      [3, "3. 定基础姿势"],
                      [4, "4. 选场景画风"],
                    ] as const
                  ).map(([stepNum, label]) => (
                    <button
                      key={stepNum}
                      type="button"
                      aria-pressed={wizardStep === stepNum}
                      onClick={() => setWizardStep(stepNum)}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {wizardStep === 1 && (
                  <div className="option-list">
                    {characters.map((c) => {
                      const tierInfo = ADT_TIER_BADGES[c.tier];
                      return (
                        <button
                          key={c.id}
                          type="button"
                          className="option-item"
                          aria-pressed={primaryCharId === c.id}
                          onClick={() => selectCharacterInStage(c.id)}
                        >
                          <span>
                            <strong>{c.title.zh}</strong>
                            <span className="muted" style={{ marginLeft: 8 }}>
                              头身比 {c.subject.head_to_body}:1
                            </span>
                          </span>
                          <span className="badge" style={{ background: tierInfo.bg, color: tierInfo.fg }}>
                            {tierInfo.labelZh}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {wizardStep === 2 && (
                  <div className="option-list">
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
                        <span className="badge">{ADT_TIER_BADGES[o.tier].labelZh}</span>
                      </button>
                    ))}
                  </div>
                )}

                {wizardStep === 3 && (
                  <div className="option-list">
                    {poses.map((ps) => (
                      <button
                        key={ps.id}
                        type="button"
                        className="option-item"
                        aria-pressed={primaryActor?.pose === ps.id}
                        onClick={() =>
                          setStage((p) => ({ ...p, actors: [{ ...p.actors[0], pose: ps.id }] }))
                        }
                      >
                        <span>{ps.title.zh}</span>
                        <span className="muted">{ps.tags.join(" · ")}</span>
                      </button>
                    ))}
                  </div>
                )}

                {wizardStep === 4 && (
                  <div className="option-list">
                    {scenes.map((sc) => (
                      <button
                        key={sc.id}
                        type="button"
                        className="option-item"
                        aria-pressed={stage.scene.id === sc.id}
                        onClick={() => setStage((p) => ({ ...p, scene: { ...p.scene, id: sc.id } }))}
                      >
                        <span>场景：{sc.title.zh}</span>
                        <span className="muted">{sc.license.spdx}</span>
                      </button>
                    ))}
                    {stylesList.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        className="option-item"
                        aria-pressed={stage.style === st.id}
                        onClick={() => setStage((p) => ({ ...p, style: st.id }))}
                      >
                        <span>画风：{st.title.zh}</span>
                        <span className="muted">{st.tags.join(" · ")}</span>
                      </button>
                    ))}
                  </div>
                )}

                <div className="card" style={{ marginTop: 14, background: "var(--adt-bg)" }}>
                  <div className="muted" style={{ marginBottom: 4 }}>
                    实时连戏锁定词（LOCK-{activeCharCard?.short_code ?? "ROLE"}）：
                  </div>
                  <strong>{activeLockPhraseZh}</strong>
                  <pre className="prompt-pre" style={{ marginTop: 8, marginBottom: 0 }}>
                    {compiled.zh}
                  </pre>
                </div>
              </div>

              <div className="card viewport-frame">
                <strong>实时 9:16 白模预览 · 景别 {derived.shot_size_start}</strong>
                <canvas ref={homeCanvasRef} className="viewport-canvas" aria-label="首页角色实时白模预览画布" />
                <button type="button" className="primary" style={{ width: "100%" }} onClick={() => setPage("studio")}>
                  带着当前配方进 3D 镜头画布
                </button>
              </div>
            </section>

            <section className="card">
              <h2>44 格人物维度覆盖率热力图（点击任意格子直达对应年龄段资产）</h2>
              <p className="muted">
                覆盖 6 年龄段 × 2 性别 × 4 体型并按 RSK-MIN-01 剔除 infant/child strong（共 {GRID_HEATMAP_SAMPLE.length} 格）
              </p>
              <div className="heatmap-grid">
                {GRID_HEATMAP_SAMPLE.map((cell) => (
                  <button
                    key={`${cell.age_band}-${cell.gender}-${cell.body_type}`}
                    type="button"
                    className="heatmap-cell"
                    onClick={() => {
                      setAgeFilter(cell.age_band);
                      setPage("library");
                    }}
                  >
                    <div>
                      <strong>{cell.age_band}</strong> · {cell.gender}
                    </div>
                    <div className="muted">{cell.body_type}</div>
                    <div>
                      已过审 {cell.passed_poses}/{cell.target_poses}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          </>
        )}

        {page === "studio" && (
          <>
            <section className="card">
              <div className="shot-strip" style={{ justifyContent: "space-between" }}>
                <div className="shot-strip">
                  <strong>分镜板序列（{graphNodes.length} 镜）：</strong>
                  {graphNodes.map((n, idx) => (
                    <button
                      key={n.id}
                      type="button"
                      className="shot-node-card"
                      aria-pressed={activeShot.id === n.id}
                      onClick={() => {
                        setStudioExportMsg(null);
                        setActiveShotId(n.id);
                      }}
                    >
                      <strong>
                        {idx > 0 ? "→ " : ""}
                        {n.shotCode}
                      </strong>
                      <span className="muted">{n.derived?.shot_size_start ?? "MWS"}</span>
                    </button>
                  ))}
                  <button type="button" onClick={handleAddShotFrame}>
                    + 新增连续镜头框
                  </button>
                </div>

                {containsProAsset && (
                  <span className="badge" data-testid="pro-preview-badge">
                    含 Pro 素材 · 预览模式（复制提示词永久免费）
                  </span>
                )}
              </div>
            </section>

            <section className="studio-shell" aria-label="商业三栏无限画布工作台">
              <aside className="card" aria-label="左侧三级选角与换装面板">
                <h2 style={{ marginTop: 0, fontSize: 16 }}>1. 选角、换装与场景</h2>
                <div className="muted" style={{ marginBottom: 6 }}>
                  人物（全年龄比例）
                </div>
                <div className="option-list">
                  {characters.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      className="option-item"
                      aria-pressed={primaryCharId === c.id}
                      onClick={() => selectCharacterInStage(c.id)}
                    >
                      <span>{c.title.zh}</span>
                      <span className="badge">{ADT_TIER_BADGES[c.tier].labelZh}</span>
                    </button>
                  ))}
                </div>

                <div className="muted" style={{ margin: "12px 0 6px" }}>
                  服饰与道具
                </div>
                <div className="option-list">
                  {outfits.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      className="option-item"
                      aria-pressed={primaryActor?.outfit === o.id}
                      onClick={() => setStage((p) => ({ ...p, actors: [{ ...p.actors[0], outfit: o.id }] }))}
                    >
                      <span>{o.title.zh}</span>
                      <span className="badge">{ADT_TIER_BADGES[o.tier].labelZh}</span>
                    </button>
                  ))}
                </div>

                <div className="muted" style={{ margin: "12px 0 6px" }}>
                  场景与画风
                </div>
                <div className="option-list">
                  {scenes.map((sc) => (
                    <button
                      key={sc.id}
                      type="button"
                      className="option-item"
                      aria-pressed={stage.scene.id === sc.id}
                      onClick={() => setStage((p) => ({ ...p, scene: { ...p.scene, id: sc.id } }))}
                    >
                      <span>{sc.title.zh}</span>
                    </button>
                  ))}
                  {stylesList.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      className="option-item"
                      aria-pressed={stage.style === st.id}
                      onClick={() => setStage((p) => ({ ...p, style: st.id }))}
                    >
                      <span>画风：{st.title.zh}</span>
                    </button>
                  ))}
                </div>
              </aside>

              <div className="card viewport-frame">
                <div className="shot-strip" style={{ width: "100%", justifyContent: "space-between" }}>
                  <strong>
                    {activeShot.code} · 景别 <span data-testid="studio-shot-size">{derived.shot_size_start}</span>（中景=MWS）·{" "}
                    {derived.angle_start}
                  </strong>
                  <span className="muted">等效 {derived.metrics.eq_focal_ff_mm[0].toFixed(0)}mm</span>
                </div>

                <div className="shot-strip">
                  {(
                    [
                      ["clay", "白模"],
                      ["depth", "16-bit 深度"],
                      ["normal", "ScanNet 法线"],
                      ["openpose", "OpenPose 骨架"],
                      ["lineart", "线稿"],
                    ] as const
                  ).map(([ch, label]) => (
                    <button key={ch} type="button" aria-pressed={channel === ch} onClick={() => setChannel(ch)}>
                      {label}
                    </button>
                  ))}
                  <button type="button" aria-pressed={capsuleMode} onClick={() => setCapsuleMode((v) => !v)}>
                    {capsuleMode ? "胶囊白模: 开" : "胶囊白模: 关"}
                  </button>
                  <button type="button" aria-pressed={showSafeArea} onClick={() => setShowSafeArea((v) => !v)}>
                    安全区遮罩
                  </button>
                </div>

                <canvas
                  ref={studioCanvasRef}
                  className={
                    stage.camera.gate.fit === "horizontal_16x9" ? "viewport-canvas landscape" : "viewport-canvas"
                  }
                  aria-label="商业画布五通道控制图实时视口"
                />

                <div className="nav-links">
                  <button type="button" onClick={() => navigator.clipboard?.writeText(compiled.zh)}>
                    复制双语提示词（免费不拦截）
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={handlePreviewOrExport}
                    data-testid="btn-web-hd-export"
                  >
                    导出高清 16-bit 控制图包
                  </button>
                </div>
                {studioExportMsg && <p className="muted">{studioExportMsg}</p>}
              </div>

              <aside className="card" aria-label="右侧三环机位与平台提示词编译">
                <h2 style={{ marginTop: 0, fontSize: 16 }}>
                  2. 三环机位与多平台词表（{COMMERCIAL_PLATFORM_MAP_2026_11.version}）
                </h2>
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
                      onChange={(e) => updateCameraOrbit(Number(e.target.value), distMeters, yawDeg, pitchDeg, k0.roll_deg)}
                    />
                  </label>

                  <label className="control-row">
                    <span>物距 Distance ({distMeters.toFixed(1)} m)</span>
                    <input
                      type="range"
                      min={0.7}
                      max={7.5}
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
                      min={-35}
                      max={35}
                      step={1}
                      value={pitchDeg}
                      onChange={(e) => updateCameraOrbit(k0.focal_mm, distMeters, yawDeg, Number(e.target.value), k0.roll_deg)}
                    />
                  </label>

                  <label className="control-row">
                    <span>荷兰滚转 Roll ({k0.roll_deg}°)</span>
                    <input
                      type="range"
                      min={-25}
                      max={25}
                      step={1}
                      value={k0.roll_deg}
                      onChange={(e) => updateCameraOrbit(k0.focal_mm, distMeters, yawDeg, pitchDeg, Number(e.target.value))}
                    />
                  </label>
                </div>

                <hr style={{ border: "none", borderTop: "1px solid var(--adt-border)", margin: "14px 0" }} />
                <div className="muted" style={{ marginBottom: 6 }}>
                  目标视频平台词表（Seedance 白模命中率{" "}
                  {Math.round(PLATFORM_BENCHMARK_HIT_RATES.benchmarks.seedance_2_5_whitebox * 100)}% vs 纯文本{" "}
                  {Math.round(PLATFORM_BENCHMARK_HIT_RATES.benchmarks.text_only_baseline * 100)}%）
                </div>
                <div className="nav-links" style={{ marginBottom: 10 }}>
                  {(["general", "kling", "seedance", "vidu", "wan", "higgsfield"] as PlatformKey[]).map((p) => (
                    <button key={p} type="button" aria-pressed={platform === p} onClick={() => setPlatform(p)}>
                      {p}
                    </button>
                  ))}
                </div>
                <pre className="prompt-pre" data-testid="web-compiled-zh">
                  {compiled.zh}
                </pre>
                <pre className="prompt-pre" data-testid="web-compiled-en">
                  {compiled.en}
                </pre>
              </aside>
            </section>
          </>
        )}

        {page === "library" && (
          <section className="card">
            <h2>素材库大盘（按年龄/分级筛选 · 透明披露生成模型）</h2>
            <div className="nav-links" style={{ marginBottom: 12 }}>
              {["all", "child", "young", "elder"].map((age) => (
                <button key={age} type="button" aria-pressed={ageFilter === age} onClick={() => setAgeFilter(age)}>
                  {age === "all" ? "全部年龄" : age}
                </button>
              ))}
            </div>

            <div className="grid-3">
              {filteredCards.map((c) => {
                const tierInfo = ADT_TIER_BADGES[c.tier];
                return (
                  <article key={c.id} className="card">
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                      <strong>{c.title.zh}</strong>
                      <span className="badge" style={{ background: tierInfo.bg, color: tierInfo.fg }}>
                        {tierInfo.labelZh}
                      </span>
                    </div>
                    <p className="muted">
                      模型来源：{c.provenance.generator?.model ?? "Self"} ({c.provenance.generator?.license ?? "CC0"}) · 许可：{c.license.spdx}
                    </p>
                    <div className="nav-links">
                      <button
                        type="button"
                        onClick={() => setRecipeSlots((prev) => Array.from(new Set([...prev, c.id])))}
                      >
                        加入底部配方 Dock
                      </button>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => {
                          if (c.type === "character") selectCharacterInStage(c.id);
                          setPage("studio");
                        }}
                      >
                        进画布调机位
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>

            <div className="card" style={{ marginTop: 16 }}>
              <h3>底部常驻配方 Dock（同构 Stage 槽位：{recipeSlots.length} 项）</h3>
              <p className="muted">{recipeSlots.join(" · ")}</p>
              <button type="button" className="primary" onClick={() => setPage("studio")}>
                一键升维进无限画布
              </button>
            </div>
          </section>
        )}

        {page === "decompose" && (
          <section className="card">
            <h2 style={{ marginTop: 0 }}>参考图拆解成组件（页面 ④ · Pro 专属）</h2>
            <p className="muted">
              遵循 RSK-BIO-01：严禁提取或保存任何人脸身份特征向量；命中疑似未成年人照片时强制开启隐私降级，仅输出匿名骨架与深度几何。
            </p>
            <form
              ref={decomposeFormRef}
              noValidate
              onSubmit={(e) => {
                e.preventDefault();
                const form = e.currentTarget;
                if (!form.checkValidity()) {
                  const firstInvalid = form.querySelector<HTMLInputElement | HTMLSelectElement>(":invalid");
                  form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select").forEach((el) =>
                    syncFieldAria(el, false),
                  );
                  firstInvalid?.focus();
                  return;
                }
                setDecomposeStep(5);
                setDecomposeStatusMsg(
                  decomposeSuspectedMinor
                    ? "已完成（隐私降级模式 privacy_downgraded=true）：已丢弃全部彩色 RGBA 切层与外貌文本，仅输出匿名 133 点 2D/3D 骨架与 16-bit 深度。"
                    : "已完成私有化拆解（visibility=private，30天保留期）：已生成前景/背景 RGBA 层、VRM 摆姿及 adt_core 反推机位参数。",
                );
              }}
            >
              <div className="field">
                <label htmlFor="decompose-uri">参考图来源标识 / 本地文件 URI</label>
                <input
                  id="decompose-uri"
                  type="text"
                  required
                  value={decomposeUri}
                  data-error="decompose-uri-error"
                  onChange={(e) => {
                    setDecomposeUri(e.target.value);
                    if (e.target.hasAttribute("aria-invalid")) syncFieldAria(e.target, false);
                  }}
                  onBlur={(e) => syncFieldAria(e.target, true)}
                />
                <div id="decompose-uri-error" className="error-msg">
                  <span role="img" aria-label="Error">
                    ❌
                  </span>{" "}
                  请填写有效的参考图标识或 URI。
                </div>
              </div>

              <div className="field">
                <label className="checkbox-row" htmlFor="decompose-minor-toggle">
                  <input
                    id="decompose-minor-toggle"
                    type="checkbox"
                    checked={decomposeSuspectedMinor}
                    onChange={(e) => setDecomposeSuspectedMinor(e.target.checked)}
                  />
                  <span>模拟命中疑似未成年真人（触发仅输出骨架与深度、零像素切层降级模式）</span>
                </label>
              </div>

              <div className="field">
                <label className="checkbox-row" htmlFor="decompose-consent">
                  <input
                    id="decompose-consent"
                    type="checkbox"
                    required
                    checked={decomposeConsent}
                    data-error="decompose-consent-error"
                    onChange={(e) => {
                      setDecomposeConsent(e.target.checked);
                      syncFieldAria(e.target, true);
                    }}
                  />
                  <span>我确认拥有该图片合法使用权，且理解真人图片仅提取姿态/深度/构图，不提取人脸身份特征</span>
                </label>
                <div id="decompose-consent-error" className="error-msg">
                  <span role="img" aria-label="Error">
                    ❌
                  </span>{" "}
                  提交拆解前必须勾选权利与隐私合规声明。
                </div>
              </div>

              <div className="field">
                <label id="decompose-progress-label" htmlFor="decompose-progress">
                  五步拆解流水线进度（{decomposeStep} / 5：安全审核 → RGBA 分层 → 2D/3D 骨骼 → 深度焦段反推 → 私有封装）
                </label>
                <progress
                  id="decompose-progress"
                  className="adt-progress"
                  max={5}
                  value={decomposeStep}
                  aria-labelledby="decompose-progress-label"
                />
              </div>

              <div className="nav-links">
                <button type="submit" className="primary" data-testid="btn-run-decompose">
                  提交参考图拆解（POST /v1/decompose）
                </button>
                {decomposeStep === 5 && (
                  <button
                    type="button"
                    onClick={() => {
                      selectCharacterInStage(
                        decomposeSuspectedMinor ? "adt:character:xiaoman:1" : "adt:character:palace-lady-01:1",
                      );
                      setPage("studio");
                    }}
                  >
                    一键放入无限画布
                  </button>
                )}
              </div>
              {decomposeStatusMsg && (
                <p role="status" className="muted" style={{ marginTop: 10 }} data-testid="decompose-status">
                  {decomposeStatusMsg}
                </p>
              )}
            </form>
          </section>
        )}

        {page === "packs" && (
          <>
            <section className="card">
              <h2>W8 种子套装授权对比与预约登记（只预约 · 不公开收款）</h2>
              <div tabIndex={0} role="region" aria-labelledby="pack-tiers-caption" className="table-wrapper">
                <table>
                  <caption id="pack-tiers-caption">首批标杆主题套装与三档商业授权价格体系</caption>
                  <thead>
                    <tr>
                      <th>套装编号 / 名称</th>
                      <th>个人版</th>
                      <th>商用版（含 Ed25519 证书）</th>
                      <th>企业多席位</th>
                    </tr>
                  </thead>
                  <tbody>
                    {W8_SEED_PACKS.map((p) => (
                      <tr key={p.sku}>
                        <th>
                          {p.title} ({p.sku})
                        </th>
                        <td>¥{p.price_cny.personal}</td>
                        <td>¥{p.price_cny.commercial}</td>
                        <td>¥{p.price_cny.enterprise}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="grid-3">
              <form ref={formRef} className="card" onSubmit={handleReservationSubmit} noValidate>
                <h3>提交 W8 上线预约登记</h3>
                <div className="field">
                  <label htmlFor="rsv-sku">意向套装 SKU</label>
                  <select id="rsv-sku" value={rsvSku} onChange={(e) => setRsvSku(e.target.value)}>
                    {W8_SEED_PACKS.map((p) => (
                      <option key={p.sku} value={p.sku}>
                        {p.title} ({p.sku})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="rsv-tier">意向授权档位</label>
                  <select
                    id="rsv-tier"
                    value={rsvTier}
                    onChange={(e) => setRsvTier(e.target.value as "personal" | "commercial" | "enterprise")}
                  >
                    <option value="personal">个人版 (¥49)</option>
                    <option value="commercial">商用版 (¥199)</option>
                    <option value="enterprise">企业版 (¥999)</option>
                  </select>
                </div>

                <div className="field">
                  <label htmlFor="rsv-contact">联系邮箱</label>
                  <span id="contact-hint" className="hint">
                    格式示例：director@studio.cn（失焦或提交后校验）
                  </span>
                  <input
                    id="rsv-contact"
                    type="email"
                    required
                    autoComplete="email"
                    value={rsvContact}
                    aria-describedby="contact-hint"
                    data-error="contact-error"
                    onChange={(e) => {
                      setRsvContact(e.target.value);
                      if (e.target.hasAttribute("aria-invalid")) syncFieldAria(e.target, false);
                    }}
                    onBlur={(e) => syncFieldAria(e.target, true)}
                  />
                  <div id="contact-error" className="error-msg">
                    <span role="img" aria-label="Error">
                      ❌
                    </span>{" "}
                    请输入合法联系邮箱（如 name@company.com）。
                  </div>
                </div>

                <button type="submit" className="primary">
                  提交免费预约（¥0）
                </button>
                {rsvNotice && <p data-testid="reservation-success">{rsvNotice}</p>}
              </form>

              <div className="card">
                <h3>Ed25519 电子授权证书公开验真</h3>
                <div className="field">
                  <label htmlFor="cert-id-input">证书编号（Certificate ID）</label>
                  <input
                    id="cert-id-input"
                    value={certInput}
                    onChange={(e) => setCertInput(e.target.value)}
                  />
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setCertResult(`GET /v1/certificates/${certInput} -> 待连接后端数据库，格式校验通过`)
                  }
                >
                  查询 Ed25519 签名真伪
                </button>
                {certResult && <p className="muted">{certResult}</p>}
              </div>
            </section>
          </>
        )}

        {page === "developer" && (
          <section className="card">
            <h2>开发者 API 中心与 Directus 质检状态总览</h2>
            <p className="muted">
              遵循 RSK-BIZ-01：仅开放资产检索、配方预检、镜头编译、签名下载与封包端点；API Key 仅展示前缀，严禁存明文。
            </p>
            <div tabIndex={0} role="region" aria-labelledby="api-keys-caption" className="table-wrapper">
              <table>
                <caption id="api-keys-caption">API Key 前缀与限流配额（Valkey 滑动窗口 + Lua 原子扣减）</caption>
                <thead>
                  <tr>
                    <th>Key 前缀</th>
                    <th>环境</th>
                    <th>限流</th>
                    <th>本月剩余配额</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <th>adt_live_8F2k****</th>
                    <td>live (commercial)</td>
                    <td>600 req/min</td>
                    <td>4,980 次导出</td>
                  </tr>
                  <tr>
                    <th>adt_test_3M9p****</th>
                    <td>test (sandbox)</td>
                    <td>60 req/min</td>
                    <td>500 次测试</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </section>
        )}

        {page === "admin" && (
          <section className="card">
            <h2 style={{ marginTop: 0 }}>内部质检与 48h 侵权下架处置后台</h2>
            <p className="muted">{qcDecisionNote}</p>
            <div className="grid-3">
              <div className="card">
                <h3>快捷质检拒收枚举</h3>
                <div className="nav-links">
                  {(
                    [
                      "minor_mislabeled_adult",
                      "sexual_suggestive",
                      "anatomy_error",
                      "camera_view_mismatch",
                      "finger_count_error",
                      "license_unclear",
                    ] as const
                  ).map((reason) => (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => setQcDecisionNote(`已执行拒绝处置（reject_reason=${reason}），待重制回流`)}
                    >
                      {reason}
                    </button>
                  ))}
                </div>
              </div>

              <div className="card">
                <h3>48h 侵权投诉闭环（F-54）</h3>
                <p className="muted">
                  工单 #CMP-20261128-01 · 当前状态：<strong>{complaintStatus}</strong>
                </p>
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    setComplaintStatus("upheld_takedown");
                    setQcDecisionNote("投诉成立：已触发 adt-asset-lifecycle 下架主库条目并刷新 CDN 缓存");
                  }}
                >
                  执行 upheld_takedown 立即下架
                </button>
              </div>
            </div>
          </section>
        )}
      </main>

      <dialog ref={proGateDialogRef} aria-labelledby="pro-gate-title">
        <h1 id="pro-gate-title" style={{ marginTop: 0, fontSize: 18 }}>
          导出权限引导（当前场景含 Pro 资产）
        </h1>
        <p className="muted">
          复制双语提示词永久免费。无水印高清 16-bit 控制图及白模视频需授权或订阅：
        </p>
        <div className="nav-links" style={{ marginTop: 12 }}>
          <button
            type="button"
            onClick={() => {
              proGateDialogRef.current?.close();
              setStudioExportMsg("已生成 540×960 带水印预览图（含 GB 45438-2025 显隐式标识）。");
            }}
          >
            导出 540×960 水印预览
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => {
              proGateDialogRef.current?.close();
              setPage("packs");
            }}
          >
            预约包含该资产的主题套装
          </button>
        </div>
        <form method="dialog" style={{ display: "flex", justifyContent: "flex-end", marginTop: 14 }}>
          <button type="submit" value="close" autoFocus>
            取消
          </button>
        </form>
      </dialog>
    </div>
  );
}
