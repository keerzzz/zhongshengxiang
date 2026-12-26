import type { LexiconRegistry } from "@zsx/lexicon";
import type { CharacterPack, ElementId, Project, SceneSpec } from "@zsx/spec";
import { Badge, Button, Input, NativeDialog } from "@zsx/ui";
import {
  AlertTriangle,
  Bookmark,
  Check,
  Clapperboard,
  CopyPlus,
  FolderPlus,
  Image as ImageIcon,
  Link2,
  MapPin,
  Palette,
  Pencil,
  Plus,
  Trash2,
  User,
  Volume2,
  X,
} from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";
import type { PersistProjectResult } from "../store/local-project-store.js";
import { ProjectMediaAssetsSection } from "./ProjectMediaAssetsSection.js";
import type { CustomCategory } from "../utils/custom-categories.js";
import { isHumanSubjectPack } from "../utils/actor-expressions.js";
import {
  getPrimaryRefImageUri,
  inspectAssetUsages,
  type AssetUsageReference,
  type ProjectAssetKind,
} from "../utils/project-asset-refs.js";

export interface ProjectAssetsViewProps {
  readonly locale: Locale;
  readonly project: Project;
  readonly registry: LexiconRegistry;
  readonly customCategories: readonly CustomCategory[];
  readonly selectedElementIds: readonly string[];
  readonly onLoadCharacterCopy: (pack: CharacterPack) => void;
  readonly onLoadSceneCopy: (scene: SceneSpec) => void;
  readonly onLoadStyleCopy: (elementIds: readonly ElementId[]) => void;
  readonly onBindCharacterToShot?: ((pack: CharacterPack) => Promise<PersistProjectResult>) | undefined;
  readonly onBindSceneToShot?: ((scene: SceneSpec) => Promise<PersistProjectResult>) | undefined;
  readonly onEditCharacter: (pack: CharacterPack) => void;
  readonly onEditScene: (scene: SceneSpec) => void;
  readonly onDeleteCharacter: (id: string) => Promise<PersistProjectResult>;
  readonly onDeleteScene: (id: string) => Promise<PersistProjectResult>;
  readonly onRemoveStyleBibleElement: (id: ElementId) => Promise<PersistProjectResult>;
  readonly onClearStyleBible: () => Promise<PersistProjectResult>;
  readonly onOpenStudio: () => void;
  readonly onJumpToCustomCategory: (categoryId: string) => void;
  readonly onCreateCustomCategory: (name: string) => void;
  readonly onRenameCustomCategory: (id: string, nextName: string) => void;
  readonly onDeleteCustomCategory: (id: string) => void;
  readonly onAddSelectedToCustomCategory: (categoryId: string) => void;
  /** B1: persists project media assets changes through the workbench project update path. */
  readonly onUpdateProject?: ((updater: (prev: Project) => Project) => Promise<unknown> | void) | undefined;
}

interface PendingDeleteTarget {
  readonly kind: ProjectAssetKind;
  readonly id: string;
  readonly name: string;
  readonly usages: readonly AssetUsageReference[];
}

function getBilingualName(
  name: string | { readonly zh: string; readonly en: string },
  locale: Locale,
): string {
  if (typeof name === "string") {
    return name;
  }
  return locale === "en-US" ? name.en : name.zh;
}

/**
 * Dedicated "My Project Assets" tab view separating project-level packs
 * (CharacterPacks, SceneSpecs, Style Bible, plus clearly labeled browser-local collections)
 * from the atomic lexicon catalog.
 */
