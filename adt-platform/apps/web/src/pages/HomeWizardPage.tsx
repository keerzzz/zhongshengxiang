import type { AdtCardEnvelope, StagePayload } from "@adt/schema";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle, ThreeStageViewport, type StageActorVisualMeta } from "@adt/studio-ui";
import { ADT_TIER_BADGES } from "@adt/ui-tokens";
import { ArrowRight, Dices, RotateCcw, ShieldCheck } from "lucide-react";
import { GRID_HEATMAP_SAMPLE } from "../data/platform-seed.js";

export interface HomeWizardPageProps {
  wizardStep: 1 | 2 | 3 | 4;
  onStepChange: (step: 1 | 2 | 3 | 4) => void;
  stage: StagePayload;
  shotSizeLabel: string;
  characters: AdtCardEnvelope[];
  outfits: AdtCardEnvelope[];
  poses: AdtCardEnvelope[];
  scenes: AdtCardEnvelope[];
  stylesList: AdtCardEnvelope[];
  activeCharCard?: AdtCardEnvelope;
  compiledZh: string;
  actorMeta: StageActorVisualMeta;
  onSelectCharacter: (charId: string) => void;
  onUpdateStage: (updater: (prev: StagePayload) => StagePayload) => void;
  onOrbitCamera: (pos: [number, number, number], lookAt: [number, number, number]) => void;
  onRandomize: () => void;
  onEnterStudio: () => void;
  onJumpLibraryByAge: (ageBand: string) => void;
}

