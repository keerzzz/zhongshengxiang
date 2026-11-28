import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "@adt/studio-ui";
import { type FormEvent, useEffect, useRef, useState } from "react";

export interface DecomposePageProps {
  onSendToStudio: (charId: string) => void;
  onAnnounce: (msg: string) => void;
}

export function DecomposePage({ onSendToStudio, onAnnounce }: DecomposePageProps) {
  const [decomposeUri, setDecomposeUri] = useState("ref://storyboard/tea_house_sample.png");
  const [decomposeConsent, setDecomposeConsent] = useState(false);
  const [decomposeSuspectedMinor, setDecomposeSuspectedMinor] = useState(false);
  const [decomposeStep, setDecomposeStep] = useState(0);
  const [decomposeStatusMsg, setDecomposeStatusMsg] = useState<string | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);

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

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      const firstInvalid = form.querySelector<HTMLInputElement>(":invalid");
      form.querySelectorAll<HTMLInputElement>("input").forEach((el) => syncFieldAria(el, false));
      firstInvalid?.focus();
      return;
    }
    setDecomposeStep(5);
    setDecomposeStatusMsg(
      decomposeSuspectedMinor
        ? "已完成（隐私降级模式 privacy_downgraded=true）：已丢弃全部彩色 RGBA 切层与外貌文本，仅输出匿名 133 点 2D/3D 骨架与 16-bit 深度。"
        : "已完成私有化拆解（visibility=private，30天保留期）：已生成前景/背景 RGBA 层、VRM 摆姿及 adt_core 反推机位参数。",
    );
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

            {decomposeStatusMsg && (
              <p role="status" className="text-xs text-muted-foreground m-0" data-testid="decompose-status">
                {decomposeStatusMsg}
              </p>
            )}
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
