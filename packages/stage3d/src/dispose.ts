import type * as THREE from "three";

/** Counts of unique GPU resources disposed by `disposeObject3D`. */
export interface DisposeStats {
  readonly geometries: number;
  readonly materials: number;
  readonly textures: number;
}

/** Callbacks invoked when a WebGL canvas context is lost or restored. */
export interface WebGLContextHandlers {
  readonly onContextLost: () => void;
  readonly onContextRestored: () => void;
}

interface DisposableTexture {
  readonly isTexture: true;
  dispose: () => void;
}

interface DisposableResource {
  dispose?: (() => void) | undefined;
}

function isDisposableTexture(value: unknown): value is DisposableTexture {
  return (
    value !== null &&
    typeof value === "object" &&
    "isTexture" in value &&
    (value as { isTexture?: unknown }).isTexture === true &&
    "dispose" in value &&
    typeof (value as { dispose?: unknown }).dispose === "function"
  );
}

/**
 * Recursively traverses a Three.js `Object3D` tree and disposes unique geometries,
 * single or array materials, and any texture references attached to material properties.
 */
export function disposeObject3D(root: THREE.Object3D | null | undefined): DisposeStats {
  if (!root) {
    return { geometries: 0, materials: 0, textures: 0 };
  }

  const disposedGeometries = new Set<object>();
  const disposedSkeletons = new Set<object>();
  const visitedMaterials = new Set<object>();
  const disposedMaterials = new Set<object>();
  const disposedTextures = new Set<object>();

  const collectTexture = (value: unknown): void => {
    if (isDisposableTexture(value) && !disposedTextures.has(value)) {
      disposedTextures.add(value);
      value.dispose();
    } else if (Array.isArray(value)) {
      for (const item of value) {
        collectTexture(item);
      }
    }
  };

  const visit = (node: unknown): void => {
    if (!node || typeof node !== "object") {
      return;
    }

    const candidate = node as {
      geometry?: (object & DisposableResource) | null;
      skeleton?: (object & DisposableResource & { boneTexture?: unknown }) | null;
      material?: (object & DisposableResource) | readonly unknown[] | null;
    };

    const geometry = candidate.geometry;
    if (geometry && typeof geometry === "object" && !disposedGeometries.has(geometry)) {
      if (typeof geometry.dispose === "function") {
        disposedGeometries.add(geometry);
        geometry.dispose();
      }
    }

    const skeleton = candidate.skeleton;
    if (skeleton && typeof skeleton === "object" && !disposedSkeletons.has(skeleton)) {
      disposedSkeletons.add(skeleton);
      collectTexture(skeleton.boneTexture);
      if (typeof skeleton.dispose === "function") {
        skeleton.dispose();
      }
    }

    const rawMaterial = candidate.material;
    const materials = Array.isArray(rawMaterial)
      ? rawMaterial
      : rawMaterial
        ? [rawMaterial]
        : [];

    for (const mat of materials) {
      if (!mat || typeof mat !== "object" || visitedMaterials.has(mat)) {
        continue;
      }
      visitedMaterials.add(mat);

      for (const value of Object.values(mat)) {
        collectTexture(value);
      }

      const maybeUniforms = (mat as { uniforms?: Record<string, { value?: unknown }> | null }).uniforms;
      if (maybeUniforms && typeof maybeUniforms === "object") {
        for (const uniform of Object.values(maybeUniforms)) {
          if (uniform && typeof uniform === "object" && "value" in uniform) {
            collectTexture(uniform.value);
          }
        }
      }

      const matRecord = mat as DisposableResource;
      if (typeof matRecord.dispose === "function") {
        disposedMaterials.add(mat);
        matRecord.dispose();
      }
    }
  };

  if (typeof root.traverse === "function") {
    root.traverse((obj) => {
      visit(obj);
    });
  } else {
    visit(root);
  }

  return {
    geometries: disposedGeometries.size,
    materials: disposedMaterials.size,
    textures: disposedTextures.size,
  };
}

/**
 * Attaches `webglcontextlost` and `webglcontextrestored` listeners to a WebGL canvas
 * and returns an idempotent cleanup callback removing both listeners.
 */
export function attachWebGLContextListeners(
  canvas: HTMLCanvasElement,
  handlers: WebGLContextHandlers,
): () => void {
  const handleContextLost = (event: Event): void => {
    if (typeof event.preventDefault === "function") {
      event.preventDefault();
    }
    handlers.onContextLost();
  };

  const handleContextRestored = (): void => {
    handlers.onContextRestored();
  };

  canvas.addEventListener("webglcontextlost", handleContextLost);
  canvas.addEventListener("webglcontextrestored", handleContextRestored);

  return () => {
    canvas.removeEventListener("webglcontextlost", handleContextLost);
    canvas.removeEventListener("webglcontextrestored", handleContextRestored);
  };
}
