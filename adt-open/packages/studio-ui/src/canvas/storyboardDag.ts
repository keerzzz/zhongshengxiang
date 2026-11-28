import type { StageKeyframe, StagePayload } from "@adt/schema";
import type { StoryboardShotItem } from "./InfiniteStoryboardCanvas.js";

export type StoryboardLayoutMode = "horizontal" | "grid" | "vertical";
export type AddShotPresetKey = "continue_tail" | "reverse_closeup" | "establishing_wide" | "blank_detached";

export interface AddShotPresetMeta {
  key: AddShotPresetKey;
  label: string;
  desc: string;
  shouldSyncTimeline: boolean;
}

export const ADD_SHOT_PRESET_METAS: AddShotPresetMeta[] = [
  {
    key: "continue_tail",
    label: "接续尾镜（推荐）",
    desc: "承接当前链尾场域与角色，重置标准中景 MWS 并入轨",
    shouldSyncTimeline: true,
  },
  {
    key: "reverse_closeup",
    label: "正反打近景卡",
    desc: "绕至对侧近景 MCU 切镜，适合双人对话反应拍",
    shouldSyncTimeline: true,
  },
  {
    key: "establishing_wide",
    label: "环境空镜 / 建立卡",
    desc: "拉远广角交代空间与光影氛围，自动标记过渡备注",
    shouldSyncTimeline: true,
  },
  {
    key: "blank_detached",
    label: "独立空白新镜",
    desc: "不自动连线，落在当前视野空位处另起分支试镜",
    shouldSyncTimeline: false,
  },
];

function hasPath(
  adj: Map<string, string[]>,
  startId: string,
  targetId: string,
  visited = new Set<string>(),
): boolean {
  if (startId === targetId) return true;
  if (visited.has(startId)) return false;
  visited.add(startId);
  const nexts = adj.get(startId) ?? [];
  for (const n of nexts) {
    if (hasPath(adj, n, targetId, visited)) return true;
  }
  return false;
}

function buildAdjacencyMap(shots: StoryboardShotItem[]): Map<string, string[]> {
  const validIds = new Set(shots.map((s) => s.id));
  const map = new Map<string, string[]>();
  for (const s of shots) {
    const raw = s.stage.next_shot_ids ?? [];
    map.set(
      s.id,
      raw.filter((id) => id !== s.id && validIds.has(id)),
    );
  }
  return map;
}

/** Add a directed edge sourceId -> targetId into stage.next_shot_ids if acyclic and non-duplicate. */
export function connectShotEdge(
  shots: StoryboardShotItem[],
  sourceId: string,
  targetId: string,
): StoryboardShotItem[] {
  if (sourceId === targetId) return shots;
  const existsSource = shots.some((s) => s.id === sourceId);
  const existsTarget = shots.some((s) => s.id === targetId);
  if (!existsSource || !existsTarget) return shots;

  const adj = buildAdjacencyMap(shots);
  if (hasPath(adj, targetId, sourceId)) {
    return shots;
  }

  return shots.map((s) => {
    if (s.id !== sourceId) return s;
    const prev = s.stage.next_shot_ids ?? [];
    if (prev.includes(targetId)) return s;
    return {
      ...s,
      stage: {
        ...s.stage,
        next_shot_ids: [...prev, targetId],
      },
    };
  });
}

/** Remove a directed edge sourceId -> targetId from stage.next_shot_ids. */
export function disconnectShotEdge(
  shots: StoryboardShotItem[],
  sourceId: string,
  targetId: string,
): StoryboardShotItem[] {
  return shots.map((s) => {
    if (s.id !== sourceId) return s;
    const next = (s.stage.next_shot_ids ?? []).filter((id) => id !== targetId);
    return {
      ...s,
      stage: {
        ...s.stage,
        next_shot_ids: next,
      },
    };
  });
}

