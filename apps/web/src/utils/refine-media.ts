import {
  contentSha256OfDataUrl,
  sha256Hex,
  type CanonicalReference,
  type Project,
  type Shot,
} from "@zsx/spec";

/** Local inspection only. A picker id cannot be used as a generated reference or as a URI. */
export function localReviewMedia(
  project: Project,
  shot: Shot,
  references: readonly CanonicalReference[],
  isEn: boolean,
) {
  const sources = [
    ...(project.mediaAssets ?? []),
    ...project.characters.flatMap((character) => character.refs),
    ...project.scenes.flatMap((scene) => scene.refs ?? []),
    ...(project.canvasBindings?.assets ?? []).map((asset) => ({ ...asset, uri: asset.imageUri })),
  ];
  const items: { id: string; label: string; version: string }[] = [];
  const previews = new Map<string, string>();
  const versions: unknown[] = [];
  const digests = new Map<string, string>();
  const add = (role: string, label: string, uri: string | undefined, assetId?: string) => {
    if (!uri || !/^data:image\/(?:png|jpeg|webp|gif);base64,/i.test(uri)) return;
    const digest = digests.get(uri) ?? contentSha256OfDataUrl(uri);
    if (!digest) return;
    digests.set(uri, digest);
    const matches = sources.filter(
      (item) => item.uri === uri || item.sha256?.toLowerCase() === digest,
    );
    if (
      matches.some(
        (source) =>
          source.license_status === "restricted" ||
          (source.sha256 && source.sha256.toLowerCase() !== digest),
      )
    )
      return;
    const version = sha256Hex(
      JSON.stringify([
        assetId,
        digest,
        matches.map((source) => [
          source.id,
          source.version,
          source.license_status,
          source.purpose,
          "license_verified" in source ? source.license_verified : undefined,
          "relinked_at" in source && source.relinked_at,
        ]),
      ]),
    );
    const id = role + "-" + version.slice(0, 12);
    items.push({ id, label, version: digest.slice(0, 10) });
    previews.set(id, uri);
    versions.push([role, version]);
  };
  shot.keyframes.forEach((frame, index) =>
    add(
      "keyframe-" + index,
      (isEn ? "Keyframe " : "关键帧 ") + (index + 1) + " · " + frame.timeSec + "s",
      frame.imageUri,
    ),
  );
  // Only the compiler's effective frame bindings are eligible, never superseded control frames.
  references.forEach((ref, index) => {
    if (ref.licenseStatus === "restricted") return;
    const labels: Partial<Record<CanonicalReference["role"], string>> = {
      first_frame: isEn ? "First frame" : "首帧",
      last_frame: isEn ? "Last frame" : "尾帧",
      middle_frame: isEn ? "Middle frame" : "中间帧",
      reference_image: isEn ? "Reference image" : "参考图",
      element: isEn ? "Element reference" : "元素参考图",
    };
    const label = labels[ref.role];
    if (label) add(ref.role + "-" + index, label + " · " + (index + 1), ref.uri, ref.id);
  });
  for (const [index, layer] of (shot.semanticLayers ?? []).entries()) {
    if (layer.hidden) continue;
    const bound = sources.filter((source) => source.id === layer.referenceAssetId);
    if (
      layer.referenceAssetId &&
      (bound.length !== 1 || (layer.referenceUri && bound[0]?.uri !== layer.referenceUri))
    )
      continue;
    add(
      "layer-" + index,
      (isEn ? "Layer reference " : "图层参考 ") + (index + 1),
      layer.referenceUri ?? bound[0]?.uri,
      layer.referenceAssetId,
    );
  }
  return { items, previews, key: JSON.stringify(versions) };
}
