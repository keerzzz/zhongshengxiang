import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "@adt/studio-ui";
import { type DragEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { callGatewayWithFallback, formatApiError } from "../lib/api.js";

export interface DecomposePageProps {
  onSendToStudio: (charId: string) => void;
  onAnnounce: (msg: string) => void;
}

interface DecomposeResultState {
  jobId: string;
  visibility: string;
  privacyDowngraded: boolean;
  retainedModalities: string[];
  source: "gateway" | "offline-sim";
}

function drawLayeredPreviewCanvas(
  canvas: HTMLCanvasElement,
  privacyDowngraded: boolean,
  sourceImage: HTMLImageElement | null,
): void {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  // Dark stage backdrop
  ctx.fillStyle = "#111827";
  ctx.fillRect(0, 0, w, h);

  const paneW = Math.floor((w - 24) / 3);
  const paneH = h - 36;
  const titles = privacyDowngraded
    ? ["RGBA 切层 (已丢弃)", "133点 2D/3D 骨架", "16-bit 深度反推"]
    : ["前景/背景 RGBA 层", "133点 2D/3D 骨架", "16-bit 深度与焦段"];

  for (let i = 0; i < 3; i++) {
    const x = 6 + i * (paneW + 6);
    const y = 26;
    ctx.fillStyle = "#1f2937";
    ctx.fillRect(x, y, paneW, paneH);
    ctx.strokeStyle = "#334155";
    ctx.strokeRect(x, y, paneW, paneH);

    ctx.fillStyle = "#cbd5e1";
    ctx.font = "600 11px sans-serif";
    ctx.fillText(titles[i], x + 4, 17);

    if (i === 0) {
      if (privacyDowngraded) {
        ctx.fillStyle = "#ef4444";
        ctx.font = "600 11px sans-serif";
        ctx.fillText("RSK-BIO-01 零像素保留", x + 12, y + paneH / 2 - 4);
        ctx.fillStyle = "#94a3b8";
        ctx.font = "10px sans-serif";
        ctx.fillText("疑似未成年：仅保留几何", x + 10, y + paneH / 2 + 14);
      } else if (sourceImage) {
        ctx.drawImage(sourceImage, x + 4, y + 4, paneW - 8, paneH - 8);
        ctx.strokeStyle = "#22d3ee";
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 14, y + 14, paneW - 28, paneH - 28);
        ctx.lineWidth = 1;
      } else {
        ctx.fillStyle = "#0ea5e9";
        ctx.fillRect(x + 16, y + 20, paneW - 32, paneH - 40);
        ctx.fillStyle = "#e0f2fe";
        ctx.font = "11px sans-serif";
        ctx.fillText("FG / BG RGBA", x + 28, y + paneH / 2);
      }
    } else if (i === 1) {
      const cx = x + paneW / 2;
      const top = y + 24;
      ctx.strokeStyle = "#34d399";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, top + 12, 10, 0, Math.PI * 2);
      ctx.moveTo(cx, top + 22);
      ctx.lineTo(cx, top + 68);
      ctx.moveTo(cx - 24, top + 36);
      ctx.lineTo(cx + 24, top + 36);
      ctx.moveTo(cx, top + 68);
      ctx.lineTo(cx - 16, top + 106);
      ctx.moveTo(cx, top + 68);
      ctx.lineTo(cx + 16, top + 106);
      ctx.stroke();
      ctx.lineWidth = 1;
    } else {
      const grad = ctx.createLinearGradient(x, y, x, y + paneH);
      grad.addColorStop(0, "#f8fafc");
      grad.addColorStop(1, "#0f172a");
      ctx.fillStyle = grad;
      ctx.fillRect(x + 12, y + 12, paneW - 24, paneH - 24);
      ctx.fillStyle = "#0f172a";
      ctx.font = "10px monospace";
      ctx.fillText("f≈38mm · MWS", x + 16, y + 28);
    }
  }
}