const CARD_CLEAR_W = 296;
const CARD_CLEAR_H = 264;
const DAG_STRIDE_X = 360;
const DAG_STRIDE_Y = 310;

/** Find a free canvas coordinate near (preferredX, preferredY) avoiding overlap with existing cards. */
export function findNonOverlappingPosition(
  shots: StoryboardShotItem[],
  preferredX: number,
  preferredY: number,
): { x: number; y: number } {
  const occupied = shots.map((s, idx) => s.position ?? { x: idx * DAG_STRIDE_X + 60, y: 120 });
  const isFree = (x: number, y: number) =>
    !occupied.some((p) => Math.abs(p.x - x) < CARD_CLEAR_W && Math.abs(p.y - y) < CARD_CLEAR_H);

  const offsets: Array<[number, number]> = [
    [0, 0],
    [0, DAG_STRIDE_Y],
    [0, -DAG_STRIDE_Y],
    [DAG_STRIDE_X, 0],
    [DAG_STRIDE_X, DAG_STRIDE_Y],
    [0, DAG_STRIDE_Y * 2],
    [DAG_STRIDE_X * 2, 0],
    [-DAG_STRIDE_X, DAG_STRIDE_Y],
  ];
  for (const [dx, dy] of offsets) {
    const cx = Math.round(preferredX + dx);
    const cy = Math.round(preferredY + dy);
    if (isFree(cx, cy)) return { x: cx, y: cy };
  }
  const maxRight = occupied.reduce((m, p) => Math.max(m, p.x), preferredX);
  return { x: Math.round(maxRight + DAG_STRIDE_X), y: Math.round(preferredY) };
}

function resolveBranchChainTail(shots: StoryboardShotItem[], anchorShotId?: string): StoryboardShotItem | undefined {
  if (shots.length === 0) return undefined;
  const byId = new Map(shots.map((s) => [s.id, s]));
  if (anchorShotId && byId.has(anchorShotId)) {
    let cur = byId.get(anchorShotId)!;
    const seen = new Set<string>();
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      const validNexts = (cur.stage.next_shot_ids ?? []).filter((id) => byId.has(id) && !seen.has(id));
      if (validNexts.length === 0) return cur;
      cur = byId.get(validNexts[0])!;
    }
  }
  return (
    [...shots].reverse().find((s) => (s.stage.next_shot_ids ?? []).length === 0) ??
    shots[shots.length - 1]
  );
}

function buildStandardShotCamera(
  sourceStage: StagePayload,
  focalMm: number,
  distMeters: number,
  yawDeg: number,
  pitchDeg: number,
): StagePayload["camera"] {
  const actor = sourceStage.actors[0];
  const target = actor?.transform.pos ?? [0, 0, -2.0];
  const lookY = target[1] + 1.05;
  const yawRad = (yawDeg * Math.PI) / 180;
  const pitchRad = (pitchDeg * Math.PI) / 180;
  const camX = Number((target[0] + distMeters * Math.sin(yawRad) * Math.cos(pitchRad)).toFixed(3));
  const camY = Number(Math.max(0.15, lookY + distMeters * Math.sin(pitchRad)).toFixed(3));
  const camZ = Number((target[2] + distMeters * Math.cos(yawRad) * Math.cos(pitchRad)).toFixed(3));
  return {
    ...structuredClone(sourceStage.camera),
    fps: 16,
    frames: 81,
    duration_s: 5.0,
    derived: null,
    override: null,
    keyframes: [
      {
        frame: 0,
        t_s: 0,
        focal_mm: focalMm,
        pos: [camX, camY, camZ],
        look_at: [target[0], Number(lookY.toFixed(3)), target[2]],
        roll_deg: 0,
        easing: "linear",
      },
    ],
  };
}

