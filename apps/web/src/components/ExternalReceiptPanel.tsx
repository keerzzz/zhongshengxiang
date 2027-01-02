import { MAX_PROJECT_ARCHIVE_BYTES, type ExternalReceipt, type OfflineDeliveryManifest, type Project } from "@zsx/spec";
import { Button } from "@zsx/ui";
import { useMemo, useRef, useState } from "react";
import { parseExternalReceipt, receiptTargetKey, reviewExternalReceipt, saveExternalReceipt, type ReceiptTarget } from "../utils/external-receipts.js";
import { transferFileHint } from "../utils/workflow-import.js";
import { ExternalResultComparison } from "./ExternalResultComparison.js";

function targetLabel(target: ReceiptTarget) {
  const request = target.kind === "delivery" ? target.item : target.record.request;
  const id = target.kind === "delivery" ? target.manifest.deliveryId : target.workflowImportId + " · " + target.record.id;
  const fingerprint = target.kind === "delivery" ? target.item.requestFingerprint : target.record.fingerprint;
  return [request.shotId, request.clipId, request.targetModel, request.modelVersion, fingerprint?.slice(0, 12), id].filter(Boolean).join(" · ");
}

export function ExternalReceiptPanel({ project, current, isEn, busy, onSave }: {
  project: Project;
  current: OfflineDeliveryManifest;
  isEn: boolean;
  busy: boolean;
  onSave: (next: Project, target?: ReceiptTarget) => Promise<boolean>;
}) {
  const [receipt, setReceipt] = useState<ExternalReceipt>();
  const [choice, setChoice] = useState("");
  const [notice, setNotice] = useState("");
  const readId = useRef(0);
  const review = useMemo(() => receipt && reviewExternalReceipt(project, receipt, choice), [project, receipt, choice]);
  const target = review?.target;
  const request = target?.kind === "delivery" ? target.item : target?.record.request;
  const matches = request && current.items.filter(item => item.shotId === request.shotId && item.clipId === request.clipId);
  const canPark = review && !review.pending && !choice && ["missing", "choose"].includes(review.status);
  const pending = project.pendingExternalReceipts ?? [];

  const preview = (data: unknown, fileText?: string) => {
    ++readId.current;
    const parsed = parseExternalReceipt(data);
    setChoice("");
    setReceipt(parsed);
    const hint = !parsed && fileText ? transferFileHint(fileText, "receipt", isEn) : undefined;
    setNotice(parsed ? "" : hint ?? (isEn
      ? "Choose a UTF-8 receipt JSON with a receipt ID and portable media URI. Remove private paths and credentials."
      : "请选择 UTF-8 回执 JSON，填写回执编号和可移植的结果地址，移除私有路径和凭据。"));
  };
  const open = (file: File) => {
    const id = ++readId.current;
    setReceipt(undefined);
    setChoice("");
    setNotice("");
    if (file.size > MAX_PROJECT_ARCHIVE_BYTES) {
      setNotice(isEn ? "Receipt exceeds 25 MiB. Use a portable link." : "回执超过 25 MiB，请改用可移植链接。");
      return;
    }
    const reader = new FileReader();
    reader.onloadend = () => {
      if (readId.current !== id) return;
      try {
        if (!(reader.result instanceof ArrayBuffer)) return preview(undefined);
        const text = new TextDecoder("utf-8", { fatal: true }).decode(reader.result);
        preview(JSON.parse(text), text);
      } catch {
        preview(undefined);
      }
    };
    reader.readAsArrayBuffer(file);
  };

  const save = async () => {
    if (!receipt || busy) return;
    const next = saveExternalReceipt(project, receipt, target ? receiptTargetKey(target) : undefined);
    if (next === project || !await onSave(next, target)) {
      setNotice(isEn ? "Could not save. Original project retained." : "未能保存，已保留原工程。");
      return;
    }
    setReceipt(undefined);
    setChoice("");
    setNotice(!target ? (isEn ? "Saved for review. No candidate or charge added." : "已存为待核对，未增加候选或费用。") :
      target.kind === "workflow" ? (isEn ? "Candidate recorded. Review the original request in Studio." : "已录入候选，可在分镜的生成记录中查看原请求。") :
        (isEn ? "Receipt selected for the original segment." : "已为原交付片段选用这份回执。"));
  };
  const status = review && {
    foreign: isEn ? "Open the original project to import this receipt." : "该回执属于其他工程，请打开原工程。",
    linked: isEn ? "Receipt ID already recorded. Use a new ID for a separate result." : "该编号已登记，独立结果请使用新编号。",
    conflict: isEn ? "This ID has different pending data. Check the original file." : "同编号的待核对内容不同，请核对原文件。",
    locked: isEn ? "Finalized shot. View only." : "镜头已定版，仅可查看。",
    missing: isEn ? "Original request missing or inconsistent. Verify the project, clip, version and fingerprint." : "未找到吻合的原请求，请核对工程、片段、版本与请求摘要。",
    choose: isEn ? "Incomplete or ambiguous references. Choose the original request or keep for review." : "回执依据不足或有多项吻合。请选择原请求，或留待核对。",
    matched: isEn ? "Compare the reported result before saving." : "请对照外部结果后保存。",
  }[review.status];

  return (
    <details data-testid="external-receipts" className="min-w-0 rounded border border-[var(--zsx-border-subtle)] p-2">
      <summary className="cursor-pointer">{isEn ? "Import receipt JSON" : "导入回执 JSON"} · {isEn ? "Pending" : "待核对"} {pending.length}</summary>
      <div className="mt-2 grid min-w-0 gap-2">
        <label className="grid gap-1">
          {isEn ? "Local preview only. Fill receiptId and mediaUri in the original request template." :
            "文件仅在本地预览。请在原请求的回执模板中填写 receiptId 与 mediaUri。"}
          <input type="file" accept=".json,application/json" disabled={busy} data-testid="external-receipt-file"
            className="min-w-0 max-w-full" onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) open(file);
            }} />
        </label>
        {pending.length > 0 && <label className="grid gap-1">
          {isEn ? "Resume review" : "继续核对"}
          <select data-testid="external-receipt-pending" className="max-w-full" disabled={busy}
            value={review?.pending && review.status !== "conflict" ? receipt?.receiptId : ""}
            onChange={event => {
              const entry = pending.find(item => item.receiptId === event.target.value);
              if (entry) preview(entry);
              else { setReceipt(undefined); setNotice(""); }
            }}>
            <option value="">{isEn ? "Select pending receipt" : "选择待核对回执"}</option>
            {pending.map(entry => <option key={entry.receiptId} value={entry.receiptId}>{entry.receiptId} · {entry.clipId ?? entry.shotId}</option>)}
          </select>
        </label>}
        {notice && <p role="status" data-testid="external-receipt-notice">{notice}</p>}
        {review && receipt && <>
          <p role="status" data-testid="external-receipt-status">{status}</p>
          <details>
            <summary className="cursor-pointer">{isEn ? "Reported identifiers" : "回执提供的依据"}</summary>
            <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all">{JSON.stringify(Object.fromEntries(
              Object.entries(receipt).filter(([key]) => !["mediaUri", "note", "externalModifications", "cost"].includes(key)),
            ), null, 2)}</pre>
          </details>
          {(review.status === "choose" || choice) && <label className="grid gap-1">
            {isEn ? "Original request" : "关联历史交付"}
            <select data-testid="external-receipt-target" value={choice} disabled={busy} className="min-w-0 max-w-full"
              onChange={event => setChoice(event.target.value)}>
              <option value="">{isEn ? "Keep unlinked" : "暂不关联"}</option>
              {review.choices.map(entry => <option key={receiptTargetKey(entry)} value={receiptTargetKey(entry)}>{targetLabel(entry)}</option>)}
            </select>
          </label>}
          {target && <p data-testid="external-receipt-selected" className="break-all">{targetLabel(target)}</p>}
          <ExternalResultComparison isEn={isEn} original={request} reported={receipt} current={matches?.length === 1 ? matches[0] : undefined} />
          <div className="flex flex-wrap gap-2">
            {(canPark || target) && <Button variant="outline" size="xs" disabled={busy} data-testid="external-receipt-save" onClick={() => { void save(); }}>
              {canPark ? (isEn ? "Save for review" : "存为待核对") : target?.kind === "workflow" ?
                (isEn ? "Record workflow candidate" : "录入工作流候选") : (isEn ? "Select for this segment" : "为此片段选用回执")}
            </Button>}
            <Button variant="ghost" size="xs" disabled={busy} onClick={() => { setReceipt(undefined); setChoice(""); setNotice(""); }}>
              {isEn ? "Close preview" : "关闭预览"}
            </Button>
          </div>
        </>}
      </div>
    </details>
  );
}
