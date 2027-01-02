/// <reference types="vite/client" />
import { ProjectArchiveMappingError, type Project, type VideoRetakeReceipt } from "@zsx/spec";
import { Badge, Button } from "@zsx/ui";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Locale } from "../i18n.js";
import offlineTool from "../tools/zsx-retake.py?raw";
import { triggerFileDownload } from "../utils/download.js";
import { MAX_LOCAL_MEDIA_FILE_BYTES } from "../utils/media-intake.js";
import {
  isDesktopNativeRuntime,
  ProjectArchiveError,
  serializeProjectArchive,
} from "../utils/platform-bridge.js";
import { resolveTimelineClips } from "../utils/project-timeline.js";
import {
  applyVideoRetake,
  buildVideoJob,
  DamagedVideoError,
  resolveVideoVersion,
  restoreVideoAsset,
  selectVideoVersion,
  validVideoRange,
  verifyVideoFiles,
  videoTarget,
  type VideoJob,
} from "../utils/video-retake.js";

interface Props {
  locale: Locale;
  project: Project;
  shotId: string;
  clipId?: string | undefined;
  preservedUnknown?: Readonly<Record<string, unknown>> | undefined;
  onProjectChange: (updater: (prev: Project) => Project) => void;
  onCommitProject?: ((previous: Project, next: Project) => Promise<boolean>) | undefined;
}

const field =
  "w-full min-w-0 rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-1";
const errors: Record<string, [string, string]> = {
  ambiguous_unknown_mapping: [
    "重复标识使未知字段无法唯一对应到原条目，无法无损保存。请保留原工程，在创建它的版本中处理重复标识后再导入。",
    "Duplicate identifiers prevent matching unknown fields to their original entries. Keep the original project. Resolve duplicates in the originating editor and import again.",
  ],
  locked: ["镜头或画面轨已锁定。", "The shot or video track is locked."],
  restricted: ["素材或其来源已受限，请核查许可。", "A source is restricted. Check media rights."],
  repair: [
    "文件与历史摘要不符，请选择原始 MP4。",
    "This file differs from the history. Select the original MP4.",
  ],
  file: [
    "请选择可读的本地 MP4，每份不超过 5 MiB。",
    "Choose a readable local MP4 up to 5 MiB each.",
  ],
  range: [
    "请核对源片范围、替换片长度和画面尺寸。",
    "Check source range, patch length and dimensions.",
  ],
  decode: [
    "本机无法解码。请保留原片并检查编码或换用支持 H.264 的浏览器。",
    "Cannot decode. Keep the original and check H.264 playback support.",
  ],
  mismatch: [
    "文件或回执与当前任务不符，请重新选择本次输出的 MP4 和 JSON。",
    "Files do not match. Select the MP4 and JSON from this job together.",
  ],
  target: ["片段或版本不匹配，请重新选择。", "Clip or version mismatch. Select it again."],
  save: ["保存失败或工程已变化，原片与历史保持不变。", "Save failed or the project changed. The original and history are preserved."],
  too_large: ["备份将超过 25 MiB，请拆分工程。", "Backup exceeds 25 MiB. Split the project."],
};

async function readMp4(file?: File) {
  if (!file || file.size > MAX_LOCAL_MEDIA_FILE_BYTES || file.type !== "video/mp4")
    throw new Error("file");
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string" ? resolve(reader.result) : reject(new Error("file"));
    reader.onerror = reader.onabort = () => reject(new Error("file"));
    reader.readAsDataURL(file);
  });
}

// Loading one frame checks local playback compatibility. FFmpeg does the full comparison.
function previewInfo(uri: string) {
  return new Promise<{ width: number; height: number; duration: number }>((resolve, reject) => {
    const video = document.createElement("video");
    const timer = window.setTimeout(() => finish(false), 15000);
    function finish(ok: boolean) {
      window.clearTimeout(timer);
      video.onloadeddata = video.onerror = null;
      if (ok && video.videoWidth && video.videoHeight && Number.isFinite(video.duration)) {
        resolve({ width: video.videoWidth, height: video.videoHeight, duration: video.duration });
      } else reject(new Error("decode"));
      video.removeAttribute("src");
      video.load();
    }
    video.onloadeddata = () => finish(true);
    video.onerror = () => finish(false);
    video.preload = "auto";
    video.src = uri;
  });
}