/**
 * Add a director-preset shot card cleanly:
 * - `continue_tail`: inherits active chain tail's scene/actors, resets standard MWS camera, avoids overlaps.
 * - `reverse_closeup`: links off tail with opposite-yaw MCU close framing for dialogue turnarounds.
 * - `establishing_wide`: links off tail with wide establishing FS/LS framing + transition note.
 * - `blank_detached`: unlinked clean baseline card placed in free viewport center for new branches.
 */
export function addShotWithPreset(
  shots: StoryboardShotItem[],
  preset: AddShotPresetKey,
  options: {
    anchorShotId?: string;
    blankStageTemplate?: StagePayload;
    viewportCenterFlow?: { x: number; y: number };
  } = {},
): { shots: StoryboardShotItem[]; insertedId: string; shouldSyncTimeline: boolean } {
  const { id: nextId, code: nextCode } = allocateNextShotIdentity(shots);
  const tail = resolveBranchChainTail(shots, options.anchorShotId);

  if (preset === "blank_detached") {
    const templateStage = options.blankStageTemplate ?? shots[0]?.stage;
    if (!templateStage) {
      throw new Error("addShotWithPreset requires at least one existing shot or blankStageTemplate");
    }
    const baseStage = structuredClone(templateStage);
    const center = options.viewportCenterFlow ?? { x: 180, y: 120 };
    const pos = findNonOverlappingPosition(shots, center.x - 119, center.y - 110);
    const detachedStage: StagePayload = {
      ...baseStage,
      canvas_node_id: nextId,
      next_shot_ids: [],
      camera: buildStandardShotCamera(baseStage, 40, 2.35, 0, 2),
    };
    const newItem: StoryboardShotItem = {
      id: nextId,
      code: nextCode,
      position: pos,
      note: "",
      stage: detachedStage,
    };
    return { shots: [...shots, newItem], insertedId: nextId, shouldSyncTimeline: false };
  }

  const inheritFrom = tail ?? shots[shots.length - 1];
  const inheritStage = inheritFrom?.stage ?? options.blankStageTemplate;
  if (!inheritStage) {
    throw new Error("addShotWithPreset requires at least one existing shot or blankStageTemplate");
  }
  const baseStage = structuredClone(inheritStage);
  const tailPos = inheritFrom?.position ?? { x: Math.max(0, shots.length - 1) * DAG_STRIDE_X + 60, y: 120 };
  const pos = findNonOverlappingPosition(shots, tailPos.x + DAG_STRIDE_X, tailPos.y);

  let nextCamera: StagePayload["camera"];
  let note = "";
  if (preset === "reverse_closeup") {
    const yawFlip = baseStage.actors.length > 1 ? -42 : 42;
    nextCamera = buildStandardShotCamera(baseStage, 65, 1.45, yawFlip, 3);
    note = "正反打近景切镜";
  } else if (preset === "establishing_wide") {
    nextCamera = buildStandardShotCamera(baseStage, 24, 5.4, 10, 10);
    note = "环境建立与气氛过渡";
  } else {
    nextCamera = buildStandardShotCamera(baseStage, 40, 2.35, 0, 2);
  }

  const appended: StoryboardShotItem = {
    id: nextId,
    code: nextCode,
    position: pos,
    note,
    stage: {
      ...baseStage,
      canvas_node_id: nextId,
      next_shot_ids: [],
      camera: nextCamera,
    },
  };
  const nextShots = inheritFrom ? connectShotEdge([...shots, appended], inheritFrom.id, nextId) : [...shots, appended];
  return { shots: nextShots, insertedId: nextId, shouldSyncTimeline: true };
}

