import type { Element, Recipe, TargetModelId } from "@zsx/spec";
import { Badge, DimensionBadge, NativeDialog, SupportMatrixBadge } from "@zsx/ui";
import { useTranslation } from "react-i18next";
import type { Locale } from "../i18n.js";

export type InspectableAsset =
  | { readonly kind: "element"; readonly asset: Element }
  | { readonly kind: "recipe"; readonly asset: Recipe };

export interface AssetDetailDialogProps {
  readonly open: boolean;
  readonly target: InspectableAsset | null;
  readonly locale: Locale;
  readonly selectedModel: TargetModelId;
  readonly onClose: () => void;
}

/**
 * Native `<dialog>` inspector displaying full 16-model support matrix,
 * prompt templates, model overrides, and `api_param_bindings`.
 */
export function AssetDetailDialog({
  open,
  target,
  locale,
  selectedModel,
  onClose,
}: AssetDetailDialogProps) {
  const { t } = useTranslation();
  const asset = target?.asset;
  const title = asset
    ? locale === "en-US"
      ? asset.name.en
      : asset.name.zh
    : t("detailTitleFallback");
  const subtitle = asset ? `${asset.id} · ${asset.path.join(" / ")}` : undefined;

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      closeLabel={t("closeLabel")}
    >
      {!target || !asset ? (
        <p className="text-sm text-[var(--zsx-text-secondary)]">{t("detailNoData")}</p>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            <DimensionBadge dimension={asset.dimension} />
            <Badge variant="muted" className="zsx-mono text-xs">
              {asset.id}
            </Badge>
            {asset.tier && (
              <Badge variant="outline" className="text-[11px]">
                {asset.tier === "core" ? t("tierCore") : t("tierExtended")}
              </Badge>
            )}
          </div>

          {target.kind === "element" && (
            <section className="flex flex-col gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                {t("detailBilingualPrompt")}
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-3">
                  <div className="mb-1 text-[11px] font-semibold text-[var(--zsx-text-muted)]">
                    {t("detailPromptZh")}
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--zsx-text-primary)]">
                    {target.asset.prompt.zh}
                  </p>
                </div>
                <div className="rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-3">
                  <div className="mb-1 text-[11px] font-semibold text-[var(--zsx-text-muted)]">
                    {t("detailPromptEn")}
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--zsx-text-primary)]">
                    {target.asset.prompt.en}
                  </p>
                </div>
              </div>
            </section>
          )}

          <section className="flex flex-col gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
              {t("detailSupportMatrix")}
            </h2>
            <SupportMatrixBadge
              support={asset.support ?? {}}
              selectedModel={selectedModel}
              locale={locale}
              showAll
            />
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
              {t("detailOverrides")}
            </h2>
            {asset.overrides && Object.keys(asset.overrides).length > 0 ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {Object.entries(asset.overrides).map(([modelId, ov]) => (
                  <div
                    key={modelId}
                    className="rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2.5 text-xs"
                  >
                    <div className="mb-1 flex items-center gap-1.5">
                      <span className="text-[10px] font-medium text-[var(--zsx-text-muted)]">
                        {t("detailModelLabel")}
                      </span>
                      <span className="zsx-mono font-semibold text-[var(--zsx-accent)]">
                        {modelId}
                      </span>
                    </div>
                    <p className="text-[var(--zsx-text-primary)]">{ov.prompt}</p>
                    {ov.notes && (
                      <p className="mt-1 text-[11px] text-[var(--zsx-text-muted)]">{ov.notes}</p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--zsx-text-muted)]">{t("detailNoData")}</p>
            )}
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
              {t("detailApiBindings")}
            </h2>
            {asset.api_param_bindings && Object.keys(asset.api_param_bindings).length > 0 ? (
              <pre className="zsx-mono overflow-x-auto rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-3 text-xs text-[var(--zsx-text-secondary)]">
                {JSON.stringify(asset.api_param_bindings, null, 2)}
              </pre>
            ) : (
              <p className="text-xs text-[var(--zsx-text-muted)]">{t("detailNoData")}</p>
            )}
          </section>

          {asset.conflict_rules && (
            <section className="flex flex-col gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                {t("detailConflictRules")}
              </h2>
              <pre className="zsx-mono overflow-x-auto rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-3 text-xs text-[var(--zsx-text-secondary)]">
                {JSON.stringify(asset.conflict_rules, null, 2)}
              </pre>
            </section>
          )}
        </div>
      )}
    </NativeDialog>
  );
}
