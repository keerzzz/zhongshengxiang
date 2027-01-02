import { buildShotMediaTiming, resolveProjectTimebase } from "@zsx/compiler";
import {
  collectProjectMediaSlots,
  contentSha256OfDataUrl,
  decodeDataUrlBytes,
  sha256Hex,
  sha256HexFromBytes,
  VideoRetakeReceiptSchema,
  TimelineClipSchema,
  type LocalVideoRetake,
  type Project,
  type ReferenceAsset,
  type VideoRetakeReceipt,
} from "@zsx/spec";
import {
  addProjectMediaAsset,
  MAX_LOCAL_MEDIA_FILE_BYTES,
  retakeMediaIndex,
} from "./media-intake.js";
import {
  buildProjectMediaManifest,
  prepareProjectArchive,
  relinkProjectMediaWithFile,
  sha256Bytes,
  type RelinkCandidate,
} from "./media-manifest.js";
import { serializeProjectArchive } from "./platform-bridge.js";
import { resolveTimelineClips } from "./project-timeline.js";

export function videoTarget(project: Project, shotId: string, selection: number | string) {
  const clips = resolveTimelineClips(project);
  const index = typeof selection === "string"
    ? clips.findIndex((clip) => clip.clipId === selection) : selection;
  const clip = clips[index];
  const shots = project.shots.filter((shot) => shot.id === shotId);
  const shot = shots[0];
  if (!clip || clip.shotId !== shotId || !shot || shots.length !== 1) throw new Error("target");
  if (clip.clipId && clips.filter((item) => item.clipId === clip.clipId).length !== 1)
    throw new Error("target");
  const timebase = resolveProjectTimebase(project);
  const timing = buildShotMediaTiming(
    { ...clip, shot, endSec: clip.startSec + clip.durationSec },
    timebase,
  );
  const locked = Boolean(
    shot.finalized ||
    project.timeline.tracks?.some(
      (track) =>
        track.locked &&
        (track.kind === "clip" || track.kind === "video") &&
        track.index === (clip.clipTrackIndex ?? clip.trackIndex ?? 0),
    ),
  );
  // Include the full placement and its active branch, without exporting project identifiers.
  // Adding a media asset reparses the project. Serialize in schema order so an
  // unchanged placement keeps its identity across that parse and a reload.
  const placement = TimelineClipSchema.parse(clip);
  const targetSha256 = sha256Hex(JSON.stringify([project.id, shotId, clip.clipId ?? index, placement, timebase]));
  return { index, clip, timing, locked, targetSha256 };
}

type Target = ReturnType<typeof videoTarget>;

export function validVideoRange({ timing }: Target, start: number, end: number): boolean {
  return (
    [24, 25, 30].includes(timing.fps) &&
    Number.isSafeInteger(start) &&
    Number.isSafeInteger(end) &&
    timing.sourceInFrame <= start &&
    start < end &&
    end <= timing.sourceOutFrame &&
    timing.sourceOutFrame <= 600 * timing.fps
  );
}

// A restriction follows the bytes across slots, other clips, and successive edits.
function videoPermissions(project: Project) {
  const { byId, derived } = retakeMediaIndex(project);
  const blocked = new Set<string>();
  for (const slot of collectProjectMediaSlots(project)) {
    if (slot.licenseStatus !== "restricted") continue;
    const actual = contentSha256OfDataUrl(slot.uri);
    if (actual) blocked.add(actual);
    if (slot.declaredSha256) blocked.add(slot.declaredSha256.toLowerCase());
    if (slot.ownerKind === "project_media_asset") {
      for (const hash of byId.get(slot.ownerId)?.videoHashes ?? []) blocked.add(hash);
    }
  }
  // Sets visit newly added digests too. Cycles terminate and all descendants stay blocked.
  for (const hash of blocked) {
    for (const child of derived.get(hash) ?? []) blocked.add(child);
  }
  return { byId, blocked };
}

function checkVideo(uri: string, blocked: Set<string>, expected?: string) {
  const bytes = uri.startsWith("data:video/mp4;base64,") && decodeDataUrlBytes(uri)?.bytes;
  if (
    !bytes ||
    bytes.length > MAX_LOCAL_MEDIA_FILE_BYTES ||
    String.fromCharCode(...bytes.subarray(4, 8)) !== "ftyp"
  )
    throw new Error("file");
  const sha256 = sha256HexFromBytes(bytes);
  if (expected !== undefined && sha256 !== expected) throw new Error("mismatch");
  if (blocked.has(sha256)) throw new Error("restricted");
  return { uri, sha256, sizeBytes: bytes.byteLength };
}

export class DamagedVideoError extends Error {
  constructor(
    readonly assetId: string,
    readonly sha256: string,
  ) {
    super("mismatch");
  }
}

