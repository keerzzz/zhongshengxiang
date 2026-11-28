import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "@adt/studio-ui";
import { useState } from "react";

export function DeveloperPage() {
  return (
    <div className="mx-auto max-w-[1100px] px-4 sm:px-6 py-6">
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
                onClick={() => {
                  setComplaintStatus("upheld_takedown");
                  setQcDecisionNote("投诉成立：已触发 adt-asset-lifecycle 下架主库条目并刷新 CDN 缓存");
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
