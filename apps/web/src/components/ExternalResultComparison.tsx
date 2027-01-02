import type { ExternalReceipt } from "@zsx/spec";
import { Button } from "@zsx/ui";
import { triggerFileDownload } from "../utils/download.js";
import { receiptIdentity, type ReceiptTarget } from "../utils/external-receipts.js";

export function ReceiptTemplateButton({ target, isEn }: { target: ReceiptTarget; isEn: boolean }) {
  return (
    <Button size="xs" variant="outline" data-testid={target.kind + "-receipt-template"}
      onClick={() => triggerFileDownload("external-receipt.json", JSON.stringify({
        ...receiptIdentity(target), receiptId: "", mediaUri: "", cost: { known: false }, externalModifications: {},
      }, null, 2), "application/json")}>
      {isEn ? "Download receipt template" : "下载回执模板"}
    </Button>
  );
}

type ReportedResult = Pick<ExternalReceipt, "cost" | "externalModifications" | "note"> & {
  receiptId?: string | undefined;
  mediaUri?: string | undefined;
};
type TextFields = { prompt?: string | undefined; negative?: string | undefined; params?: Record<string, unknown> | undefined };

export function ExternalResultComparison({ isEn, original, reported, current }: {
  isEn: boolean;
  original?: TextFields | undefined;
  reported: ReportedResult;
  current?: TextFields | undefined;
}) {
  const unknown = isEn ? "Not reported" : "未报告";
  const fields = (value: TextFields) => (
    <dl className="grid min-w-0 gap-1">
      {(["prompt", "negative", "params"] as const).map(key => {
        const text = value[key];
        return <div key={key}>
          <dt className="text-[var(--zsx-text-muted)]">{isEn ? key : { prompt: "正文", negative: "负向", params: "参数" }[key]}</dt>
          <dd className="max-h-32 overflow-auto whitespace-pre-wrap break-all select-text">
            {text === undefined ? unknown : text === "" ? (isEn ? "(empty)" : "（空）") :
              typeof text === "string" ? text : JSON.stringify(text, null, 2)}
          </dd>
        </div>;
      })}
    </dl>
  );
  const changes = reported.externalModifications;
  return (
    <div className="grid min-w-0 gap-1.5 break-all rounded border border-[var(--zsx-border-subtle)] p-2" data-testid="receipt-comparison">
      <p>{reported.receiptId} · {reported.cost?.known ? reported.cost.amount + " " + reported.cost.currency : (isEn ? "Cost unknown" : "费用未知")}</p>
      <p className="max-h-14 overflow-auto select-text">{reported.mediaUri}</p>
      <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr))]">
        <section data-testid="receipt-original" className="min-w-0">
          <strong>{isEn ? "Original request" : "原请求"}</strong>
          {original ? fields(original) : <p>{isEn ? "Unlinked" : "未关联"}</p>}
        </section>
        <section data-testid="receipt-actual" className="min-w-0">
          <strong>{isEn ? "Reported by the external tool" : "外部实际使用"}</strong>
          {fields(changes ?? {})}
          {changes?.note && <p>{changes.note}</p>}
        </section>
        <section data-testid="receipt-current" className="min-w-0">
          <strong>{isEn ? "Current draft" : "当前稿"}</strong>
          {current ? fields(current) : <p>{isEn ? "No comparable current request" : "暂无可对照的当前请求"}</p>}
        </section>
      </div>
      {reported.note && reported.note !== changes?.note && <p>{reported.note}</p>}
    </div>
  );
}
