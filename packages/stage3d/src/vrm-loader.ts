import { VRM, VRMLoaderPlugin } from "@pixiv/three-vrm";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";

/** Safe result union returned by `loadVrmFromUrl`. */
export type VrmLoadResult =
  | { readonly ok: true; readonly vrm: VRM }
  | { readonly ok: false; readonly error: string };

function validateSafeVrmUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return null;
  }

  // Allow safe relative paths without protocol prefixes or path-traversal escapes
  if (trimmed.startsWith("/") || trimmed.startsWith("./")) {
    if (trimmed.includes("..")) {
      return null;
    }
    return trimmed;
  }

  try {
    const parsed = new URL(trimmed);
    const protocol = parsed.protocol.toLowerCase();
    if (protocol === "https:" || protocol === "http:" || protocol === "blob:") {
      return parsed.href;
    }
    if (protocol === "data:") {
      const lower = trimmed.toLowerCase();
      if (
        lower.startsWith("data:model/gltf-binary") ||
        lower.startsWith("data:application/octet-stream")
      ) {
        return trimmed;
      }
      return null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Safely loads an external VRM 1.0 asset using `GLTFLoader` + `@pixiv/three-vrm`.
 * Rejects empty or unsafe URLs and traps SSR/jsdom loader failures without throwing.
 */
export async function loadVrmFromUrl(url: string): Promise<VrmLoadResult> {
  const safeUrl = validateSafeVrmUrl(url);
  if (!safeUrl) {
    return {
      ok: false,
      error: "Invalid or unsupported VRM URL. Only http(s), blob, glTF data URI, or relative paths are permitted.",
    };
  }

  if (typeof fetch !== "function") {
    return {
      ok: false,
      error: "VRM loading requires a runtime with global fetch support.",
    };
  }

  try {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.loadAsync(safeUrl);
    const userData = gltf.userData as { vrm?: VRM } | undefined;
    if (!userData?.vrm) {
      return {
        ok: false,
        error: "Loaded glTF asset does not contain a valid VRM 1.0 extension payload.",
      };
    }
    return { ok: true, vrm: userData.vrm };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      error: `Failed to load VRM asset: ${message}`,
    };
  }
}
