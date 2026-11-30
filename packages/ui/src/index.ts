import type { DimensionKind, SupportLevel } from "@zsx/spec";

export interface UiComponentToken {
  readonly name: string;
  readonly dimension?: DimensionKind | undefined;
  readonly supportLevel?: SupportLevel | undefined;
}

export { cn } from "./utils/cn.js";

export { AppShell, type AppShellProps } from "./components/AppShell.js";
export { DimensionBadge, type DimensionBadgeProps } from "./components/DimensionBadge.js";
export { ElementCard, type ElementCardProps } from "./components/ElementCard.js";
export { GuardrailBadge, type GuardrailBadgeProps } from "./components/GuardrailBadge.js";
export { NativeDialog, type NativeDialogProps } from "./components/NativeDialog.js";
export { SupportLevelDot, type SupportLevelDotProps } from "./components/SupportLevelDot.js";
export {
  SupportMatrixBadge,
  type SupportMatrixBadgeProps,
} from "./components/SupportMatrixBadge.js";
export {
  COLOR_SCHEME_STORAGE_KEY,
  ThemeToggle,
  useColorScheme,
  type ColorScheme,
  type StoredColorScheme,
  type ThemeToggleProps,
  type UseColorSchemeResult,
} from "./components/ThemeToggle.js";
