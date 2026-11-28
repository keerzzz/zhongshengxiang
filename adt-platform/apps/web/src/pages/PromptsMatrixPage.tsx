import { compileStagePrompt, evaluateStage, type PromptCompileSegments } from "@adt/core";
import { COMMERCIAL_PLATFORM_MAP_2026_11, PLATFORM_BENCHMARK_HIT_RATES } from "@adt/platform-maps";
import type { AdtCardEnvelope, StagePayload } from "@adt/schema";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, type StoryboardShotItem } from "@adt/studio-ui";
import { Check, Copy, Download, Lock, Unlock } from "lucide-react";
import { useMemo, useState } from "react";

type PlatformKey = "general" | "kling" | "seedance" | "vidu" | "wan" | "higgsfield";
type SegmentKey = keyof PromptCompileSegments;

const PLATFORMS: Array<{ key: PlatformKey; label: string; hint: string }> = [
  { key: "general", label: "通用词表 (General)", hint: "标准影视景别与双语描述" },
  { key: "kling", label: "可灵 (Kling)", hint: "分段式运镜与主体结构" },
  { key: "seedance", label: "即梦 (Seedance)", hint: `白模命中 ${Math.round(PLATFORM_BENCHMARK_HIT_RATES.benchmarks.seedance_2_5_whitebox * 100)}%` },
  { key: "vidu", label: "Vidu", hint: "推=zoom in 词典修正" },
  { key: "wan", label: "Wan (通义万相)", hint: "对齐 4k+1 英文轨迹提示" },
  { key: "higgsfield", label: "Higgsfield", hint: "预设运镜术语映射" },
];

const SEGMENT_LABELS: Array<{ key: SegmentKey; label: string }> = [
  { key: "camera", label: "机位与运镜 (camera)" },
  { key: "subject", label: "主体与动作 (subject)" },
  { key: "scene", label: "场景与时段 (scene)" },
  { key: "style", label: "画风与光影 (style)" },
];

export interface PromptsMatrixPageProps {
  shots: StoryboardShotItem[];
  activeShotId: string;
  onSelectShot: (shotId: string) => void;
  assetsById: Record<string, AdtCardEnvelope>;
  capsuleMode: boolean;
  onUpdateStage: (shotId: string, updater: (prev: StagePayload) => StagePayload) => void;
}

