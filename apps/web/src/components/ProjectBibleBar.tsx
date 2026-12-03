import type { LexiconRegistry } from "@zsx/lexicon";
import type { ElementId, Project, VrmBodyParams } from "@zsx/spec";
import { Badge, Button, Input } from "@zsx/ui";
import { ChevronDown, ChevronRight, FolderHeart, MapPin, Palette, UserPlus, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";

export type ProjectPackMode = "character" | "scene";

export interface SaveCharacterPackInput {
  readonly name: string;
  readonly ageStage: VrmBodyParams["ageStage"];
  readonly refImageUri?: string | undefined;
  readonly elementIds: ElementId[];
}

export interface SaveScenePackInput {
  readonly name: string;
  readonly refImageUri?: string | undefined;
  readonly elementIds: ElementId[];
}

export interface ProjectBibleBarProps {
  readonly locale: Locale;
  readonly project: Project;
  readonly registry: LexiconRegistry;
  readonly selectedElementIds: readonly string[];
  readonly onSaveCharacterPack: (input: SaveCharacterPackInput) => void;
  readonly onSaveScenePack: (input: SaveScenePackInput) => void;
  readonly onSaveStyleBible: (elementIds: ElementId[]) => void;
  readonly onRemoveCharacterPack?: ((id: string) => void) | undefined;
  readonly onRemoveScenePack?: ((id: string) => void) | undefined;
}

function getBilingualLabel(
  name: string | { readonly zh: string; readonly en: string },
  locale: Locale,
): string {
  if (typeof name === "string") {
    return name;
  }
  return locale === "en-US" ? name.en : name.zh;
}

function toValidElementIds(ids: readonly string[]): ElementId[] {
  return ids.filter((id): id is ElementId => /^(D1|D2|D3|SND)\./.test(id));
}

/**
 * Compact collapsible S1 strip displaying saved project characters, scenes, and style bible,
 * with quick packing actions from currently selected elements.
 */
export function ProjectBibleBar({
  locale,
  project,
  registry,
  selectedElementIds,
  onSaveCharacterPack,
  onSaveScenePack,
  onSaveStyleBible,
  onRemoveCharacterPack,
  onRemoveScenePack,
}: ProjectBibleBarProps) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const [packMode, setPackMode] = useState<ProjectPackMode | null>(null);
  const [packName, setPackName] = useState("");
  const [ageStage, setAgeStage] = useState<VrmBodyParams["ageStage"]>("adult");
  const [refImageUri, setRefImageUri] = useState("");

  const validSelectedIds = toValidElementIds(selectedElementIds);
  const hasSelection = validSelectedIds.length > 0;
  const styleBibleIds = project.styleBibleIds ?? [];

  const getDefaultPackName = (mode: ProjectPackMode): string => {
    const preferredPrefix = mode === "character" ? "D1." : "D2.";
    const matchedId =
      validSelectedIds.find((id) => id.startsWith(preferredPrefix)) ?? validSelectedIds[0];
    const el = matchedId ? registry.getElement(matchedId) : undefined;
    if (el) {
      return locale === "en-US" ? el.name.en : el.name.zh;
    }
    return mode === "character"
      ? `${t("projectBibleCharDefault")} #${project.characters.length + 1}`
      : `${t("projectBibleSceneDefault")} #${project.scenes.length + 1}`;
  };

  const openPackForm = (mode: ProjectPackMode) => {
    if (!hasSelection) {
      return;
    }
    setExpanded(true);
    setPackMode(mode);
    setPackName(getDefaultPackName(mode));
    setAgeStage("adult");
    setRefImageUri("");
  };

  const handleConfirmPack = () => {
    if (!packMode) {
      return;
    }
    const trimmedName = packName.trim() || getDefaultPackName(packMode);
    const trimmedRef = refImageUri.trim() || undefined;
    if (packMode === "character") {
      const charIds = validSelectedIds.filter((id) => id.startsWith("D1."));
      onSaveCharacterPack({
        name: trimmedName,
        ageStage,
        refImageUri: trimmedRef,
        elementIds: charIds.length > 0 ? charIds : validSelectedIds,
      });
    } else {
      const sceneIds = validSelectedIds.filter((id) => id.startsWith("D2."));
      onSaveScenePack({
        name: trimmedName,
        refImageUri: trimmedRef,
        elementIds: sceneIds.length > 0 ? sceneIds : validSelectedIds,
      });
    }
    setPackMode(null);
    setPackName("");
    setRefImageUri("");
  };

  const handleSaveStyle = () => {
    if (!hasSelection) {
      return;
    }
    const styleIds = validSelectedIds.filter((id) => id.startsWith("D3."));
    onSaveStyleBible(styleIds.length > 0 ? styleIds : validSelectedIds);
    setExpanded(true);
  };

  return (
    <section
      data-testid="project-bible-bar"
      aria-label={t("projectBibleTitle")}
      className="flex shrink-0 flex-col gap-2 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-3 py-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          data-testid="project-bible-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className="flex min-w-0 items-center gap-1.5 text-left text-xs font-semibold text-[var(--zsx-text-primary)] hover:text-[var(--zsx-accent)]"
        >
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-text-muted)]" aria-hidden="true" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-text-muted)]" aria-hidden="true" />
          )}
          <FolderHeart className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-accent)]" aria-hidden="true" />
          <span className="truncate">{t("projectBibleTitle")}</span>
          <Badge variant="muted" className="zsx-mono ml-1 px-1.5 py-0 text-[10px] tabular-nums">
            {t("projectBibleSummary", {
              chars: project.characters.length,
              scenes: project.scenes.length,
              styles: styleBibleIds.length,
            })}
          </Badge>
        </button>

        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            variant="outline"
            size="xs"
            data-testid="save-character-pack-btn"
            disabled={!hasSelection}
            title={hasSelection ? t("saveCharacterPackBtn") : t("projectBibleNeedSelection")}
            onClick={() => openPackForm("character")}
            className="gap-1 text-[11px]"
          >
            <UserPlus className="h-3 w-3" aria-hidden="true" />
            <span>{t("saveCharacterPackBtn")}</span>
          </Button>
          <Button
            variant="outline"
            size="xs"
            data-testid="save-scene-pack-btn"
            disabled={!hasSelection}
            title={hasSelection ? t("saveScenePackBtn") : t("projectBibleNeedSelection")}
            onClick={() => openPackForm("scene")}
            className="gap-1 text-[11px]"
          >
            <MapPin className="h-3 w-3" aria-hidden="true" />
            <span>{t("saveScenePackBtn")}</span>
          </Button>
          <Button
            variant="outline"
            size="xs"
            data-testid="save-style-bible-btn"
            disabled={!hasSelection}
            title={hasSelection ? t("saveStyleBibleBtn") : t("projectBibleNeedSelection")}
            onClick={handleSaveStyle}
            className="gap-1 text-[11px]"
          >
            <Palette className="h-3 w-3" aria-hidden="true" />
            <span>{t("saveStyleBibleBtn")}</span>
          </Button>
        </div>
      </div>

      {expanded && (
        <div className="flex flex-col gap-2 border-t border-[var(--zsx-border-subtle)] pt-2">
          {packMode && (
            <div
              data-testid="project-bible-pack-form"
              className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--zsx-accent)] bg-[var(--zsx-bg-elevated)] p-2"
            >
              <Input
                data-testid="pack-name-input"
                value={packName}
                onChange={(e) => setPackName(e.target.value)}
                placeholder={
                  packMode === "character"
                    ? t("projectBibleCharNamePlaceholder")
                    : t("projectBibleSceneNamePlaceholder")
                }
                className="h-7 w-44 text-xs"
              />
              {packMode === "character" && (
                <select
                  data-testid="pack-age-stage-select"
                  value={ageStage}
                  onChange={(e) =>
                    setAgeStage(e.target.value as VrmBodyParams["ageStage"])
                  }
                  aria-label={t("projectBibleAgeStageLabel")}
                  className="h-7 rounded-md border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-2 text-xs text-[var(--zsx-text-primary)]"
                >
                  <option value="child">{t("ageStageChild")}</option>
                  <option value="teen">{t("ageStageTeen")}</option>
                  <option value="adult">{t("ageStageAdult")}</option>
                  <option value="elder">{t("ageStageElder")}</option>
                </select>
              )}
              <Input
                data-testid="pack-ref-uri-input"
                value={refImageUri}
                onChange={(e) => setRefImageUri(e.target.value)}
                placeholder={t("projectBibleRefUriPlaceholder")}
                className="h-7 min-w-44 flex-1 text-xs"
              />
              <Button
                variant="default"
                size="xs"
                data-testid="pack-confirm-btn"
                onClick={handleConfirmPack}
              >
                {t("projectBibleSaveConfirm")}
              </Button>
              <Button
                variant="ghost"
                size="xs"
                data-testid="pack-cancel-btn"
                onClick={() => setPackMode(null)}
              >
                {t("projectBibleCancel")}
              </Button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="font-medium text-[var(--zsx-text-secondary)]">
              {t("projectBibleCharactersLabel")}:
            </span>
            {project.characters.length === 0 ? (
              <span className="text-[var(--zsx-text-muted)]">{t("projectBibleNone")}</span>
            ) : (
              project.characters.map((char) => (
                <Badge
                  key={char.id}
                  variant="accent"
                  data-testid={`project-char-pill-${char.id}`}
                  className="gap-1 py-0.5 text-[11px]"
                >
                  <span>{getBilingualLabel(char.name, locale)}</span>
                  <span className="zsx-mono text-[10px] opacity-75">
                    ({char.elements.length})
                  </span>
                  {onRemoveCharacterPack && (
                    <button
                      type="button"
                      onClick={() => onRemoveCharacterPack(char.id)}
                      aria-label={t("activeChipRemoveAria", {
                        label: getBilingualLabel(char.name, locale),
                      })}
                      className="rounded-sm p-0.5 hover:bg-[var(--zsx-bg-muted)]"
                    >
                      <X className="h-2.5 w-2.5" aria-hidden="true" />
                    </button>
                  )}
                </Badge>
              ))
            )}

            <span className="ml-2 font-medium text-[var(--zsx-text-secondary)]">
              {t("projectBibleScenesLabel")}:
            </span>
            {project.scenes.length === 0 ? (
              <span className="text-[var(--zsx-text-muted)]">{t("projectBibleNone")}</span>
            ) : (
              project.scenes.map((scene) => (
                <Badge
                  key={scene.id}
                  variant="default"
                  data-testid={`project-scene-pill-${scene.id}`}
                  className="gap-1 py-0.5 text-[11px]"
                >
                  <span>{getBilingualLabel(scene.name, locale)}</span>
                  <span className="zsx-mono text-[10px] opacity-75">
                    ({scene.elements.length})
                  </span>
                  {onRemoveScenePack && (
                    <button
                      type="button"
                      onClick={() => onRemoveScenePack(scene.id)}
                      aria-label={t("activeChipRemoveAria", {
                        label: getBilingualLabel(scene.name, locale),
                      })}
                      className="rounded-sm p-0.5 hover:bg-[var(--zsx-bg-muted)]"
                    >
                      <X className="h-2.5 w-2.5" aria-hidden="true" />
                    </button>
                  )}
                </Badge>
              ))
            )}

            <span className="ml-2 font-medium text-[var(--zsx-text-secondary)]">
              {t("projectBibleStyleLabel")}:
            </span>
            {styleBibleIds.length === 0 ? (
              <span className="text-[var(--zsx-text-muted)]">{t("projectBibleNone")}</span>
            ) : (
              styleBibleIds.map((id) => {
                const el = registry.getElement(id);
                const label = el
                  ? locale === "en-US"
                    ? el.name.en
                    : el.name.zh
                  : id;
                return (
                  <Badge
                    key={id}
                    variant="muted"
                    data-testid={`project-style-pill-${id}`}
                    className="py-0.5 text-[11px]"
                  >
                    {label}
                  </Badge>
                );
              })
            )}
          </div>
        </div>
      )}
    </section>
  );
}