function VideoPane({
  uri,
  frame,
  fps,
  label,
  filename,
}: {
  uri: string;
  frame: number;
  fps: number;
  label: string;
  filename: string;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const player = ref.current;
    if (!player) return undefined;
    const seek = () => {
      player.pause();
      player.currentTime = (frame + 0.5) / fps;
    };
    if (player.readyState >= 1) seek();
    else player.addEventListener("loadedmetadata", seek);
    return () => player.removeEventListener("loadedmetadata", seek);
  }, [uri, frame, fps]);
  return (
    <div className="min-w-0">
      <a download={filename} className="underline" href={uri}>
        {label} ↓ MP4
      </a>
      <video
        ref={ref}
        aria-label={label}
        controls
        playsInline
        className="w-full rounded"
        src={uri}
      />
    </div>
  );
}

export function LocalVideoRetakePanel(props: Props) {
  const { project, shotId, locale } = props;
  const en = locale === "en-US";
  const placements = resolveTimelineClips(project).flatMap((clip, index) =>
    clip.shotId === shotId ? [{ clip, index, key: clip.clipId ? "id:" + clip.clipId : "legacy:" + index }] : [],
  );
  const context = JSON.stringify([project.id, shotId, props.clipId]);
  const [selected, setSelected] = useState<{ context: string; key: string }>();
  useLayoutEffect(() => { setSelected(undefined); }, [context]);
  const key = selected?.context === context ? selected.key
    : props.clipId !== undefined ? "id:" + props.clipId : placements[0]?.key;
  const index = placements.find((item) => item.key === key)?.index;
  const target = useMemo(() => {
    if (index === undefined) return undefined;
    try {
      return videoTarget(project, shotId, index);
    } catch {
      return undefined;
    }
  }, [project, shotId, index]);
  if (isDesktopNativeRuntime()) {
    return (
      <p data-testid="video-retake-desktop" className="mx-3 mb-3 text-[11px]">
        {en
          ? "Video retakes require browser playback. Export a project backup, edit and compare in the browser, then import the revised backup here."
          : "桌面端无法预览内嵌视频。请将工程备份导入浏览器，完成视频返修和对比后，再将新版备份导回桌面端。"}
      </p>
    );
  }
  return (
    <section
      data-testid="video-retake-panel"
      className="mx-3 mb-3 flex flex-col gap-2 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-2.5 text-[11px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong>{en ? "Video frame replacement" : "视频区间返修"}</strong>
        <Badge variant="muted">{en ? "Offline post-production" : "离线 · 本地后期"}</Badge>
      </div>
      {placements.length > 0 && (
          <label>
            {en ? "Timeline clip" : "时间线片段"}
            <select
              data-testid="video-retake-clip"
              className={field}
              value={index === undefined ? "" : key}
              onChange={(e) => setSelected({ context, key: e.target.value })}
            >
              {index === undefined && <option value="">{en ? "Select a clip" : "请选择片段"}</option>}
              {placements.map(({ key: itemKey, index: i, clip }, ordinal) => (
                <option key={itemKey + ":" + i} value={itemKey}>
                  {en ? "Clip " : "片段 "}
                  {ordinal + 1} · {clip.startSec}s · {en ? "track" : "轨"}{" "}
                  {clip.clipTrackIndex ?? clip.trackIndex ?? 0}
                </option>
              ))}
            </select>
          </label>
      )}
      {target ? (
        <>
          <ClipEditor key={target.targetSha256} {...props} target={target} />
        </>
      ) : (
        <p role="alert">{errors["target"]![en ? 1 : 0]}</p>
      )}
    </section>
  );
}

