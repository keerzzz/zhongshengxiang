import {
  type ActorLandmarks,
  type CameraDerived,
  type PreflightResult,
  evaluateStage,
  runPreflight,
} from "@adt/core";
import type { AdtCardEnvelope, StagePayload } from "@adt/schema";

export interface ShotFrameNode {
  id: string;
  shotCode: string;
  x: number;
  y: number;
  stage: StagePayload;
  derived?: CameraDerived;
}

export class StoryboardGraph {
  private readonly nodes = new Map<string, ShotFrameNode>();

  addShotFrame(node: ShotFrameNode, landmarksBySlot?: Record<string, ActorLandmarks>): ShotFrameNode {
    const derived = evaluateStage(node.stage, landmarksBySlot);
    const saved: ShotFrameNode = {
      ...node,
      stage: { ...node.stage, canvas_node_id: node.id },
      derived,
    };
    this.nodes.set(node.id, saved);
    return saved;
  }

  linkSequence(fromId: string, toId: string): void {
    const src = this.nodes.get(fromId);
    if (!src || !this.nodes.has(toId)) {
      throw new Error(`Invalid link: ${fromId} -> ${toId}`);
    }
    const next = new Set(src.stage.next_shot_ids ?? []);
    next.add(toId);
    src.stage = { ...src.stage, next_shot_ids: Array.from(next) };
  }

  preflightShot(nodeId: string, assetsById: Record<string, AdtCardEnvelope>): PreflightResult {
    const node = this.nodes.get(nodeId);
    if (!node) throw new Error(`ShotFrameNode not found: ${nodeId}`);
    return runPreflight(node.stage, assetsById);
  }

  listNodes(): ShotFrameNode[] {
    return Array.from(this.nodes.values());
  }
}
