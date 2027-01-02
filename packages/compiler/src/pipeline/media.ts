import {
  classifyProjectMediaUri, contentSha256OfDataUrl,
  type CanonicalReference, type CanvasAssetSpec, type Project, type ReferenceAsset,
  type Shot, type ShotControlPackRef,
} from "@zsx/spec";
import type { CompileWarning, PromptLanguage } from "../types.js";
import { pickMsg } from "./helpers.js";

type Source = ReferenceAsset | CanvasAssetSpec;

export function commercialUseIssue(
  sources: readonly Pick<CanonicalReference, "purpose">[], field: string, language: PromptLanguage,
): CompileWarning | undefined {
  if (!sources.some(({ purpose }) => /^(?:non_commercial|internal_only|editorial)$/.test(purpose?.trim() ?? ""))) {
    return undefined;
  }
  return {
    code: "MEDIA_USE_RESTRICTED", field,
    message: field + " · " + pickMsg(language, "许可范围不含商用。", "This license excludes commercial use."),
  };
}

function address(asset: Source) {
  return "uri" in asset ? asset.uri : asset.imageUri;
}

function status(asset: Source) {
  if (asset.license_status) return asset.license_status;
  if ("license_verified" in asset && asset.license_verified !== undefined) {
    return asset.license_verified ? "verified" : "unverified";
  }
  return "unknown";
}

/** Track intent by role and source. Only real content hashes can match two different data URLs. */
export function checkShotMedia(
  project: Project, shot: Shot, assets: readonly CanvasAssetSpec[],
  uses: ReadonlyMap<CanonicalReference, Source | undefined>, controls: ShotControlPackRef | undefined,
  commercial: boolean, language: PromptLanguage,
) {
  const issues: CompileWarning[] = [];
  const warnings: CompileWarning[] = [];
  const hashes = new Map<string, string | undefined>();
  function digest(uri: string | undefined) {
    if (!uri?.startsWith("data:")) return undefined;
    if (!hashes.has(uri)) hashes.set(uri, contentSha256OfDataUrl(uri));
    return hashes.get(uri);
  }
  const sources: Source[] = [
    ...assets.filter(asset => asset.imageUri), ...(project.mediaAssets ?? []),
    ...project.characters.flatMap(pack => pack.refs), ...project.scenes.flatMap(scene => scene.refs ?? []),
  ];
  function inspect(uri: string, role: string, selected?: Source, visited = new Set<string>()) {
    const hash = digest(uri);
    const same = sources.filter(source => address(source) === uri || (hash && digest(address(source)) === hash));
    const source = selected ?? (same.length === 1 ? same[0] : undefined);
    const id = source?.id ?? role;
    const field = [shot.id, role, id].join("/");
    function flag(code: string, zh: string, en: string, needsProof = false) {
      const target = needsProof && !commercial ? warnings : issues;
      target.push({ code, field, message: field + " · " + pickMsg(language, zh, en) });
    }
    const portability = classifyProjectMediaUri(uri);
    if (portability.sensitive || portability.reasonCode === "local_path" || portability.reasonCode === "stripped" ||
        portability.reasonCode === "blob" || portability.reasonCode === "legacy_placeholder" || !uri) {
      flag("MEDIA_RELINK_REQUIRED", "交付前请重连可携带的媒体。", "Relink portable media before delivery.");
    }
    if (visited.has(id)) return source;
    visited.add(id);
    const restricted = same.find(item => status(item) === "restricted");
    const limited = commercial && commercialUseIssue(same, field, language);
    const conflicting = same.some(item => item.sha256 && (hash ?? source?.sha256)?.toLowerCase() !== item.sha256.toLowerCase());
    if (restricted) {
      flag("MEDIA_RESTRICTED", "该素材或同内容来源 " + restricted.id + " 受限。", "Media or matching source " + restricted.id + " is restricted.");
    } else if (limited) {
      issues.push(limited);
    } else if (source?.sha256 && hash && source.sha256.toLowerCase() !== hash) {
      flag("MEDIA_CONTENT_CHANGED", "内容与许可记录不符，请重连并复核。", "Content changed. Relink and verify permission.");
    } else if (!source || status(source) !== "verified" ||
        ("license_verified" in source && source.license_verified === false) ||
        conflicting) {
      flag("MEDIA_LICENSE_UNCONFIRMED", "请核实本次用途的授权。", "Verify permission for this use.", true);
    }
    const parents = new Set<string>();
    for (const item of same) {
      for (const edge of project.assetDependencies ?? []) {
        if (edge.kind === "derived_from" && edge.fromAssetId === item.id) parents.add(edge.toAssetId);
      }
      for (const frame of project.shots) {
        for (const edit of frame.localImageRetakes ?? []) {
          if (edit.outputAssetId !== item.id) continue;
          for (const parent of [edit.baseImageAssetId, edit.maskAssetId, edit.overlayAssetId]) parents.add(parent);
        }
      }
      for (const clip of project.timeline.clips) {
        const history = clip.localVideoRetake;
        if (!history) continue;
        for (const version of history.versions) {
          if (version.outputAssetId !== item.id) continue;
          parents.add(history.sourceAssetId);
          parents.add(version.replacementAssetId);
        }
      }
    }
    for (const parent of parents) {
      const asset = sources.find(s => s.id === parent);
      if (!asset) flag("MEDIA_SOURCE_MISSING", "缺少派生来源 " + parent, "Missing source " + parent, true);
      else inspect(address(asset) ?? "", role, asset, visited);
    }
    return source;
  }
  for (const [ref, asset] of uses) {
    const chosen = inspect(ref.uri, ref.role, asset);
    if (!chosen) continue;
    const sha256 = digest(ref.uri) ?? chosen.sha256;
    if (status(chosen) !== "unknown" || chosen.version || sha256 || chosen.source || chosen.purpose) {
      ref.id = chosen.id;
      ref.licenseStatus = status(chosen);
      if (sha256) ref.sha256 = sha256;
      if (chosen.version) ref.version = chosen.version;
      if (chosen.source) ref.source = chosen.source;
      if (chosen.purpose) ref.purpose = chosen.purpose;
    }
  }
  for (const layer of shot.semanticLayers ?? []) {
    if (layer.hidden || (!layer.referenceAssetId && !layer.referenceUri)) continue;
    const asset = sources.find(s => s.id === layer.referenceAssetId);
    const uri = layer.referenceUri ?? (asset && address(asset));
    if (!uri || (layer.referenceAssetId && !asset) || (asset && address(asset) !== uri)) {
      issues.push({ code: "MEDIA_LAYER_CHANGED", field: layer.id,
        message: layer.id + pickMsg(language, " 图层引用已改变，请重连。", " layer reference changed. Relink it.") });
    } else inspect(uri, "layer-" + layer.id, asset);
  }
  if (controls) {
    for (const field of ["firstFrameUri", "lastFrameUri", "openPoseUri", "depthMapUri"] as const) {
      const uri = controls[field];
      if (!uri || [...uses.keys()].some(ref => ref.uri === uri &&
          ((field === "firstFrameUri" && ref.role === "first_frame") ||
            (field === "lastFrameUri" && ref.role === "last_frame")))) continue;
      inspect(uri, field);
    }
  }
  return { issues, warnings };
}