function ClipEditor({
  project,
  locale,
  target,
  onProjectChange,
  onCommitProject,
  preservedUnknown,
}: Props & {
  target: ReturnType<typeof videoTarget>;
}) {
  const en = locale === "en-US";
  const { clip, timing } = target;
  const writeError = useMemo(() => {
    if (!preservedUnknown) return undefined;
    try {
      serializeProjectArchive(project, preservedUnknown);
      return undefined;
    } catch (reason) {
      if (reason instanceof ProjectArchiveMappingError || reason instanceof ProjectArchiveError)
        return reason.code;
      throw reason;
    }
  }, [project, preservedUnknown]);
  const locked = target.locked || Boolean(writeError);
  const { fps, sourceInFrame, sourceOutFrame } = timing;
  const history = clip.localVideoRetake;
  const versions = history?.versions ?? [];
  const active = versions.find((v) => v.id === history?.activeId);
  const [viewId, setViewId] = useState(history?.activeId);
  const view = versions.find((v) => v.id === viewId);
  const [source, setSource] = useState<File>();
  const [replacement, setReplacement] = useState<File>();
  const [start, setStart] = useState(String(sourceInFrame));
  const [end, setEnd] = useState(String(sourceInFrame + 1));
  const [authorized, setAuthorized] = useState(false);
  const [job, setJob] = useState<VideoJob & { preview: Awaited<ReturnType<typeof previewInfo>> }>();
  const [pending, setPending] = useState<{ receipt: VideoRetakeReceipt; uri: string }>();
  const [frame, setFrame] = useState(active?.receipt.startFrame ?? sourceInFrame);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const revision = useRef(0);
  const startFrame = start === "" ? NaN : Number(start);
  const endFrame = end === "" ? NaN : Number(end);
  const inRange = validVideoRange(target, startFrame, endFrame);
  const media = useMemo(() => {
    let damaged: DamagedVideoError | undefined;
    function resolve(id?: string) {
      if (!history) return undefined;
      try {
        return resolveVideoVersion(project, history, id).uri;
      } catch (reason) {
        if (reason instanceof DamagedVideoError) damaged ??= reason;
        return undefined;
      }
    }
    const original = resolve();
    const current = history?.activeId ? resolve(history.activeId) : original;
    const viewed = viewId === history?.activeId ? current : viewId ? resolve(viewId) : original;
    return { original, current, viewed, damaged };
  }, [project, history, viewId]);

  function resetJob() {
    revision.current++;
    setBusy(false);
    setError("");
    setAuthorized(false);
    setPending(undefined);
    setJob(undefined);
  }
  useLayoutEffect(() => {
    resetJob();
    return () => {
      revision.current++;
    };
  }, [project, preservedUnknown]);

  async function run(operation: () => Promise<() => void | Promise<void>>) {
    const token = ++revision.current;
    setBusy(true);
    setError("");
    try {
      const commit = await operation();
      if (token === revision.current) await commit();
    } catch (reason) {
      if (token !== revision.current) return;
      const code =
        reason instanceof ProjectArchiveError || reason instanceof ProjectArchiveMappingError
          ? reason.code
          : reason instanceof Error
            ? reason.message
            : "";
      setError(
        errors[code]?.[en ? 1 : 0] ??
          (en
            ? "Cannot complete the edit. Check files and try again."
            : "未能完成返修，请检查文件后重试。"),
      );
    } finally {
      if (token === revision.current) setBusy(false);
    }
  }

  async function commitProject(next: Project) {
    if (onCommitProject) {
      if (!await onCommitProject(project, next)) throw new Error("save");
    } else onProjectChange((prev) => (prev === project ? next : prev));
  }

  function exportJob() {
    setJob(undefined);
    setPending(undefined);
    void run(async () => {
      const next = await buildVideoJob(project, target, {
        source: history ? "" : await readMp4(source),
        replacement: await readMp4(replacement),
        startFrame,
        endFrame,
        authorized,
      });
      const [base, patch] = await Promise.all([
        previewInfo(next.request.base),
        previewInfo(next.request.replacement),
      ]);
      if (
        base.width !== patch.width ||
        base.height !== patch.height ||
        base.width < 16 ||
        base.height < 16 ||
        base.width > 1920 ||
        base.height > 1080 ||
        Math.max(base.duration, patch.duration) > 600 ||
        Math.round(base.duration * fps) < sourceOutFrame ||
        Math.round(patch.duration * fps) < endFrame - startFrame
      ) {
        throw new Error("range");
      }
      return () => {
        triggerFileDownload("job.json", next.json, "application/json");
        setJob({ ...next, preview: base });
        setFrame(startFrame);
      };
    });
  }

  function receive(files: File[]) {
    setPending(undefined);
    if (!job) return;
    void run(async () => {
      const report = files.find((file) => file.name.toLowerCase().endsWith(".json"));
      if (files.length !== 2 || !report || report.size > 8192) throw new Error("mismatch");
      const uri = await readMp4(files.find((file) => file !== report));
      const raw: unknown = JSON.parse(await report.text());
      const { receipt } = verifyVideoFiles(project, target, job, raw, uri);
      const info = await previewInfo(uri);
      if (
        info.width !== receipt.width ||
        info.height !== receipt.height ||
        info.width !== job.preview.width ||
        info.height !== job.preview.height ||
        Math.round(job.preview.duration * fps) !== receipt.frameCount ||
        Math.round(info.duration * fps) !== receipt.frameCount
      )
        throw new Error("mismatch");
      return () => {
        setPending({ receipt, uri });
        setFrame(startFrame);
      };
    });
  }

  function apply(saveNew: boolean, id?: string) {
    void run(async () => {
      let next: Project;
      if (saveNew && job && pending && authorized) {
        next = await applyVideoRetake(
          project,
          target,
          job,
          pending.receipt,
          pending.uri,
          preservedUnknown,
        );
      } else if (!saveNew && history) {
        await previewInfo(resolveVideoVersion(project, history, id).uri);
        next = await selectVideoVersion(project, target, id, preservedUnknown);
      } else throw new Error("target");
      return () => commitProject(next);
    });
  }

  function repair(file: File) {
    const { damaged } = media;
    if (!damaged) return;
    void run(async () => {
      if (file.size > MAX_LOCAL_MEDIA_FILE_BYTES || file.type !== "video/mp4")
        throw new Error("file");
      const next = await restoreVideoAsset(
        project,
        target,
        damaged.assetId,
        {
          name: file.name,
          mimeType: file.type,
          bytes: new Uint8Array(await file.arrayBuffer()),
        },
        preservedUnknown,
      );
      return () => commitProject(next);
    });
  }

  const reference =
    job?.request.base ??
    (target.locked && active && viewId !== active.id ? media.current : media.original);
  const compared = pending?.uri ?? (job ? undefined : media.viewed);
  const receipt = pending?.receipt ?? view?.receipt ?? history?.versions[0]?.receipt;
  const frameLimit = receipt?.frameCount ?? sourceOutFrame;
  const canExport =
    !busy &&
    !locked &&
    authorized &&
    inRange &&
    Boolean(replacement && (history ? media.current : source));
  return (
    <>
      <p>
        {fps} fps · {timing.speed}× · {en ? "source frames" : "源帧"} [{sourceInFrame},{" "}
        {sourceOutFrame})
      </p>
      {writeError && (
        <p role="alert" data-testid="video-retake-write-error">
          {errors[writeError]?.[en ? 1 : 0]}
        </p>
      )}
      {target.locked && (
        <p data-testid="video-retake-locked">
          {en
            ? "Finalized shot or locked track. Comparison only."
            : "镜头已定版或画面轨已锁定，仅可对比回放。"}
        </p>
      )}
      {history && (
        <>
          <p data-testid="video-retake-active">
            {en ? "In use" : "当前采用"} ·{" "}
            {active
              ? "V" + (versions.indexOf(active) + 1)
              : history.activeId
                ? "—"
                : en
                  ? "Original"
                  : "原片"}
          </p>
          <label>
            {en ? "Review version" : "回看版本"}
            <select
              className={field}
              data-testid="video-retake-history"
              value={viewId ?? ""}
              disabled={busy || Boolean(job)}
              onChange={(e) => {
                const id = e.target.value;
                setViewId(id || undefined);
                setFrame(versions.find((v) => v.id === id)?.receipt.startFrame ?? sourceInFrame);
                setError("");
              }}
            >
              <option value="">{en ? "Original" : "原片"}</option>
              {versions.map((v, i) => (
                <option key={v.id} value={v.id}>
                  V{i + 1} · [{v.receipt.startFrame}, {v.receipt.endFrame}) · {v.createdAt}
                </option>
              ))}
            </select>
          </label>
          {(!media.current || !media.viewed || !media.original) && (
            <p role="alert" data-testid="video-retake-unavailable">
              {en
                ? "Missing, altered or restricted media. Check the originals and rights in Assets → Project. A matching portable media pack can restore the files in Export."
                : "素材缺失、内容已变或许可受限。请在「资产 → 工程」核查许可，也可在「导出」导入原便携媒体包恢复文件。"}
            </p>
          )}
          {media.damaged && !locked && (
            <label className="break-all">
              {en ? "Restore original MP4" : "恢复原始 MP4"} · SHA-256 {media.damaged.sha256}
              <input
                className={field}
                data-testid="video-retake-repair"
                type="file"
                accept="video/mp4,.mp4"
                disabled={busy || Boolean(job)}
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (file) repair(file);
                }}
              />
            </label>
          )}
          <div className="flex flex-wrap gap-1">
            <Button
              size="xs"
              variant="secondary"
              data-testid="video-retake-select"
              disabled={
                locked || busy || Boolean(job) || !media.viewed || viewId === history.activeId
              }
              onClick={() => apply(false, viewId)}
            >
              {en ? "Use this version" : "采用此版本"}
            </Button>
            <Button
              size="xs"
              variant="outline"
              data-testid="video-retake-undo"
              disabled={locked || busy || Boolean(job) || !media.original || !history.activeId}
              onClick={() => apply(false)}
            >
              {en ? "Revert to original" : "撤回到原片"}
            </Button>
          </div>
        </>
      )}
      {!locked && (
        <>
          <p className="text-[var(--zsx-text-secondary)]">
            {en
              ? "Local post-production only. No upload or model call. Use matching MP4s up to 5 MiB each, 16×16–1920×1080, ≤600 s, progressive square-pixel H.264 yuv420p, fixed 24/25/30 fps from PTS 0, same color tags. Optional mono/stereo AAC. Keep the full source and its audio. Speed and trims remain timeline settings."
              : "仅本地后期，不上传、不调用模型。两片同尺寸同色彩，MP4 每份含输出 ≤5 MiB，16×16 至 1920×1080，≤600 秒，逐行方形像素 H.264 yuv420p，PTS 从 0 开始，恒定 24/25/30 fps 与工程一致。可含单条单声道或双声道 AAC。保留源片全长和原声，裁切与变速仍由时间线控制。"}
          </p>
          <p>
            {en
              ? "Zero-based source frames. Start included, end excluded. The patch starts at frame 0. For one frame set end = start + 1."
              : "按源片从 0 编号，含起帧、不含止帧。替换片从第 0 帧起用，单帧时止帧填起帧加 1。"}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <label>
              {en ? "Start" : "起帧（含）"}
              <input
                data-testid="video-retake-start"
                className={field}
                type="number"
                min={sourceInFrame}
                max={sourceOutFrame - 1}
                value={start}
                onChange={(e) => {
                  resetJob();
                  setStart(e.target.value);
                }}
              />
            </label>
            <label>
              {en ? "End" : "止帧（不含）"}
              <input
                data-testid="video-retake-end"
                className={field}
                type="number"
                min={sourceInFrame + 1}
                max={sourceOutFrame}
                value={end}
                onChange={(e) => {
                  resetJob();
                  setEnd(e.target.value);
                }}
              />
            </label>
          </div>
          {!inRange && (
            <p role="alert">
              {en
                ? "Choose a nonempty interval inside the source trim at 24, 25 or 30 fps."
                : "请在源片入出点内选非空整数区间，工程帧率须为 24、25 或 30。"}
            </p>
          )}
          {!history && (
            <label>
              {en ? "Full source" : "完整源片"}
              <input
                className={field}
                data-testid="video-retake-source"
                type="file"
                accept="video/mp4,.mp4"
                onChange={(e) => {
                  resetJob();
                  setSource(e.target.files?.[0]);
                }}
              />
            </label>
          )}
          <label>
            {en ? "Replacement" : "替换片"}{" "}
            {inRange &&
              (en
                ? "(first " + (endFrame - startFrame) + " frames)"
                : "（使用前 " + (endFrame - startFrame) + " 帧）")}
            <input
              className={field}
              data-testid="video-retake-replacement"
              type="file"
              accept="video/mp4,.mp4"
              onChange={(e) => {
                resetJob();
                setReplacement(e.target.files?.[0]);
              }}
            />
          </label>
          <label>
            <input
              data-testid="video-retake-authorize"
              type="checkbox"
              checked={authorized}
              onChange={(e) => {
                resetJob();
                setAuthorized(e.target.checked);
              }}
            />{" "}
            {en
              ? "I have permission to process both videos and export local copies in job.json."
              : "我有权在本地处理两片，并将其副本写入 job.json。"}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="xs"
              data-testid="video-retake-export"
              disabled={!canExport}
              onClick={exportJob}
            >
              {en ? "Export job" : "导出任务"}
            </Button>
            <Button
              size="xs"
              variant="outline"
              data-testid="video-retake-tool"
              onClick={() =>
                triggerFileDownload("zsx-retake.py", offlineTool, "text/plain;charset=utf-8")
              }
            >
              {en ? "Download offline tool" : "下载离线工具"}
            </Button>
          </div>
          <p>
            {en
              ? "Keep this selection. In a private local folder with both downloads, use Python 3.10+, FFmpeg with libx264 and ffprobe. Use new output names each time. If unavailable, keep the originals and retry."
              : "保持本页选择。将两份下载放在同一私有本地目录，在该目录运行下方命令。需要 Python 3.10+、含 libx264 的 FFmpeg 和 ffprobe。每次换新输出文件名，缺少工具时保留原片后重试。"}
          </p>
          <code className="select-all break-words rounded bg-[var(--zsx-bg-canvas)] p-1.5">
            python3 -I zsx-retake.py job.json result.mp4 result.json
          </code>
          <p>
            {en
              ? "The tool checks every decoded frame, PTS and audio. The browser checks job and file hashes plus playback only. Use your own tool output. Receipts are unsigned."
              : "工具核对全部解码帧、PTS 和音轨。浏览器只核对任务、文件摘要及可播放性。回执无签名，请只选本机工具产物。"}
          </p>
          {job && (
            <label>
              {en
                ? "Select result.mp4 and result.json together"
                : "同时选择成片 result.mp4 和回执 result.json"}
              <input
                className={field}
                data-testid="video-retake-result"
                multiple
                type="file"
                accept=".mp4,.json"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  receive(files);
                }}
              />
            </label>
          )}
        </>
      )}
      {reference && (
        <>
          <div className="grid gap-2">
            <VideoPane
              uri={reference}
              label={
                job
                  ? en
                    ? "Base"
                    : "本次底片"
                  : target.locked && active && viewId !== active.id
                    ? en
                      ? "Final"
                      : "定版"
                    : en
                      ? "Original"
                      : "原片"
              }
              filename="base.mp4"
              frame={frame}
              fps={receipt?.fps ?? fps}
            />
            {compared && compared !== reference && (
              <VideoPane
                uri={compared}
                label={
                  pending
                    ? en
                      ? "Candidate"
                      : "待采用"
                    : view
                      ? "V" + (versions.indexOf(view) + 1)
                      : en
                        ? "Original"
                        : "原片"
                }
                filename="retake.mp4"
                frame={frame}
                fps={receipt?.fps ?? fps}
              />
            )}
          </div>
          <label>
            {en ? "Pause both at source frame" : "两片同步定位到源帧"} {frame}
            <input
              className="w-full"
              type="range"
              min={0}
              max={frameLimit - 1}
              data-testid="video-retake-frame"
              value={frame}
              onChange={(e) => setFrame(e.target.valueAsNumber)}
            />
          </label>
        </>
      )}
      {pending && (
        <p role="status" data-testid="video-retake-preview">
          {en ? "File hashes match. Tool reports" : "文件摘要匹配。工具报告"} ·{" "}
          {pending.receipt.changedFrames} / {pending.receipt.frameCount}{" "}
          {en ? "frames changed" : "帧变化"} ·{" "}
          {pending.receipt.audioPcmSha256
            ? en
              ? "Original audio"
              : "保留原声"
            : en
              ? "Silent"
              : "无音轨"}
        </p>
      )}
      {busy && <p role="status">{en ? "Checking files…" : "正在核对文件…"}</p>}
      {error && (
        <p role="alert" data-testid="video-retake-error">
          {error}
        </p>
      )}
      {(job || busy) && (
        <div className="flex flex-wrap gap-2">
          {job && (
            <Button
              data-testid="video-retake-save"
              size="xs"
              disabled={!pending || busy || !canExport}
              onClick={() => apply(true)}
            >
              {en ? "Save as new version" : "保存为新版本"}
            </Button>
          )}
          <Button variant="outline" size="xs" data-testid="video-retake-cancel" onClick={resetJob}>
            {en ? "Cancel" : "取消"}
          </Button>
        </div>
      )}
    </>
  );
}
