import type { TaskStatus } from "@zsx/spec";
import {
  AlertTriangle,
  Archive,
  Ban,
  CheckCircle2,
  Clock,
  Download,
  Hourglass,
  Loader2,
  type LucideIcon,
  Play,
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
    readonly icon: LucideIcon;
  }
> = {
  submit_unknown: { tokenVar: "var(--zsx-warning-text)", labelZh: "提交未知", labelEn: "Submit unknown", icon: AlertTriangle },
  queued: { tokenVar: "var(--zsx-text-secondary)", labelZh: "已排队", labelEn: "Queued", icon: Clock },
  accepted: { tokenVar: "var(--zsx-accent-text)", labelZh: "已接单", labelEn: "Accepted", icon: Play },
  running: { tokenVar: "var(--zsx-accent-text)", labelZh: "运行中", labelEn: "Running", icon: Loader2 },
  cancel_pending: { tokenVar: "var(--zsx-warning-text)", labelZh: "取消待确认", labelEn: "Cancel pending", icon: Hourglass },
  canceled: { tokenVar: "var(--zsx-text-secondary)", labelZh: "已取消", labelEn: "Canceled", icon: Ban },
  result_ready: { tokenVar: "var(--zsx-success)", labelZh: "结果可取", labelEn: "Result ready", icon: CheckCircle2 },
  download_failed: { tokenVar: "var(--zsx-danger)", labelZh: "下载失败", labelEn: "Download failed", icon: Download },
  archived: { tokenVar: "var(--zsx-success)", labelZh: "已归档", labelEn: "Archived", icon: Archive },
  failed: { tokenVar: "var(--zsx-danger)", labelZh: "失败", labelEn: "Failed", icon: XCircle },
  expired: { tokenVar: "var(--zsx-text-secondary)", labelZh: "已过期", labelEn: "Expired", icon: Clock },
};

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
      <meta.icon className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}
