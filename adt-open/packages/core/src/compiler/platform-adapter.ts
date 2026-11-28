import type { PlatformProfile, PlatformVocabularyMap } from "./general-map.js";
import { BUILTIN_VOCABULARY_MAP, GENERAL_PLATFORM_PROFILE } from "./general-map.js";

export class PlatformAdapterRegistry {
  private maps: Record<string, PlatformProfile>;
  private version: string;

  constructor(customMap?: PlatformVocabularyMap) {
    this.version = customMap?.version ?? BUILTIN_VOCABULARY_MAP.version;
    this.maps = {
      ...BUILTIN_VOCABULARY_MAP.platforms,
      ...(customMap?.platforms ?? {}),
    };
  }

  getProfile(platformKey: string): PlatformProfile {
    return this.maps[platformKey] ?? GENERAL_PLATFORM_PROFILE;
  }

  getVersion(): string {
    return this.version;
  }
}