/** Append a new shot cleanly at the tail of the primary chain (`next_shot_ids.length === 0`). */
export function appendShotToChainTail(
  shots: StoryboardShotItem[],
  templateStage: StagePayload,
): { shots: StoryboardShotItem[]; insertedId: string } {
  const { id: nextId, code: nextCode } = allocateNextShotIdentity(shots);
  const tail =
    [...shots].reverse().find((s) => (s.stage.next_shot_ids ?? []).length === 0) ??
    shots[shots.length - 1];
  const basePos = tail?.position ?? { x: Math.max(0, shots.length - 1) * DAG_STRIDE_X + 60, y: 120 };
  const appended: StoryboardShotItem = {
    id: nextId,
    code: nextCode,
    position: findNonOverlappingPosition(shots, basePos.x + DAG_STRIDE_X, basePos.y),
    stage: { ...structuredClone(templateStage), canvas_node_id: nextId, next_shot_ids: [] },
  };
  const nextShots = tail ? connectShotEdge([...shots, appended], tail.id, nextId) : [...shots, appended];
  return { shots: nextShots, insertedId: nextId };
}

/** Generate next unique shot id and SXX code cleanly without colliding after deletions. */
export function allocateNextShotIdentity(shots: StoryboardShotItem[]): { id: string; code: string } {
  let maxNum = 0;
  for (const s of shots) {
    const m = /(\d+)$/.exec(s.id) ?? /(\d+)$/.exec(s.code);
    if (m) maxNum = Math.max(maxNum, Number(m[1]));
  }
  const n = Math.max(shots.length + 1, maxNum + 1);
  const pad = String(n).padStart(2, "0");
  return { id: `shot_${pad}`, code: `S${pad}` };
}

/**
 * Insert a cloned shot immediately after `afterId`, rewiring ONLY the primary outgoing edge
 * `anchor -> newShot -> oldNexts[0]` (preserving parallel branches on `anchor`) and shifting
 * downstream nodes along the detected horizontal or vertical flow direction with ample edge clearance.
 */
export function insertShotAfter(
  shots: StoryboardShotItem[],
  afterId: string,
): { shots: StoryboardShotItem[]; insertedId: string } {
  const anchorIndex = shots.findIndex((s) => s.id === afterId);
  const anchor = anchorIndex >= 0 ? shots[anchorIndex] : shots[shots.length - 1];
  if (!anchor) return { shots, insertedId: afterId };

  const { id: nextId, code: nextCode } = allocateNextShotIdentity(shots);
  const oldNexts = [...(anchor.stage.next_shot_ids ?? [])];
  const primaryNextId = oldNexts[0];
  const secondaryBranches = oldNexts.slice(1);
  const anchorPos = anchor.position ?? { x: Math.max(0, anchorIndex) * DAG_STRIDE_X + 60, y: 120 };

  const primaryNextShot = primaryNextId ? shots.find((s) => s.id === primaryNextId) : undefined;
  const primaryPos = primaryNextShot?.position;
  const isVerticalFlow = Boolean(
    primaryPos &&
      Math.abs(primaryPos.y - anchorPos.y) > Math.abs(primaryPos.x - anchorPos.x) &&
      primaryPos.y > anchorPos.y,
  );

  const targetX = isVerticalFlow ? anchorPos.x : anchorPos.x + DAG_STRIDE_X;
  const targetY = isVerticalFlow ? anchorPos.y + DAG_STRIDE_Y : anchorPos.y;

  const clonedStage: StagePayload = {
    ...structuredClone(anchor.stage),
    canvas_node_id: nextId,
    next_shot_ids: primaryNextId ? [primaryNextId] : [],
  };

  const newItem: StoryboardShotItem = {
    id: nextId,
    code: nextCode,
    position: { x: targetX, y: targetY },
    stage: clonedStage,
  };

  // Detect any nodes right of/overlapping the inserted slot and shift the entire downstream block
  // uniformly so even legacy tighter layouts (`295px` pitch) open up full clearance without colliding.
  const isBlocking = (s: StoryboardShotItem, pos: { x: number; y: number }) =>
    s.id !== anchor.id &&
    (isVerticalFlow
      ? pos.y > anchorPos.y + 80 && Math.abs(pos.x - anchorPos.x) < 220
      : pos.x > anchorPos.x + 80 && Math.abs(pos.y - anchorPos.y) < 200);

  let minBlockingCoord = Infinity;
  shots.forEach((s, idx) => {
    const pos = s.position ?? { x: idx * DAG_STRIDE_X + 60, y: 120 };
    if (isBlocking(s, pos)) {
      minBlockingCoord = Math.min(minBlockingCoord, isVerticalFlow ? pos.y : pos.x);
    }
  });

  const shiftDelta = isFinite(minBlockingCoord)
    ? isVerticalFlow
      ? Math.max(DAG_STRIDE_Y, targetY + DAG_STRIDE_Y - minBlockingCoord)
      : Math.max(DAG_STRIDE_X, targetX + DAG_STRIDE_X - minBlockingCoord)
    : 0;

  const updated = shots.map((s, idx) => {
    const pos = s.position ?? { x: idx * DAG_STRIDE_X + 60, y: 120 };
    const needsShift = shiftDelta > 0 && isBlocking(s, pos);
    const nextPos = needsShift
      ? isVerticalFlow
        ? { ...pos, y: pos.y + shiftDelta }
        : { ...pos, x: pos.x + shiftDelta }
      : pos;
    if (s.id === anchor.id) {
      return {
        ...s,
        position: pos,
        stage: {
          ...s.stage,
          next_shot_ids: [nextId, ...secondaryBranches],
        },
      };
    }
    return needsShift ? { ...s, position: nextPos } : s;
  });

  const insertAt = anchorIndex >= 0 ? anchorIndex + 1 : updated.length;
  updated.splice(insertAt, 0, newItem);
  return { shots: updated, insertedId: nextId };
}