export function DecomposePage({ onSendToStudio, onAnnounce }: DecomposePageProps) {
  const [decomposeUri, setDecomposeUri] = useState("ref://storyboard/tea_house_sample.png");
  const [localPreviewUrl, setLocalPreviewUrl] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [decomposeConsent, setDecomposeConsent] = useState(false);
  const [decomposeSuspectedMinor, setDecomposeSuspectedMinor] = useState(false);
  const [decomposeStep, setDecomposeStep] = useState(0);
  const [decomposeStatusMsg, setDecomposeStatusMsg] = useState<string | null>(null);
  const [decomposeErrorMsg, setDecomposeErrorMsg] = useState<string | null>(null);
  const [resultState, setResultState] = useState<DecomposeResultState | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    return () => {
      if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    };
  }, [localPreviewUrl]);

  useEffect(() => {
    if (decomposeStep !== 5 || !resultState || !canvasRef.current) return;
    const canvas = canvasRef.current;
    if (!localPreviewUrl || resultState.privacyDowngraded) {
      drawLayeredPreviewCanvas(canvas, resultState.privacyDowngraded, null);
      return;
    }
    const img = new Image();
    img.onload = () => drawLayeredPreviewCanvas(canvas, false, img);
    img.onerror = () => drawLayeredPreviewCanvas(canvas, false, null);
    img.src = localPreviewUrl;
  }, [decomposeStep, resultState, localPreviewUrl]);

  const handleSelectedFile = (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setDecomposeErrorMsg("仅支持 PNG / JPEG / WebP 图片文件。");
      return;
    }
    setDecomposeErrorMsg(null);
    if (localPreviewUrl) URL.revokeObjectURL(localPreviewUrl);
    setLocalPreviewUrl(URL.createObjectURL(file));
    setDecomposeUri(`local://file/${file.name}`);
    onAnnounce(`已载入本地参考图 ${file.name}`);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    handleSelectedFile(e.dataTransfer.files?.[0]);
  };

  const syncFieldAria = (el: HTMLInputElement | HTMLSelectElement, announce = false) => {
    const valid = el.validity.valid;
    const errId = el.dataset.error;
    el.setAttribute("aria-invalid", valid ? "false" : "true");
    el.classList.toggle("user-invalid-fallback", !valid);
    if (errId) {
      const existing = (el.getAttribute("aria-describedby") ?? "").split(/\s+/).filter((x) => x && x !== errId);
      if (!valid) existing.push(errId);
      if (existing.length) el.setAttribute("aria-describedby", existing.join(" "));
      else el.removeAttribute("aria-describedby");

      if (!valid && announce) {
        const msg = document.getElementById(errId)?.textContent?.trim() ?? "";
        if (msg) onAnnounce(msg);
      } else if (valid) {
        onAnnounce("");
      }
    }
  };

  useEffect(() => {
    const form = formRef.current;
    if (!form) return;
    form.querySelectorAll<HTMLInputElement>("input").forEach((el) => {
      if (!el.hasAttribute("aria-invalid")) el.setAttribute("aria-invalid", "false");
    });
  }, []);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      const firstInvalid = form.querySelector<HTMLInputElement>(":invalid");
      form.querySelectorAll<HTMLInputElement>("input").forEach((el) => syncFieldAria(el, false));
      firstInvalid?.focus();
      return;
    }

    setDecomposeErrorMsg(null);
    setDecomposeStep(2);

    try {
      const res = await callGatewayWithFallback(
        (client) =>
          client.submitDecompose({
            consent_declared: decomposeConsent,
            suspected_minor: decomposeSuspectedMinor,
            content_safe: true,
          }),
        () => ({
          job_id: `dec_local_${Date.now().toString(36)}`,
          status: "queued",
          visibility: "private",
          privacy_downgraded: decomposeSuspectedMinor,
          retained_modalities: decomposeSuspectedMinor
            ? ["skeleton_2d_133", "skeleton_3d_vrm", "depth_16bit"]
            : ["rgba_layers", "skeleton_2d_133", "skeleton_3d_vrm", "depth_16bit", "camera_derived"],
        }),
      );

      setDecomposeStep(5);
      setResultState({
        jobId: res.data.job_id,
        visibility: res.data.visibility,
        privacyDowngraded: res.data.privacy_downgraded,
        retainedModalities: res.data.retained_modalities,
        source: res.source,
      });
      setDecomposeStatusMsg(
        res.data.privacy_downgraded
          ? `已完成（${res.source} · job=${res.data.job_id} · privacy_downgraded=true）：已丢弃全部彩色 RGBA 切层与外貌文本，仅输出匿名 133 点 2D/3D 骨架与 16-bit 深度。`
          : `已完成私有化拆解（${res.source} · job=${res.data.job_id} · visibility=${res.data.visibility}，30天保留期）：已生成前景/背景 RGBA 层、VRM 摆姿及 adt_core 反推机位参数。`,
      );
    } catch (err) {
      setDecomposeStep(0);
      setDecomposeErrorMsg(formatApiError(err));
    }
  };

  return (
    <div className="mx-auto max-w-[960px] px-4 sm:px-6 py-6">
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">参考图拆解成组件（页面 ④ · Pro 专属）</CardTitle>
            <Badge variant="default">RSK-BIO-01 零人脸向量门禁</Badge>
          </div>
          <p className="text-xs text-muted-foreground m-0">
            遵循 RSK-BIO-01：严禁提取或保存任何人脸身份特征向量；命中疑似未成年人照片时强制开启隐私降级，仅输出匿名骨架与深度几何。
          </p>
        </CardHeader>

        <CardContent>
          <form ref={formRef} noValidate onSubmit={handleSubmit} className="grid gap-4">
            <div
              data-testid="decompose-dropzone"
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
              className={`rounded-lg border-2 border-dashed p-4 text-xs transition-colors ${
                isDragging ? "border-primary bg-primary/10" : "border-border bg-secondary/20"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1">
                  <p className="font-medium text-foreground m-0">拖拽本地参考图到此处，或选择 PNG / JPEG / WebP</p>
                  <p className="text-muted-foreground m-0">
                    仅在浏览器本地生成预览与脱敏请求，绝不提取/上传人脸身份向量。
                  </p>
                </div>
                <label className="inline-flex items-center gap-2 cursor-pointer rounded-md border border-input bg-background px-3 py-1.5 text-xs font-medium hover:bg-accent">
                  <span>选择本地图片</span>
                  <input
                    data-testid="decompose-file-input"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    className="sr-only"
                    onChange={(e) => handleSelectedFile(e.target.files?.[0])}
                  />
                </label>
              </div>
              {localPreviewUrl && (
                <div className="mt-3 flex items-center gap-3">
                  <img
                    src={localPreviewUrl}
                    alt="本地参考图预览"
                    className="h-20 w-auto rounded border border-border object-cover"
                  />
                  <span className="font-mono text-xs text-muted-foreground">{decomposeUri}</span>
                </div>
              )}
            </div>

            <div className="grid gap-1.5">
              <label htmlFor="decompose-uri" className="text-sm font-medium">
                参考图来源标识 / 本地文件 URI
              </label>
              <input
                id="decompose-uri"
                type="text"
                required
                value={decomposeUri}
                data-error="decompose-uri-error"
                className="rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
                onChange={(e) => {
                  setDecomposeUri(e.target.value);
                  if (e.target.hasAttribute("aria-invalid")) syncFieldAria(e.target, false);
                }}
                onBlur={(e) => syncFieldAria(e.target, true)}
              />
              <div id="decompose-uri-error" className="studio-error-msg">
                <span role="img" aria-label="Error">
                  ❌
                </span>{" "}
                请填写有效的参考图标识或 URI。
              </div>
            </div>

            <label className="flex items-start gap-2.5 text-sm cursor-pointer" htmlFor="decompose-minor-toggle">
              <input
                id="decompose-minor-toggle"
                type="checkbox"
                checked={decomposeSuspectedMinor}
                onChange={(e) => setDecomposeSuspectedMinor(e.target.checked)}
                className="mt-1"
              />
              <span>模拟命中疑似未成年真人（触发仅输出骨架与深度、零像素切层降级模式）</span>
            </label>

            <div className="grid gap-1.5">
              <label className="flex items-start gap-2.5 text-sm cursor-pointer" htmlFor="decompose-consent">
                <input
                  id="decompose-consent"
                  type="checkbox"
                  required
                  checked={decomposeConsent}
                  data-error="decompose-consent-error"
                  onChange={(e) => {
                    setDecomposeConsent(e.target.checked);
                    syncFieldAria(e.target, true);
                  }}
                  className="mt-1"
                />
                <span>我确认拥有该图片合法使用权，且理解真人图片仅提取姿态/深度/构图，不提取人脸身份特征</span>
              </label>
              <div id="decompose-consent-error" className="studio-error-msg">
                <span role="img" aria-label="Error">
                  ❌
                </span>{" "}
                提交拆解前必须勾选权利与隐私合规声明。
              </div>
            </div>

            <div className="grid gap-1.5">
              <label id="decompose-progress-label" htmlFor="decompose-progress" className="text-xs text-muted-foreground">
                五步拆解流水线进度（{decomposeStep} / 5：安全审核 → RGBA 分层 → 2D/3D 骨骼 → 深度焦段反推 → 私有封装）
              </label>
              <progress
                id="decompose-progress"
                className="w-full h-2.5 rounded-full overflow-hidden"
                max={5}
                value={decomposeStep}
                aria-labelledby="decompose-progress-label"
              />
            </div>

            <div className="flex flex-wrap gap-2.5">
              <Button type="submit" variant="default" data-testid="btn-run-decompose">
                提交参考图拆解（POST /v1/decompose）
              </Button>
              {decomposeStep === 5 && (
                <Button
                  variant="secondary"
                  onClick={() =>
                    onSendToStudio(decomposeSuspectedMinor ? "adt:character:xiaoman:1" : "adt:character:palace-lady-01:1")
                  }
                >
                  一键放入无限画布
                </Button>
              )}
            </div>

            {decomposeErrorMsg && (
              <p role="alert" className="text-xs text-destructive m-0">
                {decomposeErrorMsg}
              </p>
            )}

            {decomposeStatusMsg && (
              <p role="status" className="text-xs text-muted-foreground m-0" data-testid="decompose-status">
                {decomposeStatusMsg}
              </p>
            )}

            {decomposeStep === 5 && resultState && (
              <div className="rounded-lg border border-border bg-secondary/30 p-3 grid gap-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-xs font-medium">保留模态：</span>
                  {resultState.retainedModalities.map((mod) => (
                    <Badge key={mod} variant="secondary">
                      {mod}
                    </Badge>
                  ))}
                </div>
                <canvas
                  ref={canvasRef}
                  width={540}
                  height={180}
                  data-testid="decompose-layer-preview"
                  aria-label="参考图拆解分层结果预览"
                  className="w-full max-w-[540px] rounded border border-border"
                />
              </div>
            )}
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
