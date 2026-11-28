import { evaluateStage, runPreflight } from "@adt/core";
import type { AdtCardEnvelope, StagePayload } from "@adt/schema";
import { ADT_COMMERCIAL_BADGES, ADT_TIER_BADGES } from "@adt/ui-tokens";
import { AlertTriangle, CheckCircle2, Palette, ShieldCheck, Smile, Sparkles, UserCheck, Users, Wrench } from "lucide-react";
import { useMemo, useState } from "react";
import { Badge, Button, RangeControl } from "../components/ui.js";
import { ActorBlockingControls } from "./ActorBlockingControls.js";

export type LeftDrawerTab = "actors" | "wardrobe" | "scene" | "preflight";

const MINOR_AGE_BANDS = new Set(["infant", "child", "teen"]);
const CONFLICT_TAGS = new Set([
  "slap",
  "shove",
  "fight",
  "bullying",
  "sexy",
  "lingerie",
  "swimwear_revealing",
  "domineering_ceo",
  "scheming",
  "扇耳光",
  "推搡",
  "打斗",
  "霸凌",
  "性感",
  "擦边",
]);

function isMinorSafeCard(card: AdtCardEnvelope, hasMinor: boolean): boolean {
  if (!hasMinor) return true;
  const conflict = Boolean((card.motion as { conflict_flag?: boolean } | undefined)?.conflict_flag);
  const conflictTag = card.tags.some((t) => CONFLICT_TAGS.has(t.toLowerCase()));
  return (
    card.rating.minor_safe &&
    card.rating.content_rating === "general" &&
    card.rating.violence === "none" &&
    !conflict &&
    !conflictTag
  );
}

const DEFAULT_VARIANTS: Array<{ key: string; labelZh: string }> = [
  { key: "day_clear", labelZh: "晴天日光" },
  { key: "dusk_warm", labelZh: "黄昏暖阳" },
  { key: "night_lamp", labelZh: "夜灯氛围" },
];

export interface LeftAssetDrawerProps {
  stage: StagePayload;
  cards: AdtCardEnvelope[];
  assetsById: Record<string, AdtCardEnvelope>;
  characterBodyMap: Record<string, string>;
  activeSlotIndex: number;
  onChangeSlotIndex: (idx: number) => void;
  onChangeStage: (updater: (prev: StagePayload) => StagePayload) => void;
  onSelectCharacter?: (charId: string, slotIdx: number) => void;
  /** True for commercial portal to render Free/Pro tier filter pills. */
  showTierFilter?: boolean;
}

/**
 * Shared 4-tab 3-tier asset & preflight drawer per docs/02 §4.3:
 * 1) 选角·体型 (Co-framing A/B, subject_slot focus, body type, scale, tier filter)
 * 2) 装扮·动作 (Minor-safe outfits, poses, motions with time_offset_s, expressions)
 * 3) 场景·道具 (Scenes, lighting/time variants, props attachment/state, styles)
 * 4) 合规预检 (Live runPreflight errors, warnings, minor shield & license credits)
 */