/**
 * Adjust a shot's duration cleanly in seconds (`0.5..15.0s`), keeping keyframes
 * proportional and `frames` aligned to Wan `4k+1` (RSK-GEO-01).
 */
export function updateShotDuration(
  shots: StoryboardShotItem[],
  shotId: string,
  nextDurationSec: number,
): StoryboardShotItem[] {
  const clamped = Math.max(0.5, Math.min(15.0, Math.round(nextDurationSec * 2) / 2));
  return shots.map((s) => {
    if (s.id !== shotId) return s;
    const fps = Math.max(1, s.stage.camera.fps || 16);
    const oldDur = Math.max(0.5, Number(s.stage.camera.duration_s || 3.0));
    const ratio = clamped / oldDur;
    const wanK = Math.max(1, Math.round((clamped * fps - 1) / 4));
    const alignedFrames = 4 * wanK + 1;
    const nextKeyframes = s.stage.camera.keyframes.map((kf, idx, arr) => {
      if (idx === 0) return kf;
      const prevTs = typeof kf.t_s === "number" ? kf.t_s : kf.frame / fps;
      const nextTs = idx === arr.length - 1 ? clamped : Number((prevTs * ratio).toFixed(2));
      const nextFrame = Math.max(1, Math.min(alignedFrames - 1, Math.round(nextTs * fps)));
      return { ...kf, t_s: nextTs, frame: nextFrame };
    });

    return {
      ...s,
      stage: {
        ...s.stage,
        camera: {
          ...s.stage.camera,
          duration_s: clamped,
          frames: alignedFrames,
          keyframes: nextKeyframes,
        },
      },
    };
  });
}

/**
 * Compile an ordered sequence of shots into a unified bilingual Master Sequence Prompt
 * containing character/scene consistency anchors plus time-coded shot transitions.
 */
