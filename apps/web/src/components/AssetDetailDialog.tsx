import type { Element, Recipe, TargetModelId } from "@zsx/spec";
import { DimensionBadge, NativeDialog, SupportMatrixBadge } from "@zsx/ui";
import type { Locale, WebMessages } from "../i18n.js";

export type InspectableAsset =
  | { readonly kind: "element"; readonly asset: Element }
  | { readonly kind: "recipe"; readonly asset: Recipe };

export interface AssetDetailDialogProps {
  readonly open: boolean;
  readonly target: InspectableAsset | null;
  readonly locale: Locale;
  readonly messages: WebMessages;
  readonly selectedModel: TargetModelId;
  readonly onClose: () => void;
}

/**
 * Native `<dialog>` inspector displaying full 16-model support matrix,
 * bilingual prompt templates, model overrides, and `api_param_bindings`.
 */
export function AssetDetailDialog({
  open,
  target,
  locale,
  messages,
  selectedModel,
  onClose,
}: AssetDetailDialogProps) {
  const asset = target?.asset;
  const title = asset
    ? locale === "en-US"
      ? asset.name.en
      : asset.name.zh
    : messages.detailTitleFallback;
  const subtitle = asset ? `${asset.id} · ${asset.path.join(" / ")}` : undefined;

  return (
    <NativeDialog
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      closeLabel={messages.closeLabel}
    >
      {!target || !asset ? (
        <p className="text-sm text-[var(--zsx-text-secondary)]">{messages.detailNoData}</p>
      ) : (
        <div className="flex flex-col gap-5">
          <div className="flex flex-wrap items-center gap-2">
            <DimensionBadge dimension={asset.dimension} />
            <span className="zsx-mono rounded bg-[var(--zsx-bg-muted)] px-2 py-0.5 text-xs text-[var(--zsx-text-primary)]">
              {asset.id}
            </span>
            {asset.tier && (
              <span className="zsx-mono rounded border border-[var(--zsx-border-subtle)] px-2 py-0.5 text-[11px] uppercase text-[var(--zsx-text-secondary)]">
                {asset.tier}
              </span>
            )}
          </div>

          {target.kind === "element" && (
            <section className="flex flex-col gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                {messages.detailBilingualPrompt}
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-3">
                  <div className="zsx-mono mb-1 text-[10px] font-semibold uppercase text-[var(--zsx-text-muted)]">
                    ZH
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--zsx-text-primary)]">
                    {target.asset.prompt.zh}
                  </p>
                </div>
                <div className="rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-3">
                  <div className="zsx-mono mb-1 text-[10px] font-semibold uppercase text-[var(--zsx-text-muted)]">
                    EN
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
              {messages.detailSupportMatrix}
            </h2>
            <SupportMatrixBadge
              support={asset.support ?? {}}
              selectedModel={selectedModel}
              showAll
            />
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
              {messages.detailOverrides}
            </h2>
            {asset.overrides && Object.keys(asset.overrides).length > 0 ? (
              <div className="grid gap-2 sm:grid-cols-2">
                {Object.entries(asset.overrides).map(([modelId, ov]) => (
                  <div
                    key={modelId}
                    className="rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-panel)] p-2.5 text-xs"
                  >
                    <div className="zsx-mono mb-1 font-semibold text-[var(--zsx-accent)]">
                      {modelId}
                    </div>
                    <p className="text-[var(--zsx-text-primary)]">{ov.prompt}</p>
                    {ov.notes && (
                      <p className="mt-1 text-[11px] text-[var(--zsx-text-muted)]">{ov.notes}</p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-xs text-[var(--zsx-text-muted)]">{messages.detailNoData}</p>
            )}
          </section>

          <section className="flex flex-col gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
              {messages.detailApiBindings}
            </h2>
            {asset.api_param_bindings && Object.keys(asset.api_param_bindings).length > 0 ? (
              <pre className="zsx-mono overflow-x-auto rounded-lg border border-[var(--zsx-border-subtle)] bg-[var(--zsx-bg-canvas)] p-3 text-xs text-[var(--zsx-text-secondary)]">
                {JSON.stringify(asset.api_param_bindings, null, 2)}
              </pre>
            ) : (
              <p className="text-xs text-[var(--zsx-text-muted)]">{messages.detailNoData}</p>
            )}
          </section>

          {asset.conflict_rules && (
            <section className="flex flex-col gap-2">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--zsx-text-secondary)]">
                {messages.detailConflictRules}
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
