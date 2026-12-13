import type { Project, ReferenceAsset } from "./domain.js";

const CONTROL_IMAGES = ["firstFrameUri", "lastFrameUri", "openPoseUri", "depthMapUri"] as const;

type MediaLocation =
  | { ownerKind: "character_ref" | "scene_ref"; field: "uri"; itemIndex: number }
  | { ownerKind: "canvas_asset"; field: "imageUri" }
  | { ownerKind: "shot_keyframe"; field: "imageUri"; itemIndex: number }
  | { ownerKind: "control_pack"; field: (typeof CONTROL_IMAGES)[number] }
  | { ownerKind: "character_vrm" | "actor_vrm"; field: "vrmUrl" | "bodyParams.vrmUrl" };

export type NonPortableMediaReference = Readonly<MediaLocation & {
  ownerId: string;
  ownerIndex: number;
  mediaKind: ReferenceAsset["kind"];
  uri: string;
  reason: string;
}>;

/** Inspect only schema-defined media slots. Never fetch a URI or infer access to it. */
export function findNonPortableMedia(project: Project): NonPortableMediaReference[] {
  const issues: NonPortableMediaReference[] = [];
  function check(
    ownerIndex: number, ownerId: string, location: MediaLocation,
    uri: string | undefined, mediaKind: ReferenceAsset["kind"] = "image",
  ) {
    if (uri === undefined) return;
    const value = uri.trim();
    let reason: string;
    if (!value) reason = "empty URI";
    else if (/^blob:/i.test(value)) reason = "ephemeral browser blob URI";
    else if (/^zsx:\/\/canvas-asset\//i.test(value)) reason = "legacy canvas placeholder";
    else if (/^(?:file:|[A-Za-z]:[\\/]|[\\/]|\.{1,2}[\\/])/i.test(value)) reason = "machine-local path";
    else return;
    issues.push({ ...location, ownerIndex, ownerId, mediaKind, uri, reason });
  }

  project.characters.forEach((pack, i) => {
    pack.refs.forEach((ref, itemIndex) => {
      check(i, `${pack.id}:${ref.id}`, { ownerKind: "character_ref", field: "uri", itemIndex }, ref.uri, ref.kind);
    });
    check(i, pack.id, { ownerKind: "character_vrm", field: "vrmUrl" }, pack.vrmParams?.vrmUrl, "vrm");
  });
  project.scenes.forEach((scene, i) => {
    scene.refs?.forEach((ref, itemIndex) => {
      check(i, `${scene.id}:${ref.id}`, { ownerKind: "scene_ref", field: "uri", itemIndex }, ref.uri, ref.kind);
    });
  });
  project.canvasBindings?.assets.forEach((asset, i) => {
    check(i, asset.id, { ownerKind: "canvas_asset", field: "imageUri" }, asset.imageUri);
  });
  project.shots.forEach((shot, i) => {
    shot.keyframes.forEach((kf, itemIndex) => {
      check(i, `${shot.id}:kf[${itemIndex}]`, { ownerKind: "shot_keyframe", field: "imageUri", itemIndex }, kf.imageUri);
    });
    for (const field of CONTROL_IMAGES) {
      check(i, shot.id, { ownerKind: "control_pack", field }, shot.controlPack?.[field]);
    }
    for (const actor of shot.stageBlocking ?? []) {
      const id = `${shot.id}:${actor.actorId}`;
      check(i, id, { ownerKind: "actor_vrm", field: "vrmUrl" }, actor.vrmUrl, "vrm");
      check(i, id, { ownerKind: "actor_vrm", field: "bodyParams.vrmUrl" }, actor.bodyParams?.vrmUrl, "vrm");
    }
  });
  return issues;
}
