import { Badge, Button } from "@zsx/ui";
import { Film, GitBranch, Layers, Scissors, Sparkles } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Locale } from "../i18n.js";
import { resolveTimebase, type Project, type Shot } from "@zsx/spec";
import {
  addEpisode,
  addPhysicalLocation,
  applyAssetVersionUpdate,
  buildAssetDependencyManifest,
  finalizeShot,
  listEpisodeStructure,
  previewAssetUpdateImpact,
  resolveSceneContinuityPredecessor,
  setSceneContinuityAnchor,
  upsertNarrativeScene,
  verifyUmbrellaCompileD4Isolation,
  verifyUmbrellaHandoverContinuity,
} from "../utils/episodic-assets.js";
import {
  VIDEO_REVERSE_FIXTURE,
  addManualSupplement,
  analyzeVideoCutsAndKeyframes,
  applyVideoReverseToShot,
  buildBorrowCameraRainNightIntent,
  computeShotMultiTrackTiming,
  handleVideoDecodeFailure,
  patchShotTimelineClip,
  type DecoupledVideoIntent,
} from "../utils/video-reverse.js";
import type { LexiconRegistry } from "@zsx/lexicon";

export interface EpisodicAssetPanelProps {
  readonly locale: Locale;
  readonly project: Project;
  readonly registry: LexiconRegistry;
  readonly onProjectChange?: ((updater: (prev: Project) => Project) => Promise<unknown> | void) | undefined;
}

/** C2/T17: script -> episode -> scene -> shot hierarchy, physical locations, story continuity
 * anchors, versioned assets, update-impact preview and finalized-shot protection. */
function pickDefaultAssetAndVersion(project: Project): { assetId: string; versionId: string } {
  const versions = project.assetVersions ?? [];
  if (versions.length === 0) return { assetId: "", versionId: "" };
  const byAsset = new Map<string, typeof versions>();
  for (const v of versions) {
    const list = byAsset.get(v.assetId) ?? [];
    list.push(v);
    byAsset.set(v.assetId, list);
  }
  // Prefer an asset that has multiple versions so update preview is meaningful; fallback to first asset.
  const multi = [...byAsset.entries()].find(([, list]) => list.length >= 2);
  if (multi) {
    const list = multi[1];
    return { assetId: multi[0], versionId: list[list.length - 1]!.id };
  }
  return { assetId: versions[0]!.assetId, versionId: versions[0]!.id };
}