export function compileSequenceBilingualPrompt(
  shots: StoryboardShotItem[],
  orderedShotIds: string[],
  compileOne: (shot: StoryboardShotItem) => { zh: string; en: string; shotSize: string; focalMm: number },
): { zh: string; en: string; combined: string; clipCount: number; totalSec: number } {
  const byId = new Map(shots.map((s) => [s.id, s]));
  const ids = orderedShotIds.length > 0 ? orderedShotIds : getTopologicalShotOrder(shots);
  const sequence = ids.map((id) => byId.get(id)).filter((s): s is StoryboardShotItem => Boolean(s));

  let cursor = 0;
  const zhLines: string[] = [];
  const enLines: string[] = [];

  for (const shot of sequence) {
    const dur = Math.max(0.5, Number(shot.stage.camera.duration_s || 3.0));
    const start = cursor.toFixed(1);
    const end = (cursor + dur).toFixed(1);
    cursor += dur;
    const compiled = compileOne(shot);
    zhLines.push(`[${shot.code} · ${start}s-${end}s · ${compiled.shotSize} ${compiled.focalMm}mm] ${compiled.zh}`);
    enLines.push(`[${shot.code} · ${start}s-${end}s · ${compiled.shotSize} ${compiled.focalMm}mm] ${compiled.en}`);
  }

  const totalSec = Number(cursor.toFixed(1));
  const zhHeader = `【全局连续分镜脚本 · 共 ${sequence.length} 镜 / ${totalSec.toFixed(1)}s · 保持角色与光影一致性】`;
  const enHeader = `[Global Multi-Shot Continuity Sequence · ${sequence.length} shots / ${totalSec.toFixed(1)}s · Keep character, wardrobe and lighting consistent]`;
  const zh = [zhHeader, ...zhLines].join("\n");
  const en = [enHeader, ...enLines].join("\n");

  return {
    zh,
    en,
    combined: `${zh}\n\n${en}`,
    clipCount: sequence.length,
    totalSec,
  };
}

/**
 * Delete selected shots while keeping at least one shot in the workspace.
 * Optionally bridges incoming edges through deleted nodes onto surviving descendants.
 */
export function deleteShotsFromDag(
  shots: StoryboardShotItem[],
  idsToDelete: Set<string>,
  bridgeReconnect = true,
): { shots: StoryboardShotItem[]; nextActiveId: string } {
  const remaining = shots.filter((s) => !idsToDelete.has(s.id));
  if (remaining.length === 0) {
    const keep = shots[0];
    return {
      shots: keep
        ? [
            {
              ...keep,
              stage: {
                ...keep.stage,
                next_shot_ids: [],
              },
            },
          ]
        : shots,
      nextActiveId: keep?.id ?? "",
    };
  }

  const byId = new Map(shots.map((s) => [s.id, s]));
  const remainingSet = new Set(remaining.map((s) => s.id));

  const collectSurvivingNexts = (id: string, seen = new Set<string>()): string[] => {
    if (seen.has(id)) return [];
    seen.add(id);
    if (remainingSet.has(id)) return [id];
    if (!bridgeReconnect) return [];
    const node = byId.get(id);
    if (!node) return [];
    const out: string[] = [];
    for (const childId of node.stage.next_shot_ids ?? []) {
      for (const resolved of collectSurvivingNexts(childId, seen)) {
        if (!out.includes(resolved)) out.push(resolved);
      }
    }
    return out;
  };

  const nextShots = remaining.map((s) => {
    const bridged: string[] = [];
    for (const targetId of s.stage.next_shot_ids ?? []) {
      if (targetId === s.id) continue;
      for (const resolved of collectSurvivingNexts(targetId)) {
        if (resolved !== s.id && !bridged.includes(resolved)) {
          bridged.push(resolved);
        }
      }
    }
    return {
      ...s,
      stage: {
        ...s.stage,
        next_shot_ids: bridged,
      },
    };
  });

  return { shots: nextShots, nextActiveId: nextShots[0]?.id ?? "" };
}

