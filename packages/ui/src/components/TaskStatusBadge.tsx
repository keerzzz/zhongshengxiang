import type { TaskStatus } from "@zsx/spec";
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Clock,
  Download,
  Hourglass,
  Loader2,
  Play,
  ShieldAlert,
  XCircle,
} from "lucide-react";
import type { CSSProperties } from "react";
import { cn } from "../utils/cn.js";

export interface TaskStatusBadgeProps {
  readonly status: TaskStatus;
  readonly locale?: "zh-CN" | "en-US" | undefined;
  readonly className?: string | undefined;
}

const STATUS_META: Record<
  TaskStatus,
  {
    readonly tokenVar: string;
    readonly labelZh: string;
    readonly labelEn: string;
    readonly icon: "play" | "clock" | "hourglass" | "loader" | "ban" | "x" | "check" | "download" | "archive" | "alert" | "shield";
  }
> = {
  submit_unknown: { tokenVar: "var(--zsx-warning)", labelZh: "提交未知", labelEn: "Submit unknown", icon: "alert" },
  queued: { tokenVar: "var(--zsx-text-secondary)", labelZh: "已排队", labelEn: "Queued", icon: "clock" },
  accepted: { tokenVar: "var(--zsx-accent)", labelZh: "已接单", labelEn: "Accepted", icon: "play" },
  running: { tokenVar: "var(--zsx-accent)", labelZh: "运行中", labelEn: "Running", icon: "loader" },
  cancel_pending: { tokenVar: "var(--zsx-warning)", labelZh: "取消待确认", labelEn: "Cancel pending", icon: "hourglass" },
  canceled: { tokenVar: "var(--zsx-text-muted)", labelZh: "已取消", labelEn: "Canceled", icon: "ban" },
  result_ready: { tokenVar: "var(--zsx-support-native)", labelZh: "结果可取", labelEn: "Result ready", icon: "check" },
  download_failed: { tokenVar: "var(--zsx-blocked)", labelZh: "下载失败", labelEn: "Download failed", icon: "download" },
  archived: { tokenVar: "var(--zsx-support-native)", labelZh: "已归档", labelEn: "Archived", icon: "shield" },
  failed: { tokenVar: "var(--zsx-blocked)", labelZh: "失败", labelEn: "Failed", icon: "x" },
  expired: { tokenVar: "var(--zsx-text-muted)", labelZh: "已过期", labelEn: "Expired", icon: "clock" },
};

function renderIcon(icon: (typeof STATUS_META)[TaskStatus]["icon"]) {
  const cls = "h-3 w-3 shrink-0";
  switch (icon) {
    case "play": return <Play className={cls} strokeWidth={2} aria-hidden="true" />;
    case "clock": return <Clock className={cls} strokeWidth={2} aria-hidden="true" />;
    case "hourglass": return <Hourglass className={cls} strokeWidth={2} aria-hidden="true" />;
    case "loader": return <Loader2 className={cls} strokeWidth={2} aria-hidden="true" />;
    case "ban": return <Ban className={cls} strokeWidth={2} aria-hidden="true" />;
    case "x": return <XCircle className={cls} strokeWidth={2} aria-hidden="true" />;
    case "check": return <CheckCircle2 className={cls} strokeWidth={2} aria-hidden="true" />;
    case "download": return <Download className={cls} strokeWidth={2} aria-hidden="true" />;
    case "archive": return <CheckCircle2 className={cls} strokeWidth={2} aria-hidden="true" />;
    case "alert": return <AlertTriangle className={cls} strokeWidth={2} aria-hidden="true" />;
    case "shield": return <ShieldAlert className={cls} strokeWidth={2} aria-hidden="true" />;
  }
}

/** Shared task lifecycle badge (icon + localized label, semantic tokens only). */
export function TaskStatusBadge({ status, locale = "zh-CN", className }: TaskStatusBadgeProps) {
  const meta = STATUS_META[status];
  const label = locale === "en-US" ? meta.labelEn : meta.labelZh;
  const style: CSSProperties = {
    color: meta.tokenVar,
    backgroundColor: `color-mix(in srgb, ${meta.tokenVar} 12%, transparent)`,
    borderColor: `color-mix(in srgb, ${meta.tokenVar} 38%, transparent)`,
  };
  return (
    <span
      role="status"
      data-status={status}
      aria-label={locale === "en-US" ? `Task status: ${label}` : `任务状态：${label}`}
      style={style}
      className={cn("inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] font-medium leading-none", className)}
    >
      {renderIcon(meta.icon)}
      <span>{label}</span>
    </span>
  );
}