export function ProjectAssetsView({
  locale,
  project,
  registry,
  customCategories,
  selectedElementIds,
  onLoadCharacterCopy,
  onLoadSceneCopy,
  onLoadStyleCopy,
  onBindCharacterToShot,
  onBindSceneToShot,
  onEditCharacter,
  onEditScene,
  onDeleteCharacter,
  onDeleteScene,
  onRemoveStyleBibleElement,
  onClearStyleBible,
  onOpenStudio,
  onJumpToCustomCategory,
  onCreateCustomCategory,
  onRenameCustomCategory,
  onDeleteCustomCategory,
  onAddSelectedToCustomCategory,
  onUpdateProject,
}: ProjectAssetsViewProps) {
  const { t } = useTranslation();
  const [deleteTarget, setDeleteTarget] = useState<PendingDeleteTarget | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [creatingCollection, setCreatingCollection] = useState(false);
  const [newCollectionName, setNewCollectionName] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  const styleBibleIds = project.styleBibleIds ?? [];

  const resolveElLabel = (id: string): string => {
    const el = registry.getElement(id);
    if (!el) {
      return id;
    }
    return locale === "en-US" ? el.name.en : el.name.zh;
  };

  const ageStageLabel = (stage: string | undefined): string => {
    switch (stage) {
      case "child":
        return t("ageStageChild");
      case "teen":
        return t("ageStageTeen");
      case "elder":
        return t("ageStageElder");
      default:
        return t("ageStageAdult");
    }
  };

  const requestDelete = (kind: ProjectAssetKind, id: string, name: string) => {
    const usages = inspectAssetUsages(project, kind, id, locale);
    setDeleteError(null);
    setDeleteTarget({ kind, id, name, usages });
  };

  const confirmDelete = async () => {
    if (!deleteTarget || deleteTarget.usages.length > 0 || deleting) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      const res =
        deleteTarget.kind === "character"
          ? await onDeleteCharacter(deleteTarget.id)
          : await onDeleteScene(deleteTarget.id);
      if (res.durable) {
        setDeleteTarget(null);
      } else {
        setDeleteError(t("persistUnavailableError"));
      }
    } finally {
      setDeleting(false);
    }
  };

  const formatUsageSummary = (usage: AssetUsageReference): string => {
    if (usage.shotLabel) {
      if (usage.sourceKind === "shot_stage_blocking") {
        return t("usageShotBlockingLabel", { shot: usage.shotLabel });
      }
      if (usage.sourceKind === "canvas_edge") {
        return t("usageCanvasEdgeShotLabel", { shot: usage.shotLabel });
      }
      return t("usageShotPackLabel", { shot: usage.shotLabel });
    }
    if (usage.canvasAssetId) {
      return t("usageCanvasAssetLabel", { id: usage.canvasAssetId });
    }
    return t("usageCanvasEdgeLabel", { id: usage.edgeId ?? "" });
  };

  return (
    <div
      data-testid="project-assets-view"
      className="zsx-scroll flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto pr-1 pb-6"
    >
      {/* Characters Section */}
      <section aria-label={t("projectBibleCharactersLabel")} className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <User className="h-4 w-4 text-[var(--zsx-dim-d1)]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--zsx-text-primary)]">
              {t("projectBibleCharactersLabel")}
            </h2>
            <Badge variant="muted" className="zsx-mono text-[11px] tabular-nums">
              {project.characters.length}
            </Badge>
          </div>
          <span className="text-[11px] text-[var(--zsx-text-muted)]">
            {t("projectAssetsCopyHint")}
          </span>
        </div>

        {project.characters.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-5 text-center text-xs text-[var(--zsx-text-muted)]">
            {t("projectAssetsEmptyCharacters")}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {project.characters.map((char) => {
              const charName = getBilingualName(char.name, locale);
              const refUri = getPrimaryRefImageUri(char.refs);
              const usages = inspectAssetUsages(project, "character", char.id, locale);
              return (
                <article
                  key={char.id}
                  data-testid={`project-char-card-${char.id}`}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-3"
                >
                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-start gap-3">
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)]">
                        {refUri ? (
                          <img
                            src={refUri}
                            alt={charName}
                            data-testid={`project-char-img-${char.id}`}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <ImageIcon
                            className="h-5 w-5 text-[var(--zsx-text-muted)]"
                            aria-hidden="true"
                          />
                        )}
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <h3 className="truncate text-sm font-semibold text-[var(--zsx-text-primary)]">
                          {charName}
                        </h3>
                        <div className="flex flex-wrap items-center gap-1">
                          {/* R10: non-human packs carry no human age/body defaults and must not show one. */}
                          {char.vrmParams?.ageStage !== undefined && isHumanSubjectPack(char) && (
                            <Badge variant="muted" className="text-[10px]">
                              {ageStageLabel(char.vrmParams.ageStage)}
                            </Badge>
                          )}
                          <Badge variant="muted" className="zsx-mono text-[10px] tabular-nums">
                            {t("projectAssetsElementCount", { count: char.elements.length })}
                          </Badge>
                          {usages.length > 0 && (
                            <Badge
                              variant="accent"
                              data-testid={`project-char-inuse-${char.id}`}
                              className="text-[10px]"
                            >
                              {t("projectAssetsInUseBadge", { count: usages.length })}
                            </Badge>
                          )}
                        </div>
                        {char.defaultVoiceId && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-[var(--zsx-text-secondary)]">
                            <Volume2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="truncate">{resolveElLabel(char.defaultVoiceId)}</span>
                          </span>
                        )}
                      </div>
                    </div>

                    {char.elements.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {char.elements.slice(0, 6).map((elId) => (
                          <span
                            key={elId}
                            className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-1.5 py-0.5 text-[10px] text-[var(--zsx-text-secondary)]"
                          >
                            {resolveElLabel(elId)}
                          </span>
                        ))}
                        {char.elements.length > 6 && (
                          <span className="px-1 text-[10px] text-[var(--zsx-text-muted)]">
                            +{char.elements.length - 6}
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--zsx-border-subtle)] pt-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      data-testid={`load-char-copy-${char.id}`}
                      onClick={() => onLoadCharacterCopy(char)}
                      className="flex-1 gap-1"
                    >
                      <CopyPlus className="h-3 w-3" aria-hidden="true" />
                      <span>{t("projectAssetsLoadCopyBtn")}</span>
                    </Button>
                    {onBindCharacterToShot && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-testid={`bind-char-shot-${char.id}`}
                        onClick={() => void onBindCharacterToShot(char)}
                        className="gap-1 border-[var(--zsx-accent)] text-[var(--zsx-accent)] hover:bg-[var(--zsx-accent-soft)]"
                      >
                        <Link2 className="h-3 w-3" aria-hidden="true" />
                        <span>{t("projectAssetsBindShotBtn")}</span>
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      data-testid={`edit-char-${char.id}`}
                      aria-label={t("projectAssetsEditAria", { name: charName })}
                      onClick={() => onEditCharacter(char)}
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      data-testid={`delete-char-${char.id}`}
                      aria-label={t("projectAssetsDeleteAria", { name: charName })}
                      onClick={() => requestDelete("character", char.id, charName)}
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Scenes Section */}
      <section aria-label={t("projectBibleScenesLabel")} className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <MapPin className="h-4 w-4 text-[var(--zsx-dim-d2)]" aria-hidden="true" />
          <h2 className="text-sm font-semibold text-[var(--zsx-text-primary)]">
            {t("projectBibleScenesLabel")}
          </h2>
          <Badge variant="muted" className="zsx-mono text-[11px] tabular-nums">
            {project.scenes.length}
          </Badge>
        </div>

        {project.scenes.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-5 text-center text-xs text-[var(--zsx-text-muted)]">
            {t("projectAssetsEmptyScenes")}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-3">
            {project.scenes.map((scene) => {
              const sceneName = getBilingualName(scene.name, locale);
              const refUri = getPrimaryRefImageUri(scene.refs);
              const usages = inspectAssetUsages(project, "scene", scene.id, locale);
              return (
                <article
                  key={scene.id}
                  data-testid={`project-scene-card-${scene.id}`}
                  className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] p-3"
                >
                  <div className="flex flex-col gap-2.5">
                    <div className="flex items-start gap-3">
                      <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-muted)]">
                        {refUri ? (
                          <img
                            src={refUri}
                            alt={sceneName}
                            data-testid={`project-scene-img-${scene.id}`}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <ImageIcon
                            className="h-5 w-5 text-[var(--zsx-text-muted)]"
                            aria-hidden="true"
                          />
                        )}
                      </div>
                      <div className="flex min-w-0 flex-1 flex-col gap-1">
                        <h3 className="truncate text-sm font-semibold text-[var(--zsx-text-primary)]">
                          {sceneName}
                        </h3>
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge variant="muted" className="zsx-mono text-[10px] tabular-nums">
                            {t("projectAssetsElementCount", { count: scene.elements.length })}
                          </Badge>
                          {usages.length > 0 && (
                            <Badge
                              variant="accent"
                              data-testid={`project-scene-inuse-${scene.id}`}
                              className="text-[10px]"
                            >
                              {t("projectAssetsInUseBadge", { count: usages.length })}
                            </Badge>
                          )}
                        </div>
                      </div>
                    </div>

                    {scene.elements.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {scene.elements.slice(0, 6).map((elId) => (
                          <span
                            key={elId}
                            className="rounded border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] px-1.5 py-0.5 text-[10px] text-[var(--zsx-text-secondary)]"
                          >
                            {resolveElLabel(elId)}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--zsx-border-subtle)] pt-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      data-testid={`load-scene-copy-${scene.id}`}
                      onClick={() => onLoadSceneCopy(scene)}
                      className="flex-1 gap-1"
                    >
                      <CopyPlus className="h-3 w-3" aria-hidden="true" />
                      <span>{t("projectAssetsLoadCopyBtn")}</span>
                    </Button>
                    {onBindSceneToShot && (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        data-testid={`bind-scene-shot-${scene.id}`}
                        onClick={() => void onBindSceneToShot(scene)}
                        className="gap-1 border-[var(--zsx-accent)] text-[var(--zsx-accent)] hover:bg-[var(--zsx-accent-soft)]"
                      >
                        <Link2 className="h-3 w-3" aria-hidden="true" />
                        <span>{t("projectAssetsBindShotBtn")}</span>
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      data-testid={`edit-scene-${scene.id}`}
                      aria-label={t("projectAssetsEditAria", { name: sceneName })}
                      onClick={() => onEditScene(scene)}
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      data-testid={`delete-scene-${scene.id}`}
                      aria-label={t("projectAssetsDeleteAria", { name: sceneName })}
                      onClick={() => requestDelete("scene", scene.id, sceneName)}
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* B1: project media assets mapped to slots (source/purpose/license, dedupe, metadata) */}
      <ProjectMediaAssetsSection
        locale={locale}
        project={project}
        onProjectChange={onUpdateProject}
      />

      {/* Style Bible Section */}
      <section aria-label={t("projectBibleStyleLabel")} className="flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-[var(--zsx-dim-d3)]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--zsx-text-primary)]">
              {t("projectBibleStyleLabel")}
            </h2>
            <Badge variant="muted" className="zsx-mono text-[11px] tabular-nums">
              {styleBibleIds.length}
            </Badge>
          </div>
          {styleBibleIds.length > 0 && (
            <div className="flex items-center gap-1.5">
              <Button
                type="button"
                variant="secondary"
                size="xs"
                data-testid="load-style-bible-copy-btn"
                onClick={() => onLoadStyleCopy(styleBibleIds)}
              >
                <CopyPlus className="h-3 w-3" aria-hidden="true" />
                <span>{t("projectAssetsLoadCopyBtn")}</span>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                data-testid="clear-style-bible-btn"
                onClick={() => void onClearStyleBible()}
              >
                <Trash2 className="h-3 w-3" aria-hidden="true" />
                <span>{t("clearSelection")}</span>
              </Button>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-3">
          {styleBibleIds.length === 0 ? (
            <p className="text-xs text-[var(--zsx-text-muted)]">{t("projectAssetsEmptyStyle")}</p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {styleBibleIds.map((id) => (
                <Badge
                  key={id}
                  variant="default"
                  data-testid={`project-style-pill-${id}`}
                  className="gap-1 py-0.5 text-xs"
                >
                  <span>{resolveElLabel(id)}</span>
                  <button
                    type="button"
                    onClick={() => void onRemoveStyleBibleElement(id)}
                    aria-label={t("activeChipRemoveAria", { label: resolveElLabel(id) })}
                    className="rounded-sm p-0.5 hover:bg-[var(--zsx-bg-muted)]"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </Badge>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Browser-local Custom Collections Section */}
      <section
        data-testid="project-assets-collections"
        aria-label={t("customCategoriesTitle")}
        className="flex flex-col gap-2.5 border-t border-[var(--zsx-border-subtle)] pt-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bookmark className="h-4 w-4 text-[var(--zsx-accent)]" aria-hidden="true" />
            <h2 className="text-sm font-semibold text-[var(--zsx-text-primary)]">
              {t("customCategoriesTitle")}
            </h2>
            <Badge variant="muted" className="text-[10px]">
              {t("projectAssetsLocalScopeBadge")}
            </Badge>
          </div>
          <Button
            type="button"
            variant="outline"
            size="xs"
            data-testid="assets-collection-create-btn"
            onClick={() => {
              setCreatingCollection((v) => !v);
              setNewCollectionName("");
            }}
          >
            <FolderPlus className="h-3 w-3" aria-hidden="true" />
            <span>{t("customCategoryCreateAria")}</span>
          </Button>
        </div>
        <p className="text-[11px] text-[var(--zsx-text-muted)]">
          {t("projectAssetsLocalScopeNotice")}
        </p>

        {creatingCollection && (
          <div className="flex max-w-sm items-center gap-1.5">
            <Input
              data-testid="assets-collection-new-input"
              value={newCollectionName}
              onChange={(e) => setNewCollectionName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && newCollectionName.trim()) {
                  onCreateCustomCategory(newCollectionName.trim());
                  setNewCollectionName("");
                  setCreatingCollection(false);
                }
              }}
              placeholder={t("customCategoryNamePlaceholder")}
              className="h-7 flex-1 text-xs"
            />
            <Button
              type="button"
              variant="default"
              size="xs"
              disabled={!newCollectionName.trim()}
              onClick={() => {
                if (newCollectionName.trim()) {
                  onCreateCustomCategory(newCollectionName.trim());
                  setNewCollectionName("");
                  setCreatingCollection(false);
                }
              }}
            >
              <Check className="h-3 w-3" aria-hidden="true" />
            </Button>
          </div>
        )}

        {customCategories.length === 0 ? (
          <p className="text-xs text-[var(--zsx-text-muted)]">{t("customCategoryEmpty")}</p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {customCategories.map((cat) => (
              <div
                key={cat.id}
                className="flex items-center gap-1.5 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] px-2.5 py-1.5 text-xs"
              >
                {renamingId === cat.id ? (
                  <div className="flex items-center gap-1">
                    <Input
                      value={renameDraft}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && renameDraft.trim()) {
                          onRenameCustomCategory(cat.id, renameDraft.trim());
                          setRenamingId(null);
                        }
                      }}
                      className="h-6 w-32 px-1.5 text-xs"
                    />
                    <Button
                      type="button"
                      variant="default"
                      size="icon"
                      className="h-6 w-6"
                      onClick={() => {
                        if (renameDraft.trim()) {
                          onRenameCustomCategory(cat.id, renameDraft.trim());
                        }
                        setRenamingId(null);
                      }}
                    >
                      <Check className="h-3 w-3" aria-hidden="true" />
                    </Button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      data-testid={`assets-collection-open-${cat.id}`}
                      onClick={() => onJumpToCustomCategory(cat.id)}
                      className="font-medium text-[var(--zsx-text-primary)] hover:text-[var(--zsx-accent)]"
                    >
                      {cat.name}
                    </button>
                    <span className="zsx-mono text-[10px] text-[var(--zsx-text-muted)]">
                      ({cat.elementIds.length})
                    </span>
                    {selectedElementIds.length > 0 && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="h-5 w-5"
                        title={t("customCategoryAddSelectedAria")}
                        onClick={() => onAddSelectedToCustomCategory(cat.id)}
                      >
                        <Plus className="h-3 w-3" aria-hidden="true" />
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-5 w-5"
                      onClick={() => {
                        setRenamingId(cat.id);
                        setRenameDraft(cat.name);
                      }}
                    >
                      <Pencil className="h-3 w-3" aria-hidden="true" />
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-5 w-5"
                      onClick={() => onDeleteCustomCategory(cat.id)}
                    >
                      <Trash2 className="h-3 w-3" aria-hidden="true" />
                    </Button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Safe Delete Dialog (blocks deletion when referenced, including legacy canvas bindings) */}
      <NativeDialog
        open={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title={
          deleteTarget && deleteTarget.usages.length > 0
            ? t("assetDeleteBlockedTitle")
            : t("assetDeleteConfirmTitle")
        }
        subtitle={deleteTarget?.name}
        closeLabel={t("closeLabel")}
        maxWidthClassName="max-w-md"
        footer={
          <div className="flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              data-testid="asset-delete-cancel-btn"
              onClick={() => setDeleteTarget(null)}
            >
              {t("projectBibleCancel")}
            </Button>
            {deleteTarget && deleteTarget.usages.length > 0 ? (
              <Button
                type="button"
                variant="default"
                size="sm"
                data-testid="asset-delete-go-studio-btn"
                onClick={() => {
                  setDeleteTarget(null);
                  onOpenStudio();
                }}
              >
                <Clapperboard className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("assetDeleteGoStudioBtn")}</span>
              </Button>
            ) : (
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={deleting}
                data-testid="asset-delete-confirm-btn"
                onClick={() => void confirmDelete()}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{t("assetDeleteConfirmBtn")}</span>
              </Button>
            )}
          </div>
        }
      >
        {deleteTarget && (
          <div data-testid="asset-delete-dialog-body" className="flex flex-col gap-3 text-xs">
            {deleteError && (
              <div
                role="alert"
                className="rounded-md border border-[var(--zsx-danger)] bg-[var(--zsx-danger-soft)] p-2.5 text-[var(--zsx-danger)]"
              >
                {deleteError}
              </div>
            )}
            {deleteTarget.usages.length > 0 ? (
              <>
                <div className="flex items-start gap-2 rounded-lg border border-[var(--zsx-warning)] bg-[var(--zsx-warning-soft)] p-3 text-[var(--zsx-warning)]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>{t("assetDeleteBlockedDesc", { name: deleteTarget.name })}</span>
                </div>
                <ul
                  data-testid="asset-delete-usage-list"
                  className="flex flex-col gap-1.5 rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-3 text-[var(--zsx-text-primary)]"
                >
                  {deleteTarget.usages.map((usage, idx) => (
                    <li key={`${usage.sourceKind}-${idx}`} className="flex items-center gap-1.5">
                      <span className="h-1.5 w-1.5 rounded-full bg-[var(--zsx-warning)]" />
                      <span>{formatUsageSummary(usage)}</span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-[var(--zsx-text-secondary)]">
                {t("assetDeleteConfirmDesc", { name: deleteTarget.name })}
              </p>
            )}
          </div>
        )}
      </NativeDialog>
    </div>
  );
}