export function HomeWizardPage({
  wizardStep,
  onStepChange,
  stage,
  shotSizeLabel,
  characters,
  outfits,
  poses,
  scenes,
  stylesList,
  activeCharCard,
  compiledZh,
  actorMeta,
  onSelectCharacter,
  onUpdateStage,
  onOrbitCamera,
  onRandomize,
  onEnterStudio,
  onJumpLibraryByAge,
}: HomeWizardPageProps) {
  const primaryActor = stage.actors[0];
  const primaryCharId = primaryActor?.character ?? undefined;
  const activeLockPhraseZh =
    ((activeCharCard?.character as { anchors?: { lock_phrase_zh?: string } } | undefined)?.anchors?.lock_phrase_zh) ??
    activeCharCard?.title.zh ??
    "";

  return (
    <div className="mx-auto max-w-[1400px] px-4 sm:px-6 py-6 grid gap-6">
      <Card className="bg-gradient-to-br from-card via-card to-accent/25 border-border/80">
        <CardContent className="p-6 flex flex-wrap items-center justify-between gap-4">
          <div className="max-w-3xl space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="default">可控 3D 分镜引擎 v0.2</Badge>
              <Badge variant="success">
                <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                GB 45438-2025 双标识 & 全年龄安全
              </Badge>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold tracking-tight m-0">
              全年龄段可控 3D 白模控制图、多平台分镜词表与可溯源授权
            </h1>
            <p className="text-sm text-muted-foreground m-0">
              ① 选全年龄人物与合规服饰 → ② 实时 3D 虚拟镜头定景别与运镜 → ③ 拿可灵 / Seedance / Vidu / Wan 词表与真 16-bit 控制图
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button variant="secondary" size="lg" onClick={onRandomize}>
              <Dices className="h-4 w-4" aria-hidden="true" />
              随机捏人组合
            </Button>
            <Button variant="default" size="lg" onClick={onEnterStudio}>
              进入无限分镜画布
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </div>
        </CardContent>
      </Card>

      <section className="grid grid-cols-1 lg:grid-cols-[1.2fr_400px] gap-6 items-start" aria-label="快速捏人开拍向导">
        <Card>
          <CardHeader>
            <div className="flex flex-wrap gap-2">
              {(
                [
                  [1, "1. 选全年龄人物"],
                  [2, "2. 换合规服饰"],
                  [3, "3. 定基础姿势"],
                  [4, "4. 选场景画风"],
                ] as const
              ).map(([stepNum, label]) => (
                <Button
                  key={stepNum}
                  variant={wizardStep === stepNum ? "default" : "outline"}
                  size="sm"
                  aria-pressed={wizardStep === stepNum}
                  onClick={() => onStepChange(stepNum)}
                >
                  {label}
                </Button>
              ))}
            </div>
          </CardHeader>

          <CardContent className="grid gap-4">
            {wizardStep === 1 && (
              <div className="grid gap-2">
                {characters.map((c) => {
                  const tierInfo = ADT_TIER_BADGES[c.tier];
                  return (
                    <Button
                      key={c.id}
                      variant="outline"
                      aria-pressed={primaryCharId === c.id}
                      className="w-full justify-between h-auto py-2.5 px-3.5"
                      onClick={() => onSelectCharacter(c.id)}
                    >
                      <span className="flex items-center gap-2.5 text-left">
                        <strong className="text-sm">{c.title.zh}</strong>
                        <span className="text-xs text-muted-foreground">头身比 {c.subject.head_to_body}:1</span>
                      </span>
                      <Badge variant={c.tier === "free" ? "success" : "default"}>{tierInfo.labelZh}</Badge>
                    </Button>
                  );
                })}
              </div>
            )}

            {wizardStep === 2 && (
              <div className="grid gap-2">
                {outfits.map((o) => (
                  <Button
                    key={o.id}
                    variant="outline"
                    aria-pressed={primaryActor?.outfit === o.id}
                    className="w-full justify-between h-auto py-2.5 px-3.5"
                    onClick={() =>
                      onUpdateStage((p) => ({
                        ...p,
                        actors: p.actors.map((a, idx) => (idx === 0 ? { ...a, outfit: o.id } : a)),
                      }))
                    }
                  >
                    <span>{o.title.zh}</span>
                    <Badge variant={o.tier === "free" ? "success" : "default"}>
                      {ADT_TIER_BADGES[o.tier].labelZh}
                    </Badge>
                  </Button>
                ))}
              </div>
            )}

            {wizardStep === 3 && (
              <div className="grid gap-2">
                {poses.map((ps) => (
                  <Button
                    key={ps.id}
                    variant="outline"
                    aria-pressed={primaryActor?.pose === ps.id}
                    className="w-full justify-between h-auto py-2.5 px-3.5"
                    onClick={() =>
                      onUpdateStage((p) => ({
                        ...p,
                        actors: p.actors.map((a, idx) => (idx === 0 ? { ...a, pose: ps.id } : a)),
                      }))
                    }
                  >
                    <span>{ps.title.zh}</span>
                    <span className="text-xs text-muted-foreground">{ps.tags.join(" · ")}</span>
                  </Button>
                ))}
              </div>
            )}

            {wizardStep === 4 && (
              <div className="grid gap-2">
                {scenes.map((sc) => (
                  <Button
                    key={sc.id}
                    variant="outline"
                    aria-pressed={stage.scene.id === sc.id}
                    className="w-full justify-between h-auto py-2.5 px-3.5"
                    onClick={() => onUpdateStage((p) => ({ ...p, scene: { ...p.scene, id: sc.id } }))}
                  >
                    <span>场景：{sc.title.zh}</span>
                    <Badge variant="outline">{sc.license.spdx}</Badge>
                  </Button>
                ))}
                {stylesList.map((st) => (
                  <Button
                    key={st.id}
                    variant="outline"
                    aria-pressed={stage.style === st.id}
                    className="w-full justify-between h-auto py-2.5 px-3.5"
                    onClick={() => onUpdateStage((p) => ({ ...p, style: st.id }))}
                  >
                    <span>画风：{st.title.zh}</span>
                    <span className="text-xs text-muted-foreground">{st.tags.join(" · ")}</span>
                  </Button>
                ))}
              </div>
            )}

            <div className="rounded-xl border border-border bg-secondary/45 p-3.5 space-y-2">
              <div className="text-xs text-muted-foreground">
                实时连戏锁定词（LOCK-{activeCharCard?.short_code ?? "ROLE"}）：
              </div>
              <div className="text-sm font-semibold">{activeLockPhraseZh}</div>
              <pre className="m-0 rounded-lg bg-background/80 p-3 text-xs text-muted-foreground whitespace-pre-wrap border border-border/70">
                {compiledZh}
              </pre>
            </div>
          </CardContent>
        </Card>

        <Card className="studio-glass-panel">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center justify-between gap-2">
              <span>实时 9:16 3D 白模预览</span>
              <div className="inline-flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-6 px-2 text-[11px]"
                  data-testid="btn-home-reset-camera"
                  onClick={() => {
                    const subj = stage.actors[0];
                    const isMinor = actorMeta.ageBand === "child" || actorMeta.ageBand === "infant";
                    const tx = subj?.transform.pos[0] ?? 0;
                    const tz = subj?.transform.pos[2] ?? -2;
                    onOrbitCamera(
                      [tx, isMinor ? 1.1 : 1.35, tz + 2.0],
                      [tx, isMinor ? 0.92 : 1.0, tz],
                    );
                  }}
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  重置机位
                </Button>
                <Badge variant="default" data-testid="home-shot-size-badge">景别 {shotSizeLabel}</Badge>
              </div>
            </CardTitle>
            <p className="text-[11px] text-muted-foreground m-0">
              单帧构图实时联动：左键拖拽换视角 · 滚轮推拉改景别（双关键帧运镜请进画布）
            </p>
          </CardHeader>
          <CardContent className="grid gap-3 justify-items-center">
            <ThreeStageViewport
              stage={stage}
              channel="clay"
              showSafeArea
              meta={actorMeta}
              onOrbitChange={onOrbitCamera}
              ariaLabel="首页角色实时白模预览画布"
              className="h-[420px]"
            />
            <Button variant="default" className="w-full" onClick={onEnterStudio}>
              带着当前配方进 3D 无限画布
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Button>
          </CardContent>
        </Card>
      </section>

      <Card>
        <CardHeader>
          <CardTitle>44 格人物维度覆盖率热力图（点击任意格子直达对应年龄段资产）</CardTitle>
          <p className="text-xs text-muted-foreground m-0">
            覆盖 6 年龄段 × 2 性别 × 4 体型并按 RSK-MIN-01 剔除 infant/child strong（共 {GRID_HEATMAP_SAMPLE.length} 格）
          </p>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
            {GRID_HEATMAP_SAMPLE.map((cell) => {
              const pct = Math.min(100, Math.round((cell.passed_poses / Math.max(1, cell.target_poses)) * 100));
              return (
                <button
                  key={`${cell.age_band}-${cell.gender}-${cell.body_type}`}
                  type="button"
                  onClick={() => onJumpLibraryByAge(cell.age_band)}
                  className="text-left rounded-lg border border-border bg-secondary/40 hover:bg-accent/60 hover:border-primary/60 p-2.5 transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>
                      {cell.age_band} · {cell.gender}
                    </span>
                    <span className="font-mono text-[10px] text-primary">{pct}%</span>
                  </div>
                  <div className="text-[11px] text-muted-foreground">{cell.body_type}</div>
                  <div className="mt-1.5 h-1.5 w-full rounded-full bg-background overflow-hidden">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <div className="mt-1 text-[10px] text-muted-foreground">
                    过审 {cell.passed_poses}/{cell.target_poses}
                  </div>
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