/** Compute topological shot IDs using Kahn's algorithm, preserving array order on ties. */
export function getTopologicalShotOrder(shots: StoryboardShotItem[]): string[] {
  const indexById = new Map(shots.map((s, i) => [s.id, i]));
  const adj = buildAdjacencyMap(shots);
  const inDegree = new Map<string, number>(shots.map((s) => [s.id, 0]));

  for (const [, nexts] of adj) {
    for (const target of nexts) {
      inDegree.set(target, (inDegree.get(target) ?? 0) + 1);
    }
  }

  const queue = shots
    .filter((s) => (inDegree.get(s.id) ?? 0) === 0)
    .map((s) => s.id);
  const order: string[] = [];

  while (queue.length > 0) {
    queue.sort((a, b) => (indexById.get(a) ?? 0) - (indexById.get(b) ?? 0));
    const current = queue.shift()!;
    order.push(current);
    for (const nextId of adj.get(current) ?? []) {
      const deg = (inDegree.get(nextId) ?? 1) - 1;
      inDegree.set(nextId, deg);
      if (deg === 0) queue.push(nextId);
    }
  }

  for (const s of shots) {
    if (!order.includes(s.id)) order.push(s.id);
  }
  return order;
}

const LAYOUT_CARD_WIDTH = 232;
const LAYOUT_CARD_HEIGHT = 204;

function computeBoundingBoxCenter(nodes: StoryboardShotItem[]): { cx: number; cy: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  nodes.forEach((s, idx) => {
    const pos = s.position ?? { x: idx * 295 + 60, y: 120 };
    minX = Math.min(minX, pos.x);
    minY = Math.min(minY, pos.y);
    maxX = Math.max(maxX, pos.x + LAYOUT_CARD_WIDTH);
    maxY = Math.max(maxY, pos.y + LAYOUT_CARD_HEIGHT);
  });

  return {
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
  };
}

/**
 * Compute non-overlapping DAG/grid layout anchored in-place around the current
 * bounding box center of the target cards (`targetIds` if multi-selected, else all cards).
 */
export function computeDagLayoutPositions(
  shots: StoryboardShotItem[],
  mode: StoryboardLayoutMode,
  targetIds?: Set<string>,
): StoryboardShotItem[] {
  if (shots.length === 0) return shots;

  const activeSet = targetIds && targetIds.size > 1 ? targetIds : null;
  const targets = activeSet ? shots.filter((s) => activeSet.has(s.id)) : shots;
  if (targets.length === 0) return shots;

  const anchor = computeBoundingBoxCenter(targets);
  const rawPosById = new Map<string, { x: number; y: number }>();

  if (mode === "grid") {
    const cols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(targets.length))));
    const rows = Math.ceil(targets.length / cols);
    targets.forEach((s, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      rawPosById.set(s.id, {
        x: (col - (cols - 1) / 2) * DAG_STRIDE_X - LAYOUT_CARD_WIDTH / 2,
        y: (row - (rows - 1) / 2) * DAG_STRIDE_Y - LAYOUT_CARD_HEIGHT / 2,
      });
    });
  } else {
    const topo = getTopologicalShotOrder(targets);
    const adj = buildAdjacencyMap(targets);
    const layerById = new Map<string, number>();
    for (const id of topo) {
      layerById.set(id, 0);
    }
    for (const id of topo) {
      const base = layerById.get(id) ?? 0;
      for (const nextId of adj.get(id) ?? []) {
        layerById.set(nextId, Math.max(layerById.get(nextId) ?? 0, base + 1));
      }
    }

    const maxLayer = Math.max(0, ...layerById.values());
    const countByLayer = new Map<number, number>();
    for (const id of topo) {
      const layer = layerById.get(id) ?? 0;
      countByLayer.set(layer, (countByLayer.get(layer) ?? 0) + 1);
    }

    const slotInLayer = new Map<number, number>();
    for (const id of topo) {
      const layer = layerById.get(id) ?? 0;
      const lane = slotInLayer.get(layer) ?? 0;
      const laneCount = countByLayer.get(layer) ?? 1;
      slotInLayer.set(layer, lane + 1);
      rawPosById.set(
        id,
        mode === "horizontal"
          ? {
              x: (layer - maxLayer / 2) * DAG_STRIDE_X - LAYOUT_CARD_WIDTH / 2,
              y: (lane - (laneCount - 1) / 2) * DAG_STRIDE_Y - LAYOUT_CARD_HEIGHT / 2,
            }
          : {
              x: (lane - (laneCount - 1) / 2) * 320 - LAYOUT_CARD_WIDTH / 2,
              y: (layer - maxLayer / 2) * DAG_STRIDE_Y - LAYOUT_CARD_HEIGHT / 2,
            },
      );
    }
  }

  // Shift generated layout so its bounding box center stays locked at the original selection center
  const laidOutTargets = targets.map((s) => ({
    ...s,
    position: rawPosById.get(s.id) ?? s.position,
  }));
  const newCenter = computeBoundingBoxCenter(laidOutTargets);
  const dx = anchor.cx - newCenter.cx;
  const dy = anchor.cy - newCenter.cy;

  return shots.map((s) => {
    const raw = rawPosById.get(s.id);
    if (!raw) return s;
    return {
      ...s,
      position: {
        x: Math.round(raw.x + dx),
        y: Math.round(raw.y + dy),
      },
    };
  });
}