export function EpisodicAssetPanel({ locale, project, registry, onProjectChange }: EpisodicAssetPanelProps) {
  const isEn = locale === "en-US";
  const projectIdRef = useRef(project.id);
  const [initialAsset] = useState(() => pickDefaultAssetAndVersion(project));
  const [notice, setNotice] = useState<string | null>(null);
  const [selectedAssetId, setSelectedAssetId] = useState<string>(initialAsset.assetId);
  const [targetVersionId, setTargetVersionId] = useState<string>(initialAsset.versionId);
  const [selectedUpdateShots, setSelectedUpdateShots] = useState<readonly string[]>([]);
  const [episodeName, setEpisodeName] = useState("");
  const [sceneName, setSceneName] = useState("");
  const [locationName, setLocationName] = useState("");
  const [showManifest, setShowManifest] = useState(false);

  const structure = useMemo(() => listEpisodeStructure(project), [project]);
  const continuity = useMemo(() => verifyUmbrellaHandoverContinuity(project), [project]);
  // P2-1: use the registry passed via props for compile verification.
  const compileCheck = useMemo(() => verifyUmbrellaCompileD4Isolation(project, registry), [project, registry]);
  const versions = useMemo(() => project.assetVersions ?? [], [project.assetVersions]);
  const assetIds = [...new Set(versions.map((v) => v.assetId))];
  const versionsForAsset = versions.filter((v) => v.assetId === selectedAssetId);
  const impact = useMemo(
    () => previewAssetUpdateImpact(project, selectedAssetId, targetVersionId),
    [project, selectedAssetId, targetVersionId],
  );
  const manifest = useMemo(() => buildAssetDependencyManifest(project, "2026-12-25T00:00:00.000Z"), [project]);

  // Sync selected asset/version with the current project's actual assetVersions on project switch or removal.
  useEffect(() => {
    const availableAssetIds = new Set(versions.map((v) => v.assetId));
    const switched = project.id !== projectIdRef.current;
    projectIdRef.current = project.id;
    if (switched) {
      setEpisodeName("");
      setSceneName("");
      setLocationName("");
      setNotice(null);
      setShowManifest(false);
    }
    if (switched || !availableAssetIds.has(selectedAssetId)) {
      const next = pickDefaultAssetAndVersion(project);
      setSelectedAssetId(next.assetId);
      setTargetVersionId(next.versionId);
      setSelectedUpdateShots((prev) => (prev.length === 0 ? prev : []));
      return;
    }
    const candidates = versions.filter((v) => v.assetId === selectedAssetId);
    if (!candidates.some((v) => v.id === targetVersionId)) {
      setTargetVersionId(candidates[candidates.length - 1]?.id ?? "");
    }
  }, [project.id, versions, selectedAssetId, targetVersionId]);

  const apply = (updater: (prev: Project) => Project) => {
    if (onProjectChange) {
      void onProjectChange(updater);
    }
  };

  const handleAddEpisode = () => {
    const name = episodeName.trim() || `ep-${(project.episodes?.length ?? 0) + 1}`;
    apply((prev) => addEpisode(prev, { id: `ep-${(prev.episodes?.length ?? 0) + 1}`, name, order: prev.episodes?.length ?? 0 }));
    setEpisodeName("");
    setNotice(isEn ? `Added episode ${name}.` : `已添加集「${name}」。`);
  };

  const handleAddScene = () => {
    const name = sceneName.trim() || `scene-${(project.narrativeScenes?.length ?? 0) + 1}`;
    const firstLocation = project.locations?.[0]?.id;
    apply((prev) =>
      upsertNarrativeScene(prev, {
        id: `ns-${(prev.narrativeScenes?.length ?? 0) + 1}`,
        name,
        order: prev.narrativeScenes?.length ?? 0,
        ...(firstLocation !== undefined ? { locationId: firstLocation } : {}),
        ...(prev.episodes?.[0]?.id !== undefined ? { episodeId: prev.episodes[0].id } : {}),
      }),
    );
    setSceneName("");
    setNotice(isEn ? `Added narrative scene ${name}.` : `已添加叙事场「${name}」。`);
  };

  const handleAddLocation = () => {
    const name = locationName.trim() || `location-${(project.locations?.length ?? 0) + 1}`;
    apply((prev) =>
      addPhysicalLocation(prev, { id: `loc-${(prev.locations?.length ?? 0) + 1}`, name, elements: [] }),
    );
    setLocationName("");
    setNotice(isEn ? `Added physical location ${name}.` : `已添加物理地点「${name}」。`);
  };

  const handleAnchor = (sceneId: string, targetSceneId: string) => {
    apply((prev) => setSceneContinuityAnchor(prev, sceneId, targetSceneId || undefined));
    setNotice(isEn ? `Scene ${sceneId} continuity anchor -> ${targetSceneId || "none"}.` : `叙事场 ${sceneId} 承接点 -> ${targetSceneId || "无"}。`);
  };

  const handlePreview = () => {
    setSelectedUpdateShots(impact.updatableShots);
    setNotice(
      isEn
        ? `Impact preview: ${impact.affectedShots.length} shot(s), ${impact.skippedFinalized.length} finalized skipped.`
        : `影响预览：受影响 ${impact.affectedShots.length} 镜，已定版跳过 ${impact.skippedFinalized.length} 镜。`,
    );
  };

  const handleApplyUpdate = () => {
    const res = applyAssetVersionUpdate(project, selectedAssetId, targetVersionId, selectedUpdateShots);
    apply((prev) => prev.id === project.id ? applyAssetVersionUpdate(prev, selectedAssetId, targetVersionId, selectedUpdateShots).project : prev);
    setNotice(
      isEn
        ? `Updated ${res.updatedShots.length} selected shot(s); skipped finalized ${res.skippedFinalized.length}.`
        : `已更新选定 ${res.updatedShots.length} 镜；跳过已定版 ${res.skippedFinalized.length} 镜。`,
    );
  };

  const toggleUpdateShot = (shotId: string) => {
    setSelectedUpdateShots((prev) =>
      prev.includes(shotId) ? prev.filter((id) => id !== shotId) : [...prev, shotId],
    );
  };

  const handleFinalize = (shotId: string) => {
    apply((prev) => finalizeShot(prev, shotId, "2026-12-25T00:00:00.000Z"));
    setNotice(isEn ? `Finalized ${shotId}; historical bindings locked.` : `已定版 ${shotId}，历史绑定锁定。`);
  };

  return (
    <section
      data-testid="episodic-asset-panel"
      aria-label={isEn ? "Episodes & versioned assets" : "剧集结构与版本化资产"}
      className="mx-3 mb-3 flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-[11px]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-semibold text-[var(--zsx-text-primary)]">
          <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isEn ? "Episodes & Versioned Assets (C2 / T17)" : "剧集结构与版本化资产（C2 / T17）"}</span>
        </span>
        <Badge variant="muted" className="zsx-mono text-[10px]" data-testid="episodic-consistency-badge">
          {continuity.consistent ? (isEn ? "consistent" : "一致") : (isEn ? "issues" : "不一致")}
        </Badge>
      </div>
      {notice && (
        <p role="status" data-testid="episodic-notice" className="text-[10px] text-[var(--zsx-warning)]">{notice}</p>
      )}
      <div data-testid="episode-structure" className="flex flex-col gap-1 text-[10px]">
        {structure.map((node) => (
          <div key={node.episode.id} data-testid={`episode-node-${node.episode.id}`} className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-1.5">
            <div className="zsx-mono font-semibold">
              {node.episode.id} · {typeof node.episode.name === "string" ? node.episode.name : (isEn ? node.episode.name.en : node.episode.name.zh)}
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              {node.narrativeScenes.map((scene) => (
                <span key={scene.id} data-testid={`narrative-scene-${scene.id}`} className="rounded bg-[var(--zsx-bg-muted)] px-1 py-0.5">
                  {scene.id} → {scene.locationId ?? "-"} · {scene.storyOrder ?? "linear"}
                </span>
              ))}
            </div>
            <div className="mt-1 text-[var(--zsx-text-secondary)]">shots: {node.shotIds.join(", ") || "-"}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <input data-testid="episode-name-input" value={episodeName} onChange={(e) => setEpisodeName(e.target.value)} placeholder={isEn ? "new episode name" : "新集名称"} className="h-7 w-28 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1 text-[11px]" />
        <Button variant="outline" size="xs" data-testid="episode-add-btn" onClick={handleAddEpisode}>{isEn ? "Add episode" : "添加集"}</Button>
        <input data-testid="scene-name-input" value={sceneName} onChange={(e) => setSceneName(e.target.value)} placeholder={isEn ? "new scene name" : "新叙事场名称"} className="h-7 w-28 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1 text-[11px]" />
        <Button variant="outline" size="xs" data-testid="scene-add-btn" onClick={handleAddScene}>{isEn ? "Add narrative scene" : "添加叙事场"}</Button>
        <input data-testid="location-name-input" value={locationName} onChange={(e) => setLocationName(e.target.value)} placeholder={isEn ? "physical location" : "物理地点名称"} className="h-7 w-28 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1 text-[11px]" />
        <Button variant="outline" size="xs" data-testid="location-add-btn" onClick={handleAddLocation}>{isEn ? "Add physical location" : "添加物理地点"}</Button>
      </div>
      <div className="flex flex-col gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-1.5 text-[10px]">
        <span className="font-semibold">{isEn ? "Story continuity anchors" : "故事承接点"}</span>
        {(project.narrativeScenes ?? []).map((scene) => {
          const pred = resolveSceneContinuityPredecessor(project, scene.id);
          return (
            <div key={scene.id} data-testid={`continuity-row-${scene.id}`} className="flex flex-wrap items-center gap-1">
              <span className="zsx-mono">{scene.id}</span>
              <select
                data-testid={`continuity-anchor-select-${scene.id}`}
                value={scene.continuityFromSceneId ?? ""}
                onChange={(e) => handleAnchor(scene.id, e.target.value)}
                className="h-6 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1"
              >
                <option value="">—</option>
                {(project.narrativeScenes ?? []).filter((s) => s.id !== scene.id).map((s) => (
                  <option key={s.id} value={s.id}>{s.id}</option>
                ))}
              </select>
              <span data-testid={`continuity-resolved-${scene.id}`} className="text-[var(--zsx-text-secondary)]">{pred.predecessorSceneId ?? pred.reason}</span>
            </div>
          );
        })}
      </div>
      <div className="flex flex-col gap-1 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-1.5 text-[10px]">
        <span className="flex items-center gap-1 font-semibold"><Layers className="h-3 w-3" aria-hidden="true" />{isEn ? "Versioned assets & update impact preview" : "版本化资产与更新影响预览"}</span>
        <div className="flex flex-wrap items-center gap-1">
          <select
            data-testid="asset-select"
            value={selectedAssetId}
            onChange={(e) => {
              setSelectedAssetId(e.target.value);
              setSelectedUpdateShots([]);
              const first = versions.find((v) => v.assetId === e.target.value);
              setTargetVersionId(first?.id ?? "");
            }}
            className="h-6 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1"
          >
            {assetIds.map((id) => (
              <option key={id} value={id}>{id}</option>
            ))}
          </select>
          <select
            data-testid="asset-target-version-select"
            value={targetVersionId}
            onChange={(e) => { setTargetVersionId(e.target.value); setSelectedUpdateShots([]); }}
            className="h-6 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1"
          >
            {versionsForAsset.map((v) => (
              <option key={v.id} value={v.id}>{v.id}</option>
            ))}
          </select>
          <Button variant="outline" size="xs" data-testid="asset-preview-impact-btn" onClick={handlePreview}>{isEn ? "Preview impact" : "预览影响范围"}</Button>
          <Button variant="default" size="xs" data-testid="asset-apply-update-btn" onClick={handleApplyUpdate}>{isEn ? "Apply to selected" : "仅更新选定"}</Button>
        </div>
        <div data-testid="asset-impact-summary" className="text-[var(--zsx-text-secondary)]">
          affected: {impact.affectedShots.join(", ") || "-"} · finalized skipped: {impact.skippedFinalized.join(", ") || "-"}
        </div>
        <div className="flex flex-wrap gap-1">
          {project.shots.map((shot) => (
            <label key={shot.id} data-testid={`asset-update-scope-${shot.id}`} className="flex items-center gap-1 rounded bg-[var(--zsx-bg-muted)] px-1 py-0.5">
              <input
                type="checkbox"
                data-testid={`asset-update-checkbox-${shot.id}`}
                checked={selectedUpdateShots.includes(shot.id)}
                onChange={() => toggleUpdateShot(shot.id)}
              />
              <span className="zsx-mono">{shot.id}{shot.finalized ? " (finalized)" : ""}</span>
            </label>
          ))}
        </div>
        <div className="flex flex-wrap gap-1">
          {project.shots.filter((s) => !s.finalized).map((shot) => (
            <Button key={shot.id} variant="outline" size="xs" data-testid={`finalize-shot-${shot.id}`} onClick={() => handleFinalize(shot.id)}>
              {isEn ? `Finalize ${shot.id}` : `定版 ${shot.id}`}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button variant="outline" size="xs" data-testid="asset-manifest-toggle" onClick={() => setShowManifest((v) => !v)}>
          {isEn ? "Dependency manifest" : "依赖清单"}
        </Button>
        <Badge variant="muted" className="zsx-mono text-[10px]" data-testid="asset-version-count">{versions.length}</Badge>
      </div>
      {showManifest && (
        <pre data-testid="asset-manifest-json" className="zsx-scroll max-h-40 overflow-auto rounded bg-[var(--zsx-bg-canvas)] p-1.5 text-[9px]">
          {JSON.stringify(manifest, null, 2)}
        </pre>
      )}
      <p data-testid="episodic-d4-check" className="text-[10px] text-[var(--zsx-text-secondary)]">
        D4 isolated: {compileCheck.isolated ? "yes" : "no"} · shots: {compileCheck.sequence.shots.length}
      </p>
    </section>
  );
}

export interface VideoReversePanelProps {
  readonly clipId?: string | undefined;
  readonly locale: Locale;
  readonly project: Project;
  readonly shot: Shot;
  readonly onProjectChange?: ((updater: (prev: Project) => Project) => Promise<unknown> | void) | undefined;
}

/** C3/T18: video cut/keyframe reverse inference, decoupled edit intents, multi-track timing.
 * Persists source in/out, timeline position, speed, interpolation, volume, transitions,
 * color grade and tracks on the project timeline (D4 params, never prompt text). */
function intentFromShot(shot: Shot): DecoupledVideoIntent {
  return {
    keepOriginalClip: shot.videoIntent?.keepOriginalClip ?? false,
    borrowMotion: shot.videoIntent?.borrowMotion ?? false,
    borrowCamera: shot.videoIntent?.borrowCamera ?? false,
    changeStyle: shot.videoIntent?.changeStyle ?? false,
    ...(shot.videoIntent?.targetStyleNote !== undefined ? { targetStyleNote: shot.videoIntent.targetStyleNote } : {}),
    ...(shot.videoIntent?.cameraNote !== undefined ? { cameraNote: shot.videoIntent.cameraNote } : {}),
  };
}

function analysisFromShot(shot: Shot) {
  return shot.videoAnalysis
    ? (() => {
        const base = analyzeVideoCutsAndKeyframes({
          durationSec: shot.videoAnalysis.sourceDurationSec ?? VIDEO_REVERSE_FIXTURE.durationSec,
          fps: shot.videoAnalysis.fps ?? shot.videoAnalysis.timebase?.fps ?? VIDEO_REVERSE_FIXTURE.fps,
          cutPoints: shot.videoAnalysis.cutPoints,
          keyframes: shot.videoAnalysis.keyframes.map((k) => k.timeSec),
          manualSupplements: shot.videoAnalysis.manualSupplements,
          decodeFailed: shot.videoAnalysis.decodeFailed,
          ...(shot.videoAnalysis.decodeError !== undefined ? { decodeError: shot.videoAnalysis.decodeError } : {}),
        });
        // Preserve original per-keyframe provenance (auto vs manual); never flatten manual points into auto.
        return {
          ...base,
          timebase: resolveTimebase({ fps: base.fps, timebase: shot.videoAnalysis.timebase }),
          sourceInSec: shot.videoAnalysis.sourceInSec ?? base.sourceInSec,
          sourceOutSec: shot.videoAnalysis.sourceOutSec ?? base.sourceOutSec,
          keyframes: shot.videoAnalysis.keyframes
            .map((k) => ({ timeSec: k.timeSec, source: k.source }))
            .slice()
            .sort((a, b) => a.timeSec - b.timeSec),
          manualSupplements: [...shot.videoAnalysis.manualSupplements],
        };
      })()
    : analyzeVideoCutsAndKeyframes({
        durationSec: VIDEO_REVERSE_FIXTURE.durationSec,
        fps: VIDEO_REVERSE_FIXTURE.fps,
        cutPoints: VIDEO_REVERSE_FIXTURE.cutPoints,
        keyframes: VIDEO_REVERSE_FIXTURE.keyframes,
      });
}

export function VideoReversePanel({ locale, project, shot, clipId, onProjectChange }: VideoReversePanelProps) {
  const isEn = locale === "en-US";
  const [notice, setNotice] = useState<string | null>(null);
  const [manualTime, setManualTime] = useState("3.75");
  const timing = useMemo(() => computeShotMultiTrackTiming(project, shot, clipId), [project, shot, clipId]);
  const clip = project.timeline.clips.find(c => c.shotId === shot.id && (!clipId || c.clipId === clipId));
  const [startSec, setStartSec] = useState(String(timing.timelineStartSec));
  const [inSec, setInSec] = useState(String(timing.sourceInSec));
  const [outSec, setOutSec] = useState(String(timing.sourceOutSec));
  const [speed, setSpeed] = useState(String(timing.speed));
  const [volume, setVolume] = useState(String(timing.volume));
  const [interpolation, setInterpolation] = useState<"linear" | "smooth" | "ease_in" | "ease_out" | "step">(
    clip?.interpolation ?? "linear",
  );
  const [colorGrade, setColorGrade] = useState(timing.colorGrade);
  const [transitionIn, setTransitionIn] = useState(timing.transitionIn ?? "cut");
  const [intent, setIntent] = useState<DecoupledVideoIntent>(() => intentFromShot(shot));
  const [analysis, setAnalysis] = useState(() => analysisFromShot(shot));
  const externalKey = JSON.stringify({
    projectId: project.id,
    shotId: shot.id,
    startSec: timing.timelineStartSec,
    speed: clip?.speed ?? 1,
    volume: clip?.volume ?? 1,
    interpolation: clip?.interpolation ?? "linear",
    colorGrade: clip?.colorGrade ?? "none",
    transitionIn: clip?.transitionIn ?? "cut",
    sourceIn: timing.sourceInSec,
    sourceOut: timing.sourceOutSec,
    intent: shot.videoIntent ?? null,
    analysis: shot.videoAnalysis ?? null,
  });
  const lastExternalKeyRef = useRef<string>(externalKey);
  const lastIdentityRef = useRef<string>(`${project.id}:${shot.id}`);

  // Sync when switching project/shot, or when external project state for this shot changes.
  useEffect(() => {
    const identity = `${project.id}:${shot.id}`;
    const identityChanged = lastIdentityRef.current !== identity;
    const externalChanged = lastExternalKeyRef.current !== externalKey;
    if (!identityChanged && !externalChanged) return;
    lastIdentityRef.current = identity;
    lastExternalKeyRef.current = externalKey;
    setStartSec(String(timing.timelineStartSec));
    setInSec(String(timing.sourceInSec));
    setOutSec(String(timing.sourceOutSec));
    setSpeed(String(timing.speed));
    setVolume(String(timing.volume));
    setInterpolation(clip?.interpolation ?? "linear");
    setColorGrade(timing.colorGrade);
    setTransitionIn(timing.transitionIn ?? "cut");
    setIntent(intentFromShot(shot));
    setAnalysis(analysisFromShot(shot));
    if (identityChanged) {
      setManualTime("3.75");
      setNotice(null);
    }
  }, [project.id, shot, clip, timing, externalKey]);

  const apply = (updater: (prev: Project) => Project) => {
    if (onProjectChange) void onProjectChange(updater);
  };

  const persist = (nextAnalysis = analysis, nextIntent = intent) => {
    apply((prev) => applyVideoReverseToShot(prev, shot.id, { analysis: nextAnalysis, intent: nextIntent }));
  };

  const handleAddManual = () => {
    const t = Number(manualTime);
    if (!Number.isFinite(t)) return;
    const next = addManualSupplement(analysis, t);
    setAnalysis(next);
    // Persist manualSupplements explicitly (addManualSupplement tracks manualSupplements separately from auto/manual merge).
    apply((prev) => {
      const updated = applyVideoReverseToShot(prev, shot.id, { analysis: next, intent });
      return {
        ...updated,
        shots: updated.shots.map((s) =>
          s.id === shot.id && s.videoAnalysis
            ? { ...s, videoAnalysis: { ...s.videoAnalysis, manualSupplements: [...next.manualSupplements] } }
            : s,
        ),
      };
    });
    setNotice(isEn ? `Added manual supplement at ${t}s.` : `已在 ${t}s 人工补点。`);
  };

  const handleDecodeFailure = () => {
    const next = handleVideoDecodeFailure(analysis, "simulated decode failure");
    setAnalysis(next);
    persist(next, intent);
    setNotice(isEn ? "Decode failed: original edit aborted; original file retained for review." : "解码失败：已中止原视频编辑，保留原文件可回看。");
  };

  const handleBorrowCameraRainNight = () => {
    const next = buildBorrowCameraRainNightIntent("雨夜场景");
    setIntent(next);
    persist(analysis, next);
    setNotice(isEn ? "Intent: borrow slow push-in camera only, change to rain-night scene." : "意图：仅借慢推运镜，换为雨夜场景。");
  };

  const toggleIntent = (key: "keepOriginalClip" | "borrowMotion" | "borrowCamera" | "changeStyle") => {
    const next = { ...intent, [key]: !intent[key] };
    setIntent(next);
    persist(analysis, next);
  };

  const handleSaveTiming = () => {
    // Only commit edits. An inferred out point must follow subsequent speed/trim changes.
    const res = patchShotTimelineClip(project, shot.id, {
      ...(Number(startSec) !== timing.timelineStartSec ? { startSec: Number(startSec) } : {}),
      ...(Number(inSec) !== timing.sourceInSec ? { inSec: Number(inSec) } : {}),
      ...(Number(outSec) !== timing.sourceOutSec ? { outSec: Number(outSec) } : {}),
      ...(Number(speed) !== timing.speed ? { speed: Number(speed) } : {}),
      ...(Number(volume) !== timing.volume ? { volume: Number(volume) } : {}),
      ...(interpolation !== timing.interpolation ? { interpolation } : {}),
      ...(colorGrade !== timing.colorGrade ? { colorGrade: colorGrade.trim() || "none" } : {}),
      ...(transitionIn !== (timing.transitionIn ?? "cut") ? { transitionIn: transitionIn.trim() || "cut" } : {}),
    }, clipId);
    if (res.errors.length > 0) {
      setNotice(res.errors.join("; "));
      return;
    }
    if (res.project !== project) apply(() => res.project);
    setNotice(isEn ? "Saved multi-track timing fields." : "已保存多轨道时间参数。");
  };

  return (
    <section
      data-testid="video-reverse-panel"
      aria-label={isEn ? "Video reverse & multi-track timing" : "视频反推与多轨道时间基准"}
      className="mx-3 mb-3 flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-[11px]"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-semibold text-[var(--zsx-text-primary)]">
          <Film className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{isEn ? "Video Reverse & Multi-Track (C3 / T18)" : "视频反推与多轨道（C3 / T18）"}</span>
        </span>
        <Badge variant="muted" className="zsx-mono text-[10px]" data-testid="video-timebase-badge">
          {timing.fps}fps · {timing.timebase.ticksPerSecond}tps
        </Badge>
      </div>
      {notice && (
        <p role="status" data-testid="video-reverse-notice" className="text-[10px] text-[var(--zsx-warning)]">{notice}</p>
      )}
      <div data-testid="video-analysis-summary" className="zsx-mono text-[10px] text-[var(--zsx-text-secondary)]">
        cuts: {analysis.cutPoints.join(", ") || "-"} · keyframes: {analysis.keyframes.map((k) => `${k.timeSec}${k.source === "manual" ? "*" : ""}`).join(", ") || "-"} · decodeFailed: {String(analysis.decodeFailed)}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <input data-testid="video-manual-time-input" value={manualTime} onChange={(e) => setManualTime(e.target.value)} className="h-7 w-16 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] px-1 text-[11px]" />
        <Button variant="outline" size="xs" data-testid="video-manual-supplement-btn" onClick={handleAddManual}>{isEn ? "Manual supplement" : "人工补点"}</Button>
        <Button variant="outline" size="xs" data-testid="video-decode-failure-btn" onClick={handleDecodeFailure}>{isEn ? "Simulate decode failure" : "模拟解码失败"}</Button>
      </div>
      <div data-testid="video-intent-options" className="flex flex-wrap gap-1.5">
        <label className="flex items-center gap-1 rounded bg-[var(--zsx-bg-muted)] px-1 py-0.5 text-[10px]">
          <input type="checkbox" data-testid="video-intent-keep-original" checked={intent.keepOriginalClip} onChange={() => toggleIntent("keepOriginalClip")} />
          <span>{isEn ? "Keep original clip" : "保留原片"}</span>
        </label>
        <label className="flex items-center gap-1 rounded bg-[var(--zsx-bg-muted)] px-1 py-0.5 text-[10px]">
          <input type="checkbox" data-testid="video-intent-borrow-motion" checked={intent.borrowMotion} onChange={() => toggleIntent("borrowMotion")} />
          <span>{isEn ? "Borrow motion" : "借动作"}</span>
        </label>
        <label className="flex items-center gap-1 rounded bg-[var(--zsx-bg-muted)] px-1 py-0.5 text-[10px]">
          <input type="checkbox" data-testid="video-intent-borrow-camera" checked={intent.borrowCamera} onChange={() => toggleIntent("borrowCamera")} />
          <span>{isEn ? "Borrow camera" : "借运镜"}</span>
        </label>
        <label className="flex items-center gap-1 rounded bg-[var(--zsx-bg-muted)] px-1 py-0.5 text-[10px]">
          <input type="checkbox" data-testid="video-intent-change-style" checked={intent.changeStyle} onChange={() => toggleIntent("changeStyle")} />
          <span>{isEn ? "Change style" : "换风格"}</span>
        </label>
        <Button variant="outline" size="xs" data-testid="video-intent-borrow-camera-rain-night-btn" onClick={handleBorrowCameraRainNight}>
          <Sparkles className="h-3 w-3" aria-hidden="true" />
          <span>{isEn ? "Borrow slow push-in + rain night" : "只借慢推 + 换雨夜"}</span>
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-1.5 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-1.5 text-[10px]">
        <label className="flex items-center gap-1">
          <span>start</span>
          <input data-testid="video-start-sec-input" value={startSec} onChange={(e) => setStartSec(e.target.value)} className="h-6 w-16 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1" />
        </label>
        <label className="flex items-center gap-1">
          <span>in</span>
          <input data-testid="video-in-sec-input" value={inSec} onChange={(e) => setInSec(e.target.value)} className="h-6 w-16 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1" />
        </label>
        <label className="flex items-center gap-1">
          <span>out</span>
          <input data-testid="video-out-sec-input" value={outSec} onChange={(e) => setOutSec(e.target.value)} className="h-6 w-16 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1" />
        </label>
        <label className="flex items-center gap-1">
          <span>speed</span>
          <input data-testid="video-speed-input" value={speed} onChange={(e) => setSpeed(e.target.value)} className="h-6 w-16 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1" />
        </label>
        <label className="flex items-center gap-1">
          <span>vol</span>
          <input data-testid="video-volume-input" value={volume} onChange={(e) => setVolume(e.target.value)} className="h-6 w-16 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1" />
        </label>
        <label className="flex items-center gap-1">
          <span>interp</span>
          <select data-testid="video-interpolation-select" value={interpolation} onChange={(e) => setInterpolation(e.target.value as typeof interpolation)} className="h-6 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1">
            <option value="linear">linear</option>
            <option value="smooth">smooth</option>
            <option value="ease_in">ease_in</option>
            <option value="ease_out">ease_out</option>
            <option value="step">step</option>
          </select>
        </label>
        <label className="flex items-center gap-1">
          <span>grade</span>
          <input data-testid="video-color-grade-input" value={colorGrade} onChange={(e) => setColorGrade(e.target.value)} className="h-6 w-20 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1" />
        </label>
        <label className="flex items-center gap-1">
          <span>in-trans</span>
          <input data-testid="video-transition-input" value={transitionIn} onChange={(e) => setTransitionIn(e.target.value)} className="h-6 w-16 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-1" />
        </label>
        <Button variant="default" size="xs" data-testid="video-save-timing-btn" disabled={shot.finalized} onClick={handleSaveTiming}>{isEn ? "Save timing" : "保存时间参数"}</Button>
      </div>
      <div data-testid="video-timing-summary" className="zsx-mono text-[10px] text-[var(--zsx-text-secondary)]">
        src: {timing.sourceInFrame}-{timing.sourceOutFrame}f · tl: {timing.timelineStartFrame}-{timing.timelineEndFrame}f · tracks: clip {timing.tracks.clip}/action {timing.tracks.action}/camera {timing.tracks.camera}/audio {timing.tracks.audio}/subtitle {timing.tracks.subtitle}
      </div>
      <div data-testid="video-track-strip" className="flex flex-wrap gap-1 text-[10px]">
        {(["clip", "action", "camera", "audio", "subtitle"] as const).map((track) => (
          <span key={track} className="rounded bg-[var(--zsx-bg-muted)] px-1 py-0.5">
            <Scissors className="mr-1 inline h-2.5 w-2.5" aria-hidden="true" />
            {track} #{timing.tracks[track]}
          </span>
        ))}
      </div>
    </section>
  );
}