export function LeftAssetDrawer({
  stage,
  cards,
  assetsById,
  characterBodyMap,
  activeSlotIndex,
  onChangeSlotIndex,
  onChangeStage,
  onSelectCharacter,
  showTierFilter = false,
}: LeftAssetDrawerProps) {
  const [activeTab, setActiveTab] = useState<LeftDrawerTab>("actors");
  const [tierFilter, setTierFilter] = useState<"all" | "free" | "pro">("all");

  const safeSlotIdx = Math.min(activeSlotIndex, Math.max(0, stage.actors.length - 1));
  const editingActor = stage.actors[safeSlotIdx] ?? stage.actors[0];
  const hasMinor = useMemo(
    () =>
      stage.actors.some((a) => {
        const c = a.character ? assetsById[a.character] : undefined;
        return Boolean(c && MINOR_AGE_BANDS.has(c.subject.age_band));
      }),
    [stage.actors, assetsById],
  );
  const slotIsMinor = useMemo(() => {
    const c = editingActor?.character ? assetsById[editingActor.character] : undefined;
    return Boolean(c && MINOR_AGE_BANDS.has(c.subject.age_band));
  }, [editingActor?.character, assetsById]);

  const preflight = useMemo(() => runPreflight(stage, assetsById), [stage, assetsById]);
  const derived = useMemo(() => evaluateStage(stage), [stage]);

  const byTier = (c: AdtCardEnvelope) => {
    if (!showTierFilter || tierFilter === "all") return true;
    return tierFilter === "free" ? c.tier === "free" : c.tier !== "free";
  };

  const characters = useMemo(() => cards.filter((c) => c.type === "character" && byTier(c)), [cards, showTierFilter, tierFilter]);
  const bodies = useMemo(
    () =>
      cards.filter(
        (c) =>
          c.type === "body" &&
          !(slotIsMinor && c.subject.body_type === "strong"),
      ),
    [cards, slotIsMinor],
  );
  const outfits = useMemo(
    () => cards.filter((c) => c.type === "outfit" && isMinorSafeCard(c, hasMinor) && byTier(c)),
    [cards, hasMinor, showTierFilter, tierFilter],
  );
  const poses = useMemo(
    () => cards.filter((c) => c.type === "pose" && isMinorSafeCard(c, hasMinor) && byTier(c)),
    [cards, hasMinor, showTierFilter, tierFilter],
  );
  const motions = useMemo(
    () => cards.filter((c) => c.type === "motion" && isMinorSafeCard(c, hasMinor) && byTier(c)),
    [cards, hasMinor, showTierFilter, tierFilter],
  );
  const expressions = useMemo(
    () => cards.filter((c) => c.type === "expression" && isMinorSafeCard(c, hasMinor)),
    [cards, hasMinor],
  );
  const scenes = useMemo(() => cards.filter((c) => c.type === "scene" && byTier(c)), [cards, showTierFilter, tierFilter]);
  const propsList = useMemo(() => cards.filter((c) => c.type === "prop" && isMinorSafeCard(c, hasMinor)), [cards, hasMinor]);
  const styles = useMemo(() => cards.filter((c) => c.type === "style" && byTier(c)), [cards, showTierFilter, tierFilter]);

  const activeSceneCard = assetsById[stage.scene.id];
  const sceneVariantChoices = useMemo(() => {
    const vars = (activeSceneCard?.scene as { variants?: Array<{ key?: string; prompt_zh?: string }> } | undefined)?.variants;
    if (vars && vars.length > 0) {
      return vars.map((v) => ({ key: v.key ?? "day_clear", labelZh: v.prompt_zh ?? v.key ?? "day_clear" }));
    }
    return DEFAULT_VARIANTS;
  }, [activeSceneCard]);

  const updateEditingActor = (updater: (actor: StagePayload["actors"][number]) => StagePayload["actors"][number]) => {
    onChangeStage((prev) => ({
      ...prev,
      actors: prev.actors.map((a, idx) => (idx === safeSlotIdx ? updater(a) : a)),
    }));
  };

  const handleChooseCharacter = (charId: string) => {
    if (onSelectCharacter) {
      onSelectCharacter(charId, safeSlotIdx);
      return;
    }
    const defaultBody = characterBodyMap[charId] ?? bodies[0]?.id ?? editingActor.body;
    updateEditingActor((a) => ({ ...a, character: charId, body: defaultBody }));
  };

  const toggleProp = (propCard: AdtCardEnvelope) => {
    const existing = (stage.props ?? []).some((p) => p.id === propCard.id);
    const defaultBone =
      (propCard.prop as { default_attach_bone?: string } | undefined)?.default_attach_bone ?? "rightHand";
    const defaultState =
      (propCard.prop as { states?: Array<{ key?: string }> } | undefined)?.states?.[0]?.key ?? "held";
    onChangeStage((prev) => {
      const current = prev.props ?? [];
      if (existing) {
        return { ...prev, props: current.filter((p) => p.id !== propCard.id) };
      }
      return {
        ...prev,
        props: [
          ...current,
          {
            id: propCard.id,
            state: defaultState,
            attach_to: `${editingActor?.slot ?? "A"}.${defaultBone}`,
          },
        ],
      };
    });
  };

  const defaultCharB = cards.find((c) => c.type === "character" && c.id !== stage.actors[0]?.character) ?? cards.find((c) => c.type === "character");

  return (
    <div className="grid gap-2.5 text-xs" data-testid="left-asset-drawer">
      {/* Tier 1: Compact 4-tab bar */}
      <div
        role="tablist"
        aria-label="左侧三级资产分类"
        className="grid grid-cols-4 gap-1 rounded-xl border border-border/80 bg-background/65 p-1"
      >
        {(
          [
            ["actors", "选角"],
            ["wardrobe", "装扮"],
            ["scene", "场景"],
            ["preflight", preflight.ok ? "预检✓" : "预检!"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={activeTab === id}
            data-testid={`tab-left-${id}`}
            onClick={() => setActiveTab(id)}
            className={`rounded-lg py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
              activeTab === id
                ? "bg-primary text-primary-foreground shadow-sm"
                : id === "preflight" && !preflight.ok
                  ? "text-rose-400 hover:bg-rose-500/15"
                  : "text-muted-foreground hover:text-foreground hover:bg-accent"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tier 2 optional Free/Pro filter bar on asset tabs */}
      {showTierFilter && activeTab !== "preflight" && (
        <div className="flex items-center justify-between gap-1 px-0.5">
          <span className="text-[11px] text-muted-foreground">授权过滤</span>
          <div className="inline-flex items-center gap-1">
            {(
              [
                ["all", "全部"],
                ["free", "免费"],
                ["pro", "Pro"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setTierFilter(k)}
                className={`rounded-full px-2 py-0.5 text-[10px] font-medium cursor-pointer border ${
                  tierFilter === k
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border/70 text-muted-foreground hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* TAB 1: Actors, Blocking, Subject Focus, Body & Scale */}
      {activeTab === "actors" && (
        <div className="grid gap-2.5">
          <ActorBlockingControls
            stage={stage}
            activeSlotIndex={safeSlotIdx}
            onChangeSlotIndex={onChangeSlotIndex}
            onChangeStage={onChangeStage}
            defaultActorB={
              defaultCharB
                ? {
                    character: defaultCharB.id,
                    body: characterBodyMap[defaultCharB.id] ?? stage.actors[0]?.body,
                  }
                : undefined
            }
          />

          {/* Subject Focus Toggle (A vs B) */}
          {stage.actors.length > 1 && (
            <div className="rounded-xl border border-border/75 bg-background/50 p-2 grid gap-1.5">
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <UserCheck className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                景别与视线主主体 (`subject_slot`)
              </span>
              <div className="grid grid-cols-2 gap-1">
                {stage.actors.map((a) => (
                  <Button
                    key={a.slot}
                    size="sm"
                    variant={stage.subject_slot === a.slot ? "default" : "outline"}
                    data-testid={`btn-subject-slot-${a.slot.toLowerCase()}`}
                    className="h-7 text-[11px]"
                    onClick={() => onChangeStage((p) => ({ ...p, subject_slot: a.slot }))}
                  >
                    聚焦角色 {a.slot}
                  </Button>
                ))}
              </div>
            </div>
          )}

          {/* Character List */}
          <div className="space-y-1.5" data-testid="character-list">
            <div className="text-[11px] font-medium text-muted-foreground">
              角色选角（槽位 {editingActor?.slot ?? "A"}）
            </div>
            {characters.map((c) => (
              <Button
                key={c.id}
                size="sm"
                variant="outline"
                aria-pressed={editingActor?.character === c.id}
                className="w-full justify-between"
                onClick={() => handleChooseCharacter(c.id)}
              >
                <span className="truncate">{c.title.zh}</span>
                <Badge variant={c.tier === "free" ? "success" : "default"}>
                  {ADT_TIER_BADGES[c.tier].labelZh}
                </Badge>
              </Button>
            ))}
          </div>

          {/* Body Base & Height Scale */}
          <div className="space-y-1.5 pt-1 border-t border-border/60" data-testid="body-list">
            <div className="text-[11px] font-medium text-muted-foreground flex items-center justify-between">
              <span>基准体型 (`body`)</span>
              <span className="font-mono text-[10px]">当前 {(editingActor?.transform.scale ?? 1).toFixed(2)}x</span>
            </div>
            <RangeControl
              label="身高缩放 Scale"
              value={Number((editingActor?.transform.scale ?? 1).toFixed(2))}
              displayValue={`${(editingActor?.transform.scale ?? 1).toFixed(2)}x`}
              min={0.85}
              max={1.15}
              step={0.01}
              onChange={(v) =>
                updateEditingActor((a) => ({
                  ...a,
                  transform: { ...a.transform, scale: v },
                }))
              }
            />
            {bodies.map((b) => (
              <Button
                key={b.id}
                size="sm"
                variant="outline"
                aria-pressed={editingActor?.body === b.id}
                className="w-full justify-between"
                onClick={() => updateEditingActor((a) => ({ ...a, body: b.id }))}
              >
                <span className="truncate">{b.title.zh}</span>
                <Badge variant="outline">{b.subject.body_type}</Badge>
              </Button>
            ))}
          </div>
        </div>
      )}

      {/* TAB 2: Outfits, Poses, Motions (time_offset_s) & Expressions */}
      {activeTab === "wardrobe" && (
        <div className="grid gap-2.5">
          {hasMinor && (
            <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300 flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span>已启用未成年安全过滤（自动隐藏冲突/成人项）</span>
            </div>
          )}

          <div className="space-y-1.5" data-testid="outfit-list">
            <div className="text-[11px] font-medium text-muted-foreground">
              服装（槽位 {editingActor?.slot ?? "A"}）
            </div>
            {outfits.map((o) => (
              <Button
                key={o.id}
                size="sm"
                variant="outline"
                aria-pressed={editingActor?.outfit === o.id}
                className="w-full justify-between"
                onClick={() => updateEditingActor((a) => ({ ...a, outfit: o.id }))}
              >
                <span className="truncate">{o.title.zh}</span>
                <Badge variant={o.tier === "free" ? "success" : "default"}>
                  {ADT_TIER_BADGES[o.tier].labelZh}
                </Badge>
              </Button>
            ))}
          </div>

          <div className="space-y-1.5 pt-1 border-t border-border/60" data-testid="pose-list">
            <div className="text-[11px] font-medium text-muted-foreground">静态姿势（`pose`）</div>
            {poses.map((ps) => (
              <Button
                key={ps.id}
                size="sm"
                variant="outline"
                aria-pressed={editingActor?.pose === ps.id}
                className="w-full justify-start"
                onClick={() => updateEditingActor((a) => ({ ...a, pose: ps.id }))}
              >
                <span className="truncate">{ps.title.zh}</span>
              </Button>
            ))}
          </div>

          {motions.length > 0 && (
            <div className="space-y-1.5 pt-1 border-t border-border/60" data-testid="motion-list">
              <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                <span>动态动作（`motion`）</span>
                {editingActor?.motion && (
                  <button
                    type="button"
                    onClick={() => updateEditingActor((a) => ({ ...a, motion: null }))}
                    className="text-[10px] text-primary hover:underline cursor-pointer"
                  >
                    清空动态
                  </button>
                )}
              </div>
              {motions.map((m) => (
                <Button
                  key={m.id}
                  size="sm"
                  variant="outline"
                  aria-pressed={editingActor?.motion?.id === m.id}
                  className="w-full justify-between"
                  onClick={() =>
                    updateEditingActor((a) => ({
                      ...a,
                      motion: { id: m.id, time_offset_s: a.motion?.time_offset_s ?? 0 },
                    }))
                  }
                >
                  <span className="truncate">{m.title.zh}</span>
                  <Badge variant="outline">motion</Badge>
                </Button>
              ))}
              {editingActor?.motion && (
                <RangeControl
                  label="动作延迟切入"
                  value={editingActor.motion.time_offset_s ?? 0}
                  displayValue={`${(editingActor.motion.time_offset_s ?? 0).toFixed(1)}s`}
                  min={0}
                  max={3}
                  step={0.1}
                  onChange={(v) =>
                    updateEditingActor((a) => ({
                      ...a,
                      motion: a.motion ? { ...a.motion, time_offset_s: v } : null,
                    }))
                  }
                />
              )}
            </div>
          )}

          {expressions.length > 0 && (
            <div className="space-y-1.5 pt-1 border-t border-border/60" data-testid="expression-list">
              <div className="flex items-center justify-between text-[11px] font-medium text-muted-foreground">
                <span className="inline-flex items-center gap-1">
                  <Smile className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                  表情情绪（`expression`）
                </span>
                {editingActor?.expression && (
                  <button
                    type="button"
                    onClick={() => updateEditingActor((a) => ({ ...a, expression: null }))}
                    className="text-[10px] text-primary hover:underline cursor-pointer"
                  >
                    默认自然
                  </button>
                )}
              </div>
              {expressions.map((ex) => (
                <Button
                  key={ex.id}
                  size="sm"
                  variant="outline"
                  aria-pressed={editingActor?.expression === ex.id}
                  className="w-full justify-between"
                  onClick={() => updateEditingActor((a) => ({ ...a, expression: ex.id }))}
                >
                  <span className="truncate">{ex.title.zh}</span>
                  <Badge variant="outline">
                    {(ex.expression as { emotion?: string } | undefined)?.emotion ?? "expr"}
                  </Badge>
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Scene, Lighting Variants, Props & Styles */}
      {activeTab === "scene" && (
        <div className="grid gap-2.5">
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-muted-foreground">场景环境</div>
            {scenes.map((sc) => (
              <Button
                key={sc.id}
                size="sm"
                variant="outline"
                aria-pressed={stage.scene.id === sc.id}
                className="w-full justify-start"
                onClick={() => onChangeStage((p) => ({ ...p, scene: { ...p.scene, id: sc.id } }))}
              >
                <span className="truncate">{sc.title.zh}</span>
              </Button>
            ))}
          </div>

          <div className="space-y-1.5 pt-1 border-t border-border/60" data-testid="scene-variant-group">
            <div className="text-[11px] font-medium text-muted-foreground">光影 / 时段变体（`variant`）</div>
            <div className="flex flex-wrap gap-1">
              {sceneVariantChoices.map((v) => (
                <Button
                  key={v.key}
                  size="sm"
                  variant={stage.scene.variant === v.key ? "default" : "outline"}
                  aria-pressed={stage.scene.variant === v.key}
                  data-testid={`btn-variant-${v.key}`}
                  className="h-7 px-2 text-[11px]"
                  onClick={() =>
                    onChangeStage((p) => ({ ...p, scene: { ...p.scene, variant: v.key } }))
                  }
                >
                  {v.labelZh}
                </Button>
              ))}
            </div>
          </div>

          {propsList.length > 0 && (
            <div className="space-y-1.5 pt-1 border-t border-border/60" data-testid="prop-list">
              <div className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <Wrench className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                手持与场景道具（`props[]`）
              </div>
              {propsList.map((pr) => {
                const mounted = (stage.props ?? []).find((p) => p.id === pr.id);
                const states = (pr.prop as { states?: Array<{ key?: string }> } | undefined)?.states ?? [{ key: "held" }];
                return (
                  <div key={pr.id} className="grid gap-1 rounded-xl border border-border/70 bg-background/45 p-1.5">
                    <Button
                      size="sm"
                      variant={mounted ? "secondary" : "outline"}
                      aria-pressed={Boolean(mounted)}
                      data-testid={`btn-prop-${pr.id}`}
                      className="w-full justify-between"
                      onClick={() => toggleProp(pr)}
                    >
                      <span className="truncate">{pr.title.zh}</span>
                      <Badge variant={mounted ? "default" : "outline"}>
                        {mounted ? "已挂载" : "点击添加"}
                      </Badge>
                    </Button>
                    {mounted && (
                      <div className="flex items-center gap-1 text-[10px]">
                        <select
                          aria-label={`${pr.title.zh} 挂载点`}
                          value={mounted.attach_to ?? "A.rightHand"}
                          onChange={(e) =>
                            onChangeStage((prev) => ({
                              ...prev,
                              props: (prev.props ?? []).map((p) =>
                                p.id === pr.id ? { ...p, attach_to: e.target.value } : p,
                              ),
                            }))
                          }
                          className="flex-1 rounded border border-input bg-background px-1.5 py-0.5 text-[10px]"
                        >
                          <option value="A.rightHand">A 右手</option>
                          <option value="A.leftHand">A 左手</option>
                          {stage.actors.length > 1 && <option value="B.rightHand">B 右手</option>}
                          {stage.actors.length > 1 && <option value="B.leftHand">B 左手</option>}
                        </select>
                        {states.length > 1 && (
                          <select
                            aria-label={`${pr.title.zh} 状态`}
                            value={mounted.state}
                            onChange={(e) =>
                              onChangeStage((prev) => ({
                                ...prev,
                                props: (prev.props ?? []).map((p) =>
                                  p.id === pr.id ? { ...p, state: e.target.value } : p,
                                ),
                              }))
                            }
                            className="rounded border border-input bg-background px-1.5 py-0.5 text-[10px]"
                          >
                            {states.map((st) => (
                              <option key={st.key} value={st.key ?? "held"}>
                                {st.key}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {styles.length > 0 && (
            <div className="space-y-1.5 pt-1 border-t border-border/60">
              <div className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
                <Palette className="h-3.5 w-3.5 text-primary" aria-hidden="true" />
                画风与渲染质地
              </div>
              {styles.map((st) => (
                <Button
                  key={st.id}
                  size="sm"
                  variant="outline"
                  aria-pressed={stage.style === st.id}
                  className="w-full justify-start"
                  onClick={() => onChangeStage((p) => ({ ...p, style: st.id }))}
                >
                  <span className="truncate">{st.title.zh}</span>
                </Button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: Live Compliance & License Preflight */}
      {activeTab === "preflight" && (
        <div className="grid gap-2.5" data-testid="preflight-panel">
          <div
            className={`rounded-xl border p-2.5 flex items-center justify-between gap-2 ${
              preflight.ok
                ? "border-emerald-500/40 bg-emerald-500/10"
                : "border-rose-500/50 bg-rose-500/10"
            }`}
          >
            <div className="inline-flex items-center gap-1.5 font-semibold">
              {preflight.ok ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-rose-400 shrink-0" aria-hidden="true" />
              )}
              <span>{preflight.ok ? "合规与授权预检通过" : `拦截 ${preflight.errors.length} 项违规`}</span>
            </div>
            <Badge variant={preflight.tier_resolved === "free" ? "success" : "warning"}>
              {ADT_TIER_BADGES[preflight.tier_resolved].labelZh}
            </Badge>
          </div>

          <div className="rounded-xl border border-border/75 bg-background/50 p-2.5 grid gap-1.5 text-[11px]">
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">商用许可判定</span>
              <Badge variant="outline">
                {ADT_COMMERCIAL_BADGES[preflight.license_resolved.commercial].labelZh}
              </Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">自动构图与主体</span>
              <span className="font-mono">
                {derived.framing} · 聚焦 {stage.subject_slot}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">未成年人保护</span>
              <span>{hasMinor ? "严格拦截生效中" : "全成人/通用场景"}</span>
            </div>
          </div>

          {preflight.errors.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-rose-400">阻断项 (`errors`)</div>
              {preflight.errors.map((err, i) => (
                <div key={`${err.code}-${i}`} className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-[11px]">
                  <div className="font-mono font-semibold text-rose-300">{err.code}</div>
                  <div className="text-muted-foreground mt-0.5">{err.message}</div>
                </div>
              ))}
            </div>
          )}

          {preflight.warnings.length > 0 && (
            <div className="space-y-1">
              <div className="text-[11px] font-semibold text-amber-400">署名与提示 (`warnings`)</div>
              {preflight.warnings.map((w, i) => (
                <div key={`${w.code}-${i}`} className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-2 text-[11px]">
                  <div className="font-mono font-semibold text-amber-300">{w.code}</div>
                  <div className="text-muted-foreground mt-0.5">{w.message}</div>
                </div>
              ))}
            </div>
          )}

          {preflight.license_resolved.credit_texts.length > 0 && (
            <div className="rounded-xl border border-border/75 bg-background/50 p-2 text-[11px] space-y-1">
              <div className="inline-flex items-center gap-1 font-medium text-muted-foreground">
                <Sparkles className="h-3 w-3 text-primary" aria-hidden="true" />
                需保留的许可署名文本
              </div>
              {preflight.license_resolved.credit_texts.map((txt, i) => (
                <div key={i} className="text-foreground/90 font-mono text-[10px]">
                  · {txt}
                </div>
              ))}
            </div>
          )}

          <div className="inline-flex items-center gap-1 text-[10px] text-muted-foreground px-1">
            <Users className="h-3 w-3" aria-hidden="true" />
            已检视镜头资产总数：{stage.actors.length} 名演员 + {(stage.props ?? []).length} 件道具 + 1 场景
          </div>
        </div>
      )}
    </div>
  );
}