export function PromptsMatrixPage({
  shots,
  activeShotId,
  onSelectShot,
  assetsById,
  capsuleMode,
  onUpdateStage,
}: PromptsMatrixPageProps) {
  const activeShot = shots.find((s) => s.id === activeShotId) ?? shots[0];
  const stage = activeShot.stage;
  const [lockedSegments, setLockedSegments] = useState<Partial<PromptCompileSegments>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const derived = useMemo(() => evaluateStage(stage), [stage]);
  const baseCompiled = useMemo(
    () =>
      compileStagePrompt(stage, derived, assetsById, {
        platform: "general",
        vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
        capsuleMode,
        note: activeShot.note,
      }),
    [stage, derived, assetsById, capsuleMode, activeShot.note],
  );

  const matrix = useMemo(
    () =>
      PLATFORMS.map((p) => ({
        ...p,
        compiled: compileStagePrompt(stage, derived, assetsById, {
          platform: p.key,
          vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
          capsuleMode,
          lockedSegments,
          note: activeShot.note,
        }),
      })),
    [stage, derived, assetsById, capsuleMode, lockedSegments, activeShot.note],
  );

  const toggleLock = (segKey: SegmentKey) => {
    const currentlyLocked = Boolean(stage.prompt_locks?.[segKey]);
    const nextLocked = !currentlyLocked;
    if (nextLocked && !lockedSegments[segKey]) {
      setLockedSegments((prev) => ({ ...prev, [segKey]: { ...baseCompiled.segments[segKey] } }));
    }
    onUpdateStage(activeShot.id, (prev) => ({
      ...prev,
      prompt_locks: {
        ...(prev.prompt_locks ?? {}),
        [segKey]: nextLocked,
      },
    }));
  };

  const updateLockedText = (segKey: SegmentKey, lang: "zh" | "en", val: string) => {
    setLockedSegments((prev) => ({
      ...prev,
      [segKey]: {
        zh: lang === "zh" ? val : (prev[segKey]?.zh ?? baseCompiled.segments[segKey].zh),
        en: lang === "en" ? val : (prev[segKey]?.en ?? baseCompiled.segments[segKey].en),
      },
    }));
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1500);
  };

  const handleExportPromptsJson = () => {
    const payload = {
      adt_version: "0.2",
      map_version: COMMERCIAL_PLATFORM_MAP_2026_11.version,
      shot_id: activeShot.id,
      shot_code: activeShot.code,
      prompt_locks: stage.prompt_locks ?? {},
      platforms: Object.fromEntries(matrix.map((m) => [m.key, m.compiled])),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeShot.code}-prompts_compiled.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  return (
    <div className="mx-auto max-w-[1400px] px-4 sm:px-6 py-6 grid gap-5" data-testid="prompts-matrix-page">
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <CardTitle className="text-base">
              多平台提示词分段锁矩阵（`F-28` / `F-v2-03` · {COMMERCIAL_PLATFORM_MAP_2026_11.version}）
            </CardTitle>
            <p className="text-xs text-muted-foreground m-0 mt-1">
              锁定任意段落后可人工微调，未锁定段落继续随 3D 机位与选角实时重算；支持一键导出全平台 `prompts_compiled.json`。
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {shots.map((s) => (
              <Button
                key={s.id}
                size="sm"
                variant={s.id === activeShot.id ? "default" : "outline"}
                aria-pressed={s.id === activeShot.id}
                onClick={() => onSelectShot(s.id)}
              >
                {s.code}
              </Button>
            ))}
            <Button size="sm" variant="secondary" data-testid="btn-export-prompts-json" onClick={handleExportPromptsJson}>
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              导出 prompts_compiled.json
            </Button>
          </div>
        </CardHeader>

        <CardContent className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {SEGMENT_LABELS.map(({ key, label }) => {
            const isLocked = Boolean(stage.prompt_locks?.[key]);
            const segVal = lockedSegments[key] ?? baseCompiled.segments[key];
            return (
              <div
                key={key}
                className={`rounded-xl border p-3 grid gap-2 ${
                  isLocked ? "border-primary/60 bg-primary/5" : "border-border/80 bg-secondary/30"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">{label}</span>
                  <Button
                    size="sm"
                    variant={isLocked ? "default" : "outline"}
                    data-testid={`btn-lock-seg-${key}`}
                    className="h-6 px-2 text-[11px]"
                    onClick={() => toggleLock(key)}
                  >
                    {isLocked ? (
                      <>
                        <Lock className="h-3 w-3" aria-hidden="true" />
                        已锁定
                      </>
                    ) : (
                      <>
                        <Unlock className="h-3 w-3" aria-hidden="true" />
                        锁定
                      </>
                    )}
                  </Button>
                </div>
                {isLocked ? (
                  <div className="grid gap-1.5">
                    <textarea
                      aria-label={`${label} 中文锁定覆盖`}
                      value={segVal.zh}
                      rows={2}
                      onChange={(e) => updateLockedText(key, "zh", e.target.value)}
                      className="w-full rounded-lg border border-input bg-background px-2 py-1 text-xs"
                    />
                    <textarea
                      aria-label={`${label} 英文锁定覆盖`}
                      value={segVal.en}
                      rows={2}
                      onChange={(e) => updateLockedText(key, "en", e.target.value)}
                      className="w-full rounded-lg border border-input bg-background px-2 py-1 text-xs"
                    />
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground m-0 line-clamp-3">{baseCompiled.segments[key].zh || "（空）"}</p>
                )}
              </div>
            );
          })}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {matrix.map((item) => (
          <Card key={item.key} className="bg-card/85 border-border/80 flex flex-col justify-between">
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between gap-2">
                <CardTitle className="text-sm">{item.label}</CardTitle>
                <Badge variant="outline">{item.hint}</Badge>
              </div>
            </CardHeader>
            <CardContent className="grid gap-2.5 text-xs">
              <div className="rounded-lg border border-border/70 bg-secondary/35 p-2.5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-muted-foreground">中文编译结果</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px]"
                    onClick={() => copyText(`${item.key}-zh`, item.compiled.zh)}
                  >
                    {copiedKey === `${item.key}-zh` ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                    复制
                  </Button>
                </div>
                <p className="m-0 leading-relaxed">{item.compiled.zh}</p>
              </div>
              <div className="rounded-lg border border-border/70 bg-secondary/35 p-2.5 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-muted-foreground">English Compiled</span>
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-6 px-1.5 text-[11px]"
                    onClick={() => copyText(`${item.key}-en`, item.compiled.en)}
                  >
                    {copiedKey === `${item.key}-en` ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                    Copy
                  </Button>
                </div>
                <p className="m-0 leading-relaxed text-muted-foreground">{item.compiled.en}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