/** Resolve just one branch. A revoked patch cannot prevent undo to an independent original. */
export function resolveVideoVersion(
  project: Project,
  history: LocalVideoRetake,
  id?: string,
  permissions = videoPermissions(project),
) {
  const assets = new Map(project.mediaAssets?.map((asset) => [asset.id, asset]));
  const versions = new Map(history.versions.map((version) => [version.id, version]));
  if (assets.size !== project.mediaAssets?.length || versions.size !== history.versions.length) {
    throw new Error("target");
  }
  const { byId, blocked } = permissions;
  function assetFor(key: string, hash: string) {
    const claim = byId.get(key);
    if (claim && (claim.image || claim.videoHashes.size !== 1 || !claim.videoHashes.has(hash)))
      throw new Error("mismatch");
    const asset = assets.get(key);
    if (!asset || asset.kind !== "video") throw new Error("mismatch");
    if (blocked.has(hash)) throw new Error("restricted");
    try {
      if (asset.sha256 && asset.sha256.toLowerCase() !== hash) throw new Error("mismatch");
      checkVideo(asset.uri, blocked, hash);
    } catch {
      throw new DamagedVideoError(key, hash);
    }
    return asset;
  }
  const original = assetFor(history.sourceAssetId, history.sourceSha256);
  let output: ReferenceAsset | undefined;
  while (id !== undefined) {
    const version = versions.get(id);
    if (!version) throw new Error("mismatch");
    versions.delete(id);
    const { receipt, parentId } = version;
    const parentHash = parentId
      ? versions.get(parentId)?.receipt.outputSha256
      : history.sourceSha256;
    if (receipt.baseSha256 !== parentHash) throw new Error("mismatch");
    assetFor(version.replacementAssetId, receipt.replacementSha256);
    const asset = assetFor(version.outputAssetId, receipt.outputSha256);
    output ??= asset;
    id = parentId;
  }
  return output ?? original;
}

function checkTarget(project: Project, target: Target) {
  const current = videoTarget(project, target.clip.shotId, target.clip.clipId ?? target.index);
  if (current.locked) throw new Error("locked");
  if (current.targetSha256 !== target.targetSha256) throw new Error("target");
  // Legacy repeated placements lack persistent identity. Never rebind a captured
  // job to another object at the same array position after reorder or reload.
  if (!target.clip.clipId && current.clip !== target.clip &&
      resolveTimelineClips(project).filter((clip) => clip.shotId === target.clip.shotId).length > 1)
    throw new Error("target");
  return current;
}

export async function buildVideoJob(
  project: Project,
  target: Target,
  input: {
    source: string;
    replacement: string;
    startFrame: number;
    endFrame: number;
    authorized: boolean;
  },
) {
  const history = checkTarget(project, target).clip.localVideoRetake;
  if (!input.authorized) throw new Error("authorization");
  const { startFrame, endFrame } = input;
  if (!validVideoRange(target, startFrame, endFrame)) throw new Error("range");
  const { fps, timebase, sourceInFrame, sourceOutFrame } = target.timing;
  const permissions = videoPermissions(project);
  const { blocked } = permissions;
  const base = checkVideo(
    history
      ? resolveVideoVersion(project, history, history.activeId, permissions).uri
      : input.source,
    blocked,
  );
  const replacement = checkVideo(input.replacement, blocked);
  const request = {
    format: "zsx-video-job-v1",
    processingAuthorizationConfirmed: true,
    targetSha256: target.targetSha256,
    requestId: Array.from(crypto.getRandomValues(new Uint32Array(4))),
    fps,
    ticksPerSecond: timebase.ticksPerSecond,
    sourceInFrame,
    sourceOutFrame,
    startFrame,
    endFrame,
    replacementStartFrame: 0,
    baseSha256: base.sha256,
    replacementSha256: replacement.sha256,
    base: base.uri,
    replacement: replacement.uri,
  };
  const json = JSON.stringify(request);
  const jobSha256 = await sha256Bytes(new TextEncoder().encode(json));
  return { request, json, jobSha256 };
}

export type VideoJob = Awaited<ReturnType<typeof buildVideoJob>>;

export function verifyVideoFiles(
  project: Project,
  target: Target,
  job: VideoJob,
  raw: unknown,
  output: string,
) {
  const current = checkTarget(project, target);
  const history = current.clip.localVideoRetake;
  const { request, jobSha256 } = job;
  const parsed = VideoRetakeReceiptSchema.safeParse(raw);
  if (!parsed.success) throw new Error("mismatch");
  const r = parsed.data;
  const permissions = videoPermissions(project);
  if (
    request.targetSha256 !== target.targetSha256 ||
    r.jobSha256 !== jobSha256 ||
    r.baseSha256 !== request.baseSha256 ||
    r.replacementSha256 !== request.replacementSha256 ||
    r.fps !== request.fps ||
    r.ticksPerSecond !== request.ticksPerSecond ||
    r.startFrame !== request.startFrame ||
    r.endFrame !== request.endFrame ||
    r.frameCount < request.sourceOutFrame ||
    r.outputSha256 === r.baseSha256 ||
    (history &&
      resolveVideoVersion(project, history, history.activeId, permissions).uri !== request.base)
  ) {
    throw new Error("mismatch");
  }
  const { blocked } = permissions;
  const base = checkVideo(request.base, blocked, r.baseSha256);
  const patch = checkVideo(request.replacement, blocked, r.replacementSha256);
  const result = checkVideo(output, blocked, r.outputSha256);
  return { receipt: r, base, patch, result, current };
}

