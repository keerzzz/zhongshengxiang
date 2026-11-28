import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "@adt/studio-ui";
import { useState } from "react";
import {
  callGatewayWithFallback,
  formatApiError,
  getApiConnectionSettings,
  saveApiConnectionSettings,
} from "../lib/api.js";

export function DeveloperPage() {
  const initial = getApiConnectionSettings();
  const [baseUrl, setBaseUrl] = useState(initial.baseUrl);
  const [apiKey, setApiKey] = useState(initial.apiKey);
  const [probeStatus, setProbeStatus] = useState<string | null>(null);

  const handleSaveAndProbe = async () => {
    saveApiConnectionSettings({ baseUrl, apiKey, token: initial.token });
    try {
      const res = await callGatewayWithFallback(
        (client) => client.getUsage(),
        () => ({ key: { prefix: "adt_live_8F2k****", mode: "offline-sim", remaining: 4980 } }),
      );
      setProbeStatus(
        res.source === "gateway"
          ? `已连接网关 GET /v1/usage：${JSON.stringify(res.data.key)}`
          : `已保存网关地址（当前使用本地模拟：${res.fallbackReason}）`,
      );
    } catch (err) {
      setProbeStatus(formatApiError(err));
    }
  };

  return (
    <div className="mx-auto max-w-[1100px] px-4 sm:px-6 py-6 grid gap-5">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">网关连接配置（@adt/api-client）</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="grid gap-1 text-xs">
              <span className="font-medium">Directus v1-gateway Base URL</span>
              <input
                type="url"
                value={baseUrl}
                placeholder="http://127.0.0.1:8055"
                onChange={(e) => setBaseUrl(e.target.value)}
                className="rounded-lg border border-input bg-background px-3 py-1.5 text-sm text-foreground font-mono"
              />
            </label>
            <label className="grid gap-1 text-xs">
              <span className="font-medium">X-API-Key（可选，仅存当前浏览器）</span>
              <input
                type="password"
                value={apiKey}
                placeholder="adt_test_..."
                onChange={(e) => setApiKey(e.target.value)}
                className="rounded-lg border border-input bg-background px-3 py-1.5 text-sm text-foreground font-mono"
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant="secondary" onClick={handleSaveAndProbe}>
              保存并探测 GET /v1/usage
            </Button>
            {probeStatus && <span className="text-xs text-muted-foreground">{probeStatus}</span>}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">开发者 API 中心与 Directus 质检状态总览</CardTitle>
          <p className="text-xs text-muted-foreground m-0">
            遵循 RSK-BIZ-01：仅开放资产检索、配方预检、镜头编译、签名下载与封包端点；API Key 仅展示前缀，严禁存明文。
          </p>
        </CardHeader>
        <CardContent>
          <div tabIndex={0} role="region" aria-labelledby="api-keys-caption" className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <caption id="api-keys-caption" className="text-left text-xs text-muted-foreground pb-2">
                API Key 前缀与限流配额（Valkey 滑动窗口 + Lua 原子扣减）
              </caption>
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="py-2 pr-4 font-semibold">Key 前缀</th>
                  <th className="py-2 px-3 font-semibold">环境</th>
                  <th className="py-2 px-3 font-semibold">限流</th>
                  <th className="py-2 pl-3 font-semibold">本月剩余配额</th>
                </tr>
              </thead>
              <tbody>
                <tr className="border-b border-border/60">
                  <th className="py-2.5 pr-4 text-left font-mono">adt_live_8F2k****</th>
                  <td className="py-2.5 px-3">
                    <Badge variant="default">live (commercial)</Badge>
                  </td>
                  <td className="py-2.5 px-3">600 req/min</td>
                  <td className="py-2.5 pl-3">4,980 次导出</td>
                </tr>
                <tr>
                  <th className="py-2.5 pr-4 text-left font-mono">adt_test_3M9p****</th>
                  <td className="py-2.5 px-3">
                    <Badge variant="secondary">test (sandbox)</Badge>
                  </td>
                  <td className="py-2.5 px-3">60 req/min</td>
                  <td className="py-2.5 pl-3">500 次测试</td>
                </tr>
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export function AdminQcPage() {
  const [complaintStatus, setComplaintStatus] = useState<"open" | "upheld_takedown">("open");
  const [qcDecisionNote, setQcDecisionNote] = useState<string>("待审阅 44 格缺口与投诉列表");

  return (
    <div className="mx-auto max-w-[1100px] px-4 sm:px-6 py-6 grid gap-5">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">内部质检与 48h 侵权下架处置后台</CardTitle>
          <p className="text-xs text-muted-foreground m-0">{qcDecisionNote}</p>
        </CardHeader>
        <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <Card className="bg-secondary/35">
            <CardHeader>
              <CardTitle>快捷质检拒收枚举</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap gap-2">
              {(
                [
                  "minor_mislabeled_adult",
                  "sexual_suggestive",
                  "anatomy_error",
                  "camera_view_mismatch",
                  "finger_count_error",
                  "license_unclear",
                ] as const
              ).map((reason) => (
                <Button
                  key={reason}
                  size="sm"
                  variant="outline"
                  onClick={() => setQcDecisionNote(`已执行拒绝处置（reject_reason=${reason}），待重制回流`)}
                >
                  {reason}
                </Button>
              ))}
            </CardContent>
          </Card>

          <Card className="bg-secondary/35">
            <CardHeader>
              <CardTitle>48h 侵权投诉闭环（F-54）</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3">
              <p className="text-xs text-muted-foreground m-0">
                工单 #CMP-20261128-01 · 当前状态：<strong>{complaintStatus}</strong>
              </p>
              <Button
                variant="destructive"
                onClick={async () => {
                  try {
                    const res = await callGatewayWithFallback(
                      (client) =>
                        client.submitComplaint({
                          reporter_contact: "qc-admin@adt.local",
                          target_asset_id: "adt:private:cmp-20261128-01:1",
                          reason: "upheld_takedown",
                        }),
                      () => ({ complaint_id: "CMP-20261128-01", status: "upheld_takedown", sla_hours: 48 }),
                    );
                    setComplaintStatus("upheld_takedown");
                    setQcDecisionNote(
                      `投诉成立（${res.source} · ${res.data.complaint_id} · SLA=${res.data.sla_hours}h）：已触发 adt-asset-lifecycle 下架主库条目并刷新 CDN 缓存`,
                    );
                  } catch (err) {
                    setQcDecisionNote(formatApiError(err));
                  }
                }}
              >
                执行 upheld_takedown 立即下架
              </Button>
            </CardContent>
          </Card>
        </CardContent>
      </Card>
    </div>
  );
}
