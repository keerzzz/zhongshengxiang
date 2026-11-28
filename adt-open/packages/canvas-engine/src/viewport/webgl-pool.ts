export type ViewportSlotKind = "interactive" | "offscreen_snapshot";

export interface ActiveViewportRecord {
  nodeId: string;
  kind: ViewportSlotKind;
  lastUsedTick: number;
}

/**
 * Deterministic WebGL viewport pool (F-v2-01):
 * Enforces maxActiveContexts <= 2 (1 interactive + 1 background snapshot renderer)
 * so 50+ storyboard ShotFrameNodes never trigger WebGL context loss.
 */
export class WebGLViewportPool {
  private readonly maxActive: number;
  private tick = 0;
  private readonly active = new Map<string, ActiveViewportRecord>();
  private readonly snapshots = new Map<string, string>();

  constructor(maxActive = 2) {
    if (maxActive < 1 || maxActive > 2) {
      throw new Error("ADT WebGLViewportPool requires maxActive in [1, 2]");
    }
    this.maxActive = maxActive;
  }

  acquire(nodeId: string, kind: ViewportSlotKind = "interactive"): { evictedNodeId: string | null } {
    this.tick += 1;
    if (this.active.has(nodeId)) {
      const rec = this.active.get(nodeId)!;
      rec.kind = kind;
      rec.lastUsedTick = this.tick;
      return { evictedNodeId: null };
    }

    let evictedNodeId: string | null = null;
    if (this.active.size >= this.maxActive) {
      // Evict LRU slot (preferring offscreen slots before active interactive slot)
      let candidate: ActiveViewportRecord | null = null;
      for (const rec of this.active.values()) {
        if (!candidate) {
          candidate = rec;
          continue;
        }
        if (candidate.kind === "interactive" && rec.kind !== "interactive") {
          candidate = rec;
        } else if (candidate.kind === rec.kind && rec.lastUsedTick < candidate.lastUsedTick) {
          candidate = rec;
        }
      }
      if (candidate) {
        evictedNodeId = candidate.nodeId;
        this.active.delete(candidate.nodeId);
      }
    }

    this.active.set(nodeId, { nodeId, kind, lastUsedTick: this.tick });
    return { evictedNodeId };
  }

  releaseToSnapshot(nodeId: string, snapshotDataUrl: string): void {
    this.snapshots.set(nodeId, snapshotDataUrl);
    this.active.delete(nodeId);
  }

  getSnapshot(nodeId: string): string | undefined {
    return this.snapshots.get(nodeId);
  }

  activeCount(): number {
    return this.active.size;
  }

  activeNodeIds(): string[] {
    return Array.from(this.active.keys());
  }
}