async function saveHistory(
  project: Project,
  current: Target,
  history: LocalVideoRetake,
  preservedUnknown?: Readonly<Record<string, unknown>>,
) {
  // The caller checked this placement before adding or repairing media. Parsing
  // those assets rebuilds legacy clip objects without moving their positions.
  const clips = [...resolveTimelineClips(project)];
  clips[current.index] = { ...current.clip, localVideoRetake: history };
  const next = { ...project, timeline: { ...project.timeline, clips } };
  // Measure the actual formatted archive, including media manifest and any preserved fields.
  const prepared = await prepareProjectArchive(next, { mode: "backup" });
  serializeProjectArchive(prepared.project, preservedUnknown);
  return next;
}

export async function applyVideoRetake(
  project: Project,
  target: Target,
  job: VideoJob,
  receipt: VideoRetakeReceipt,
  output: string,
  preservedUnknown?: Readonly<Record<string, unknown>>,
) {
  const { base, patch, result, current } = verifyVideoFiles(project, target, job, receipt, output);
  const history = current.clip.localVideoRetake;
  const id = receipt.jobSha256;
  if (history?.versions.some((v) => v.id === id)) throw new Error("mismatch");
  let next = project;
  function add(video: typeof base, origin: "file" | "unknown") {
    const ids = new Set(next.mediaAssets?.map((asset) => asset.id));
    if (ids.size !== (next.mediaAssets?.length ?? 0)) throw new Error("target");
    let name = "video-" + video.sha256;
    for (let suffix = 2; ids.has(name); suffix++) name = "video-" + video.sha256 + "-" + suffix;
    const added = addProjectMediaAsset(
      next,
      {
        ...video,
        mimeType: "video/mp4",
        origin,
        assetSlot: "reference",
        licenseStatus: "unknown",
        detectedWidth: receipt.width,
        detectedHeight: receipt.height,
      },
      { id: name },
    );
    if (added.asset.kind !== "video" || added.asset.uri !== video.uri) throw new Error("mismatch");
    next = added.project;
    return added.asset.id;
  }
  const sourceAssetId = history?.sourceAssetId ?? add(base, "file");
  const version = {
    id,
    createdAt: new Date().toISOString(),
    receipt,
    processingAuthorizationConfirmed: true as const,
    ...(history?.activeId ? { parentId: history.activeId } : {}),
    replacementAssetId: add(patch, "file"),
    outputAssetId: add(result, "unknown"),
  };
  return saveHistory(
    next,
    current,
    {
      sourceAssetId,
      sourceSha256: history?.sourceSha256 ?? base.sha256,
      activeId: id,
      versions: [...(history?.versions ?? []), version],
    },
    preservedUnknown,
  );
}

export async function selectVideoVersion(
  project: Project,
  target: Target,
  id?: string,
  preservedUnknown?: Readonly<Record<string, unknown>>,
) {
  const current = checkTarget(project, target);
  const history = current.clip.localVideoRetake;
  if (!history) throw new Error("target");
  resolveVideoVersion(project, history, id);
  const next = { ...history };
  if (id) next.activeId = id;
  else delete next.activeId;
  return saveHistory(project, current, next, preservedUnknown);
}

/** Only restore the exact file referenced by this placement, with no change to the selection. */
export async function restoreVideoAsset(
  project: Project,
  target: Target,
  assetId: string,
  file: RelinkCandidate,
  preservedUnknown?: Readonly<Record<string, unknown>>,
) {
  const history = checkTarget(project, target).clip.localVideoRetake;
  if (
    !history ||
    (assetId !== history.sourceAssetId &&
      !history.versions.some(
        (v) => assetId === v.outputAssetId || assetId === v.replacementAssetId,
      ))
  )
    throw new Error("target");
  const entry = (await buildProjectMediaManifest(project)).find(
    (item) => item.ownerKind === "project_media_asset" && item.ownerId === assetId,
  );
  if (!entry) throw new Error("target");
  const repaired = await relinkProjectMediaWithFile(project, entry, file);
  if (!repaired.ok) throw new Error("repair");
  return saveHistory(repaired.project, checkTarget(project, target), history, preservedUnknown);
}