function applyEasing(alpha: number, easing?: StageKeyframe["easing"]): number {
  const t = Math.max(0, Math.min(1, alpha));
  if (easing === "easeInOutCubic") {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  }
  return t;
}

function lerpVec3(
  a: [number, number, number],
  b: [number, number, number],
  t: number,
): [number, number, number] {
  return [
    Number((a[0] + (b[0] - a[0]) * t).toFixed(3)),
    Number((a[1] + (b[1] - a[1]) * t).toFixed(3)),
    Number((a[2] + (b[2] - a[2]) * t).toFixed(3)),
  ];
}

/**
 * Evaluate interpolated stage camera keyframe at `localTimeSec` (within this shot clip)
 * so timeline playback drives ThreeStageViewport smoothly without mutating shot keyframes.
 */
export function interpolateStageCamera(stage: StagePayload, localTimeSec: number): StagePayload {
  const kfs = stage.camera.keyframes;
  if (kfs.length <= 1) return stage;

  const fps = Math.max(1, stage.camera.fps || 16);
  const timeOf = (k: StageKeyframe) => (typeof k.t_s === "number" ? k.t_s : k.frame / fps);
  const sorted = [...kfs].sort((a, b) => timeOf(a) - timeOf(b));
  const firstT = timeOf(sorted[0]);
  const lastT = timeOf(sorted[sorted.length - 1]);

  if (localTimeSec <= firstT) return stage;
  if (localTimeSec >= lastT) {
    const tail = sorted[sorted.length - 1];
    return {
      ...stage,
      camera: {
        ...stage.camera,
        keyframes: [{ ...sorted[0], pos: tail.pos, look_at: tail.look_at, focal_mm: tail.focal_mm, roll_deg: tail.roll_deg }, ...sorted.slice(1)],
      },
    };
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    const tA = timeOf(a);
    const tB = timeOf(b);
    if (localTimeSec >= tA && localTimeSec <= tB) {
      const span = Math.max(0.001, tB - tA);
      const u = applyEasing((localTimeSec - tA) / span, a.easing);
      const interpolated: StageKeyframe = {
        ...a,
        focal_mm: Number((a.focal_mm + (b.focal_mm - a.focal_mm) * u).toFixed(2)),
        pos: lerpVec3(a.pos, b.pos, u),
        look_at: lerpVec3(a.look_at, b.look_at, u),
        roll_deg: Number((a.roll_deg + (b.roll_deg - a.roll_deg) * u).toFixed(2)),
      };
      return {
        ...stage,
        camera: {
          ...stage.camera,
          keyframes: [interpolated, ...sorted.slice(1)],
        },
      };
    }
  }
  return stage;
}
