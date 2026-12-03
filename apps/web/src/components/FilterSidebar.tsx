import {
  Badge,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Input,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@zsx/ui";
import { Check, ChevronDown, ChevronRight, FolderPlus, Pencil, Plus, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";
import type { CustomCategory } from "../utils/custom-categories.js";
import type {
  LibraryScope,
  RecipeGroupNode,
  TaxonomyL1Node,
} from "../utils/taxonomy.js";

export interface FilterSidebarProps {
  readonly locale: Locale;
  readonly scope: LibraryScope;
  readonly l1Key: string | null;
  readonly l2Key: string | null;
  readonly recipeGroupKey: string | null;
  readonly dimensionCounts: Record<LibraryScope, number>;
  readonly l1Tree: readonly TaxonomyL1Node[];
  readonly recipeGroups: readonly RecipeGroupNode[];
  readonly customCategories?: readonly CustomCategory[] | undefined;
  readonly activeCustomCategoryId?: string | null | undefined;
  readonly selectedElementIds?: readonly string[] | undefined;
  readonly onSelectScope: (scope: LibraryScope) => void;
  readonly onSelectL1: (l1Key: string) => void;
  readonly onSelectL2: (l1Key: string, l2Key: string) => void;
  readonly onSelectRecipeGroup: (groupKey: string | null) => void;
  readonly onSelectCustomCategory?: ((id: string | null) => void) | undefined;
  readonly onCreateCustomCategory?: ((name: string) => void) | undefined;
  readonly onRenameCustomCategory?: ((id: string, nextName: string) => void) | undefined;
  readonly onDeleteCustomCategory?: ((id: string) => void) | undefined;
  readonly onAddSelectedToCustomCategory?: ((categoryId: string) => void) | undefined;
}

const SCOPE_DIM_ACCENT: Record<LibraryScope, string | undefined> = {
  ALL: undefined,
  RCP: "var(--zsx-dim-rcp)",
  D1: "var(--zsx-dim-d1)",
  D2: "var(--zsx-dim-d2)",
  D3: "var(--zsx-dim-d3)",
  SND: "var(--zsx-dim-snd)",
};

/**
 * Left workbench L0 dimension filter & 2-level taxonomy / recipe directory (240px).
 */
export function FilterSidebar({
  locale,
  scope,
  l1Key,
  l2Key,
  recipeGroupKey,
  dimensionCounts,
  l1Tree,
  recipeGroups,
  customCategories = [],
  activeCustomCategoryId = null,
  selectedElementIds = [],
  onSelectScope,
  onSelectL1,
  onSelectL2,
  onSelectRecipeGroup,
  onSelectCustomCategory,
  onCreateCustomCategory,
  onRenameCustomCategory,
  onDeleteCustomCategory,
  onAddSelectedToCustomCategory,
}: FilterSidebarProps) {
  const { t } = useTranslation();
  const [expandedL1, setExpandedL1] = useState<Record<string, boolean>>({});
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  useEffect(() => {
    if (l1Key) {
      setExpandedL1((prev) => (prev[l1Key] ? prev : { ...prev, [l1Key]: true }));
    }
  }, [l1Key]);

  const scopePills: readonly {
    readonly key: LibraryScope;
    readonly label: string;
    readonly tooltip: string;
    readonly isRecipe?: boolean;
  }[] = [
    { key: "ALL", label: t("scopeAll"), tooltip: t("dimTooltipAll") },
    { key: "RCP", label: t("scopeRecipes"), tooltip: t("dimTooltipRCP"), isRecipe: true },
    { key: "D1", label: t("scopeD1"), tooltip: t("dimTooltipD1") },
    { key: "D2", label: t("scopeD2"), tooltip: t("dimTooltipD2") },
    { key: "D3", label: t("scopeD3"), tooltip: t("dimTooltipD3") },
    { key: "SND", label: t("scopeSND"), tooltip: t("dimTooltipSND") },
  ];

  return (
    <div className="flex flex-col gap-3 p-3">
        {/* Top L0 Dimension Scope Pills */}
        <section aria-label={t("dimensionFilterLabel")} className="flex flex-col gap-1.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
            {t("dimensionFilterLabel")}
          </h2>
          <div className="grid grid-cols-2 gap-1.5">
            {scopePills.map((pill) => {
              const active = scope === pill.key;
              const dimColor = SCOPE_DIM_ACCENT[pill.key];
              const count = dimensionCounts[pill.key];
              return (
                <Tooltip key={pill.key}>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      data-testid={`dim-tab-${pill.key}`}
                      aria-pressed={active}
                      onClick={() => onSelectScope(pill.key)}
                      className={`flex items-center justify-between gap-1 rounded-md border px-2 py-1.5 text-left text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--zsx-accent)] ${
                        active
                          ? "border-[var(--zsx-accent)] bg-[var(--zsx-accent-soft)] text-[var(--zsx-text-primary)]"
                          : "border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-elevated)] text-[var(--zsx-text-secondary)] hover:border-[var(--zsx-border-strong)] hover:text-[var(--zsx-text-primary)]"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1.5 truncate">
                        {dimColor && (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: dimColor }}
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate">{pill.label}</span>
                      </span>
                      {pill.isRecipe ? (
                        <Badge
                          variant="muted"
                          className="zsx-mono px-1 py-0 text-[10px] tabular-nums"
                        >
                          {count}
                        </Badge>
                      ) : (
                        <span className="zsx-mono text-[10px] tabular-nums text-[var(--zsx-text-muted)]">
                          {count}
                        </span>
                      )}
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="right">{pill.tooltip}</TooltipContent>
                </Tooltip>
              );
            })}
          </div>
        </section>

        {/* Middle L1 -> L2 Strictly 2-Level Collapsible Tree OR Recipe Theme Groups */}
        {scope === "RCP" ? (
          <section aria-label={t("recipeGroupsLabel")} className="flex flex-col gap-1">
            <h2 className="mb-0.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
              {t("recipeGroupsLabel")}
            </h2>
            <button
              type="button"
              data-testid="taxonomy-rcp-ALL"
              aria-pressed={recipeGroupKey === null}
              onClick={() => onSelectRecipeGroup(null)}
              className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                recipeGroupKey === null
                  ? "bg-[var(--zsx-accent-soft)] font-semibold text-[var(--zsx-text-primary)]"
                  : "text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
              }`}
            >
              <span className="truncate">{t("allRecipeGroups")}</span>
              <span className="zsx-mono shrink-0 text-[11px] tabular-nums text-[var(--zsx-text-muted)]">
                {dimensionCounts.RCP}
              </span>
            </button>
            {recipeGroups.map((group) => {
              const active = recipeGroupKey === group.key;
              const label = locale === "en-US" ? group.labelEn : group.labelZh;
              return (
                <button
                  key={group.key}
                  type="button"
                  data-testid={`taxonomy-rcp-${group.key}`}
                  aria-pressed={active}
                  onClick={() => onSelectRecipeGroup(active ? null : group.key)}
                  className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors ${
                    active
                      ? "bg-[var(--zsx-accent-soft)] font-semibold text-[var(--zsx-text-primary)]"
                      : "text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                  }`}
                >
                  <span className="truncate">{label}</span>
                  <span className="zsx-mono shrink-0 text-[11px] tabular-nums text-[var(--zsx-text-muted)]">
                    {group.count}
                  </span>
                </button>
              );
            })}
          </section>
        ) : (
          <section aria-label={t("taxonomyDirectoryLabel")} className="flex flex-col gap-1">
            <h2 className="mb-0.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
              {t("taxonomyDirectoryLabel")}
            </h2>
            {l1Tree.map((node) => {
              const isSelectedL1 = l1Key === node.key;
              const isExpanded = Boolean(expandedL1[node.key]);
              const l1Label = locale === "en-US" ? node.labelEn : node.labelZh;
              const dimColor = SCOPE_DIM_ACCENT[node.dimension];
              return (
                <Collapsible
                  key={node.key}
                  open={isExpanded}
                  onOpenChange={(open) =>
                    setExpandedL1((prev) => ({ ...prev, [node.key]: open }))
                  }
                >
                  <CollapsibleTrigger asChild>
                    <button
                      type="button"
                      data-testid={`taxonomy-l1-${node.key}`}
                      aria-expanded={isExpanded}
                      onClick={(e) => {
                        if (!isSelectedL1 || l2Key !== null) {
                          e.preventDefault();
                          setExpandedL1((prev) => ({ ...prev, [node.key]: true }));
                          onSelectL1(node.key);
                        }
                      }}
                      className={`flex w-full items-center justify-between gap-1.5 rounded-md px-1.5 py-1.5 text-left text-xs transition-colors ${
                        isSelectedL1 && l2Key === null
                          ? "bg-[var(--zsx-accent-soft)] font-semibold text-[var(--zsx-text-primary)]"
                          : isSelectedL1
                            ? "font-semibold text-[var(--zsx-text-primary)] hover:bg-[var(--zsx-bg-muted)]"
                            : "text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-1">
                        {isExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-text-muted)]" aria-hidden="true" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--zsx-text-muted)]" aria-hidden="true" />
                        )}
                        {dimColor && (
                          <span
                            className="h-1.5 w-1.5 shrink-0 rounded-full"
                            style={{ backgroundColor: dimColor }}
                            aria-hidden="true"
                          />
                        )}
                        <span className="truncate">{l1Label}</span>
                      </span>
                      <span className="zsx-mono shrink-0 text-[11px] tabular-nums text-[var(--zsx-text-muted)]">
                        {node.count}
                      </span>
                    </button>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="mt-0.5 flex flex-col gap-0.5 pl-4">
                    {node.children.map((child) => {
                      const isSelectedL2 = isSelectedL1 && l2Key === child.key;
                      const l2Label = locale === "en-US" ? child.labelEn : child.labelZh;
                      return (
                        <button
                          key={child.key}
                          type="button"
                          data-testid={`taxonomy-l2-${child.key}`}
                          aria-pressed={isSelectedL2}
                          onClick={() => onSelectL2(node.key, child.key)}
                          className={`flex w-full items-center justify-between gap-2 rounded-md px-2 py-1 text-left text-[11px] transition-colors ${
                            isSelectedL2
                              ? "bg-[var(--zsx-accent-soft)] font-semibold text-[var(--zsx-text-primary)]"
                              : "text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                          }`}
                        >
                          <span className="truncate">{l2Label}</span>
                          <span className="zsx-mono shrink-0 text-[10px] tabular-nums text-[var(--zsx-text-muted)]">
                            {child.count}
                          </span>
                        </button>
                      );
                    })}
                  </CollapsibleContent>
                </Collapsible>
              );
            })}
          </section>
        )}

        {/* Custom Categories CRUD Section */}
        {onSelectCustomCategory && (
          <section
            data-testid="custom-categories-section"
            aria-label={t("customCategoriesTitle")}
            className="flex flex-col gap-1.5 border-t border-[var(--zsx-border-subtle)] pt-2.5"
          >
            <div className="flex items-center justify-between gap-1">
              <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                {t("customCategoriesTitle")}
              </h2>
              {onCreateCustomCategory && (
                <Button
                  variant="ghost"
                  size="icon"
                  data-testid="custom-category-create-btn"
                  aria-label={t("customCategoryCreateAria")}
                  title={t("customCategoryCreateAria")}
                  onClick={() => {
                    setCreatingCategory((v) => !v);
                    setNewCategoryName("");
                  }}
                  className="h-5 w-5"
                >
                  <FolderPlus className="h-3.5 w-3.5" aria-hidden="true" />
                </Button>
              )}
            </div>

            {creatingCategory && onCreateCustomCategory && (
              <div className="flex items-center gap-1">
                <Input
                  data-testid="custom-category-new-input"
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && newCategoryName.trim()) {
                      onCreateCustomCategory(newCategoryName.trim());
                      setNewCategoryName("");
                      setCreatingCategory(false);
                    }
                  }}
                  placeholder={t("customCategoryNamePlaceholder")}
                  className="h-6 flex-1 px-2 text-xs"
                />
                <Button
                  variant="default"
                  size="icon"
                  data-testid="custom-category-confirm-create-btn"
                  aria-label={t("customCategoryConfirmCreate")}
                  disabled={!newCategoryName.trim()}
                  onClick={() => {
                    if (newCategoryName.trim()) {
                      onCreateCustomCategory(newCategoryName.trim());
                      setNewCategoryName("");
                      setCreatingCategory(false);
                    }
                  }}
                  className="h-6 w-6 shrink-0"
                >
                  <Check className="h-3 w-3" aria-hidden="true" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("closeLabel")}
                  onClick={() => setCreatingCategory(false)}
                  className="h-6 w-6 shrink-0"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </Button>
              </div>
            )}

            {customCategories.length === 0 ? (
              <p className="text-[11px] text-[var(--zsx-text-muted)]">
                {t("customCategoryEmpty")}
              </p>
            ) : (
              <div className="flex flex-col gap-1">
                {customCategories.map((cat) => {
                  const isActive = activeCustomCategoryId === cat.id;
                  const isRenaming = renamingId === cat.id;
                  return (
                    <div key={cat.id} className="flex items-center gap-1">
                      {isRenaming && onRenameCustomCategory ? (
                        <div className="flex flex-1 items-center gap-1">
                          <Input
                            data-testid={`custom-category-rename-input-${cat.id}`}
                            value={renameDraft}
                            onChange={(e) => setRenameDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" && renameDraft.trim()) {
                                onRenameCustomCategory(cat.id, renameDraft.trim());
                                setRenamingId(null);
                              }
                            }}
                            className="h-6 flex-1 px-2 text-xs"
                          />
                          <Button
                            variant="default"
                            size="icon"
                            data-testid={`custom-category-rename-save-${cat.id}`}
                            aria-label={t("customCategorySaveRename")}
                            onClick={() => {
                              if (renameDraft.trim()) {
                                onRenameCustomCategory(cat.id, renameDraft.trim());
                              }
                              setRenamingId(null);
                            }}
                            className="h-6 w-6 shrink-0"
                          >
                            <Check className="h-3 w-3" aria-hidden="true" />
                          </Button>
                        </div>
                      ) : (
                        <>
                          <button
                            type="button"
                            data-testid={`custom-category-item-${cat.id}`}
                            aria-pressed={isActive}
                            onClick={() => onSelectCustomCategory(isActive ? null : cat.id)}
                            className={`flex min-w-0 flex-1 items-center justify-between gap-1.5 rounded-md px-2 py-1 text-left text-xs transition-colors ${
                              isActive
                                ? "bg-[var(--zsx-accent-soft)] font-semibold text-[var(--zsx-text-primary)]"
                                : "text-[var(--zsx-text-secondary)] hover:bg-[var(--zsx-bg-muted)] hover:text-[var(--zsx-text-primary)]"
                            }`}
                          >
                            <span className="truncate">{cat.name}</span>
                            <span className="zsx-mono shrink-0 text-[10px] tabular-nums text-[var(--zsx-text-muted)]">
                              {cat.elementIds.length}
                            </span>
                          </button>
                          {selectedElementIds.length > 0 && onAddSelectedToCustomCategory && (
                            <Button
                              variant="ghost"
                              size="icon"
                              data-testid={`custom-category-add-selected-${cat.id}`}
                              title={t("customCategoryAddSelected")}
                              aria-label={t("customCategoryAddSelected")}
                              onClick={() => onAddSelectedToCustomCategory(cat.id)}
                              className="h-6 w-6 shrink-0 text-[var(--zsx-accent)]"
                            >
                              <Plus className="h-3 w-3" aria-hidden="true" />
                            </Button>
                          )}
                          {onRenameCustomCategory && (
                            <Button
                              variant="ghost"
                              size="icon"
                              data-testid={`custom-category-rename-${cat.id}`}
                              title={t("customCategoryRenameAria")}
                              aria-label={t("customCategoryRenameAria")}
                              onClick={() => {
                                setRenamingId(cat.id);
                                setRenameDraft(cat.name);
                              }}
                              className="h-6 w-6 shrink-0"
                            >
                              <Pencil className="h-3 w-3" aria-hidden="true" />
                            </Button>
                          )}
                          {onDeleteCustomCategory && (
                            <Button
                              variant="ghost"
                              size="icon"
                              data-testid={`custom-category-delete-${cat.id}`}
                              title={t("customCategoryDeleteAria")}
                              aria-label={t("customCategoryDeleteAria")}
                              onClick={() => onDeleteCustomCategory(cat.id)}
                              className="h-6 w-6 shrink-0 text-[var(--zsx-text-muted)] hover:text-[var(--zsx-danger)]"
                            >
                              <Trash2 className="h-3 w-3" aria-hidden="true" />
                            </Button>
                          )}
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        )}
    </div>
  );
}
