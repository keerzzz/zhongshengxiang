import { Button, Card, CardContent, CardHeader, CardTitle } from "@adt/studio-ui";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { W8_SEED_PACKS } from "../data/platform-seed.js";
import { callGatewayWithFallback, formatApiError } from "../lib/api.js";

export function PacksAndVerifyPage({ onAnnounce }: { onAnnounce: (msg: string) => void }) {
  const [rsvSku, setRsvSku] = useState<string>(W8_SEED_PACKS[0].sku);
  const [rsvContact, setRsvContact] = useState("");
  const [rsvTier, setRsvTier] = useState<"personal" | "commercial" | "enterprise">("commercial");
  const [rsvNotice, setRsvNotice] = useState<string | null>(null);
  const [certInput, setCertInput] = useState("LC-20261128-000001");
  const [certResult, setCertResult] = useState<string | null>(null);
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
    form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select").forEach((el) => {
      if (!el.hasAttribute("aria-invalid")) el.setAttribute("aria-invalid", "false");
    });
  }, []);

  const handleReservationSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!form.checkValidity()) {
      const firstInvalid = form.querySelector<HTMLInputElement | HTMLSelectElement>(":invalid");
      form.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select").forEach((el) => syncFieldAria(el, false));
      firstInvalid?.focus();
      return;
    }
    try {
      const res = await callGatewayWithFallback(
        (client) =>
          client.createReservation({
            sku: rsvSku,
            contact: rsvContact,
            tier_interest: rsvTier,
          }),
        () => ({
          reservation_id: `rsv_local_${Date.now().toString(36)}`,
          mode: "reservation_only",
          amount_cents: 0,
        }),
      );
      setRsvNotice(
        `已登记 ${rsvSku}（${rsvTier}）W8 免费预约意向（${res.source} · ${res.data.reservation_id}），联系邮箱：${rsvContact}（不涉及收款）`,
      );
    } catch (err) {
      setRsvNotice(formatApiError(err));
    }
  };

  return (
    <div className="mx-auto max-w-[1200px] px-4 sm:px-6 py-6 grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">W8 种子套装授权对比与预约登记（只预约 · 不公开收款）</CardTitle>
        </CardHeader>
        <CardContent>
          <div tabIndex={0} role="region" aria-labelledby="pack-tiers-caption" className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <caption id="pack-tiers-caption" className="text-left text-xs text-muted-foreground pb-2">
                首批标杆主题套装与三档商业授权价格体系
              </caption>
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="py-2 pr-4 font-semibold">套装编号 / 名称</th>
                  <th className="py-2 px-3 font-semibold">个人版</th>
                  <th className="py-2 px-3 font-semibold">商用版（含 Ed25519 证书）</th>
                  <th className="py-2 pl-3 font-semibold">企业多席位</th>
                </tr>
              </thead>
              <tbody>
                {W8_SEED_PACKS.map((p) => (
                  <tr key={p.sku} className="border-b border-border/60">
                    <th className="py-2.5 pr-4 text-left font-medium">
                      {p.title} ({p.sku})
                    </th>
                    <td className="py-2.5 px-3">¥{p.price_cny.personal}</td>
                    <td className="py-2.5 px-3">¥{p.price_cny.commercial}</td>
                    <td className="py-2.5 pl-3">¥{p.price_cny.enterprise}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card>
          <CardHeader>
            <CardTitle>提交 W8 上线预约登记</CardTitle>
          </CardHeader>
          <CardContent>
            <form ref={formRef} onSubmit={handleReservationSubmit} noValidate className="grid gap-3">
              <div className="grid gap-1">
                <label htmlFor="rsv-sku" className="text-xs font-medium">
                  意向套装 SKU
                </label>
                <select
                  id="rsv-sku"
                  value={rsvSku}
                  onChange={(e) => setRsvSku(e.target.value)}
                  className="rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
                >
                  {W8_SEED_PACKS.map((p) => (
                    <option key={p.sku} value={p.sku}>
                      {p.title} ({p.sku})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid gap-1">
                <label htmlFor="rsv-tier" className="text-xs font-medium">
                  意向授权档位
                </label>
                <select
                  id="rsv-tier"
                  value={rsvTier}
                  onChange={(e) => setRsvTier(e.target.value as "personal" | "commercial" | "enterprise")}
                  className="rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
                >
                  <option value="personal">个人版 (¥49)</option>
                  <option value="commercial">商用版 (¥199)</option>
                  <option value="enterprise">企业版 (¥999)</option>
                </select>
              </div>

              <div className="grid gap-1">
                <label htmlFor="rsv-contact" className="text-xs font-medium">
                  联系邮箱
                </label>
                <span id="contact-hint" className="text-xs text-muted-foreground">
                  格式示例：director@studio.cn（失焦或提交后校验）
                </span>
                <input
                  id="rsv-contact"
                  type="email"
                  required
                  autoComplete="email"
                  value={rsvContact}
                  aria-describedby="contact-hint"
                  data-error="contact-error"
                  className="rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground"
                  onChange={(e) => {
                    setRsvContact(e.target.value);
                    if (e.target.hasAttribute("aria-invalid")) syncFieldAria(e.target, false);
                  }}
                  onBlur={(e) => syncFieldAria(e.target, true)}
                />
                <div id="contact-error" className="studio-error-msg">
                  <span role="img" aria-label="Error">
                    ❌
                  </span>{" "}
                  请输入合法联系邮箱（如 name@company.com）。
                </div>
              </div>

              <Button type="submit" variant="default">
                提交免费预约（¥0）
              </Button>
              {rsvNotice && (
                <p className="text-xs text-emerald-500 m-0" data-testid="reservation-success">
                  {rsvNotice}
                </p>
              )}
            </form>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Ed25519 电子授权证书公开验真</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3">
            <div className="grid gap-1">
              <label htmlFor="cert-id-input" className="text-xs font-medium">
                证书编号（Certificate ID）
              </label>
              <input
                id="cert-id-input"
                value={certInput}
                onChange={(e) => setCertInput(e.target.value)}
                className="rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground font-mono"
              />
            </div>
            <Button
              variant="secondary"
              onClick={async () => {
                try {
                  const res = await callGatewayWithFallback(
                    (client) => client.verifyCertificate(certInput.trim()),
                    () => ({
                      valid: /^(CERT|LC)-[A-Z0-9-]+$/i.test(certInput.trim()),
                      revoked: false,
                      certificate_id: certInput.trim(),
                      buyer_display: "本地格式校验（未连接后端网关）",
                    }),
                  );
                  setCertResult(
                    `GET /v1/certificates/${res.data.certificate_id} (${res.source}) -> valid=${String(res.data.valid)}, revoked=${String(res.data.revoked)}, buyer=${res.data.buyer_display}`,
                  );
                } catch (err) {
                  setCertResult(formatApiError(err));
                }
              }}
            >
              查询 Ed25519 签名真伪
            </Button>
            {certResult && <p className="text-xs text-muted-foreground m-0">{certResult}</p>}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
