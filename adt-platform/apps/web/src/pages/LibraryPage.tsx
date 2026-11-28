import type { AdtCardEnvelope } from "@adt/schema";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "@adt/studio-ui";
import { ADT_TIER_BADGES } from "@adt/ui-tokens";
import { Eye, Search, ShieldCheck, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

const SYNONYM_MAP: Record<string, string[]> = {
  老人: ["elder", "老年", "75岁", "拐杖"],
  爷爷: ["elder", "老年", "男性"],
  小孩: ["child", "幼童", "4岁", "儿童"],
  女童: ["child", "female", "4岁"],
  古风: ["hanfu", "宋制", "四合院", "国风"],
  客厅: ["modern", "室内", "暖光"],
};

export interface LibraryPageProps {
  ageFilter: string;
  onChangeAgeFilter: (age: string) => void;
  filteredCards: AdtCardEnvelope[];
  assetsById: Record<string, AdtCardEnvelope>;
  recipeSlots: string[];
  onAddRecipeSlot: (id: string) => void;
  onClearRecipeSlots?: () => void;
  onOpenInStudio: (card: AdtCardEnvelope) => void;
  onPromoteRecipeToStudio: () => void;
}

export function LibraryPage({
  ageFilter,
  onChangeAgeFilter,
  filteredCards,
  assetsById,
  recipeSlots,
  onAddRecipeSlot,
  onClearRecipeSlots,
  onOpenInStudio,
  onPromoteRecipeToStudio,
}: LibraryPageProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [tierFilter, setTierFilter] = useState<"all" | "free" | "pro">("all");
  const [renderLimit, setRenderLimit] = useState(60);
  const [detailCard, setDetailCard] = useState<AdtCardEnvelope | null>(null);
  const [detailTab, setDetailTab] = useState<"overview" | "license" | "provenance">("overview");
  const detailDialogRef = useRef<HTMLDialogElement | null>(null);
  const collageCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const visibleCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const expandedTerms = q ? [q, ...(SYNONYM_MAP[q] ?? [])] : [];
    return filteredCards.filter((c) => {
      if (typeFilter !== "all" && c.type !== typeFilter) return false;
      if (tierFilter === "free" && c.tier !== "free") return false;
      if (tierFilter === "pro" && c.tier === "free") return false;
      if (expandedTerms.length > 0) {
        const hay = `${c.id} ${c.short_code} ${c.type} ${c.subject.age_band} ${c.subject.gender} ${c.title.zh} ${c.title.en} ${c.tags.join(" ")}`.toLowerCase();
        if (!expandedTerms.some((term) => hay.includes(term))) return false;
      }
      return true;
    });
  }, [filteredCards, typeFilter, tierFilter, searchQuery]);

  // F-23: Pure-frontend Canvas side-by-side collage preview for RecipeDock
  useEffect(() => {
    const canvas = collageCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = "#0f172a";
    ctx.fillRect(0, 0, w, h);

    const slots = recipeSlots.slice(0, 5);
    const pad = 10;
    const cellW = slots.length > 0 ? Math.floor((w - pad * (slots.length + 1)) / slots.length) : w - pad * 2;
    const cellH = h - pad * 2;

    if (slots.length === 0) {
      ctx.fillStyle = "#94a3b8";
      ctx.font = "12px sans-serif";
      ctx.fillText("配方槽位为空，点击上方素材卡片加入拼版", pad, h / 2);
      return;
    }

    slots.forEach((slotId, idx) => {
      const card = assetsById[slotId];
      const x = pad + idx * (cellW + pad);
      const y = pad;
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(x, y, cellW, cellH);
      ctx.strokeStyle = "#334155";
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, cellW - 1, cellH - 1);

      ctx.fillStyle = "#60a5fa";
      ctx.font = "bold 10px monospace";
      ctx.fillText(card ? `${card.type.toUpperCase()} · LOCK-${card.short_code}` : slotId.slice(0, 14), x + 8, y + 18);

      ctx.fillStyle = "#f8fafc";
      ctx.font = "12px sans-serif";
      const title = card?.title.zh ?? slotId;
      ctx.fillText(title.length > 10 ? `${title.slice(0, 10)}…` : title, x + 8, y + 40);

      ctx.fillStyle = "#94a3b8";
      ctx.font = "10px monospace";
      ctx.fillText(card ? `${card.license.spdx} · ${card.tier}` : "unknown", x + 8, y + cellH - 10);
    });

    // GB 45438 explicit corner badge
    ctx.fillStyle = "rgba(0,0,0,0.78)";
    ctx.fillRect(w - 86, h - 22, 80, 16);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 9px sans-serif";
    ctx.fillText("AI生成 · GB45438", w - 82, h - 11);
  }, [recipeSlots, assetsById]);

  const openCardDetail = (card: AdtCardEnvelope) => {
    setDetailCard(card);
    setDetailTab("overview");
    detailDialogRef.current?.showModal();
  };

  return (
    <div className="mx-auto max-w-[1400px] px-4 sm:px-6 py-6 grid gap-5">
      <Card>
        <CardHeader className="grid gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <CardTitle className="text-base">
                素材库大盘（多维筛选 · 透明披露生成模型 · 共 {visibleCards.length}/{filteredCards.length} 项）
              </CardTitle>
              <p className="text-xs text-muted-foreground m-0 mt-1">
                支持中文同义词检索（如“老人”“小孩”“古风”）；`RecipeDock` 与无限分镜画布同构 Stage 数据模型。
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
                <input
                  type="search"
                  aria-label="搜索素材关键词或短码"
                  placeholder="搜关键词 / LOCK短码..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="h-8 w-52 rounded-lg border border-input bg-background pl-8 pr-2.5 text-xs text-foreground"
                />
              </div>
              {(["all", "free", "pro"] as const).map((tier) => (
                <Button
                  key={tier}
                  size="sm"
                  variant={tierFilter === tier ? "default" : "outline"}
                  aria-pressed={tierFilter === tier}
                  onClick={() => setTierFilter(tier)}
                >
                  {tier === "all" ? "全部授权" : tier === "free" ? "开源免费" : "Pro/套装"}
                </Button>
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/60">
            <div className="flex flex-wrap gap-1">
              {(["all", "character", "body", "outfit", "pose", "motion", "expression", "scene", "prop", "style"] as const).map(
                (t) => (
                  <Button
                    key={t}
                    size="sm"
                    variant={typeFilter === t ? "secondary" : "ghost"}
                    className="h-7 px-2 text-[11px]"
                    aria-pressed={typeFilter === t}
                    onClick={() => setTypeFilter(t)}
                  >
                    {t === "all" ? "全部类型" : t}
                  </Button>
                ),
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              {["all", "child", "young", "elder"].map((age) => (
                <Button
                  key={age}
                  size="sm"
                  variant={ageFilter === age ? "default" : "outline"}
                  className="h-7 px-2 text-[11px]"
                  aria-pressed={ageFilter === age}
                  onClick={() => onChangeAgeFilter(age)}
                >
                  {age === "all" ? "全年龄" : age}
                </Button>
              ))}
            </div>
          </div>
        </CardHeader>

        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {visibleCards.slice(0, renderLimit).map((c) => {
              const tierInfo = ADT_TIER_BADGES[c.tier];
              return (
                <Card key={c.id} className="bg-secondary/35 border-border/80 flex flex-col justify-between">
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <strong className="text-sm block truncate">{c.title.zh}</strong>
                        <span className="text-[11px] font-mono text-muted-foreground">
                          {c.type} · LOCK-{c.short_code}
                        </span>
                      </div>
                      <Badge variant={c.tier === "free" ? "success" : "default"}>{tierInfo.labelZh}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground m-0">
                      模型：{c.provenance.generator?.model ?? "Self"} ({c.provenance.generator?.license ?? "CC0"}) · 许可：
                      {c.license.spdx}
                    </p>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      <Button size="sm" variant="ghost" onClick={() => openCardDetail(c)}>
                        <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                        详情/许可
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => onAddRecipeSlot(c.id)}>
                        加入配方
                      </Button>
                      <Button size="sm" variant="default" onClick={() => onOpenInStudio(c)}>
                        进画布
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
          {visibleCards.length > renderLimit && (
            <div className="mt-4 flex justify-center">
              <Button size="sm" variant="outline" onClick={() => setRenderLimit((n) => n + 60)}>
                加载更多（当前显示 {Math.min(renderLimit, visibleCards.length)} / {visibleCards.length}）
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="studio-glass-panel sticky bottom-4 z-10">
        <CardContent className="p-4 grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h3 className="text-sm font-semibold m-0">
                底部常驻配方 Dock（并排拼版预览 `F-23` · 已选 {recipeSlots.length} 项）
              </h3>
              <p className="text-xs text-muted-foreground font-mono m-0">{recipeSlots.join(" · ")}</p>
            </div>
            <div className="flex items-center gap-2">
              {onClearRecipeSlots && recipeSlots.length > 0 && (
                <Button size="sm" variant="ghost" onClick={onClearRecipeSlots}>
                  清空
                </Button>
              )}
              <Button variant="default" onClick={onPromoteRecipeToStudio}>
                一键升维进无限画布
              </Button>
            </div>
          </div>
          <canvas
            ref={collageCanvasRef}
            width={640}
            height={96}
            aria-label="配方拼版参考图预览"
            className="w-full max-w-[760px] h-24 rounded-xl border border-border/70 object-cover"
          />
        </CardContent>
      </Card>

      <dialog
        ref={detailDialogRef}
        {...({ closedby: "any" } as Record<string, string>)}
        aria-labelledby="asset-detail-title"
      >
        {detailCard && (
          <div className="p-6 space-y-4 max-w-lg">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="asset-detail-title" className="text-base font-bold m-0">
                  {detailCard.title.zh}
                </h2>
                <p className="text-xs font-mono text-muted-foreground m-0 mt-0.5">
                  {detailCard.id} · LOCK-{detailCard.short_code}
                </p>
              </div>
              <Button
                size="icon"
                variant="ghost"
                aria-label="关闭详情弹窗"
                onClick={() => detailDialogRef.current?.close()}
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Button>
            </div>

            <div className="flex gap-1.5">
              {(
                [
                  ["overview", "属性与锚点"],
                  ["license", "透明许可卡"],
                  ["provenance", "模型与国标溯源"],
                ] as const
              ).map(([k, label]) => (
                <Button
                  key={k}
                  size="sm"
                  variant={detailTab === k ? "default" : "outline"}
                  onClick={() => setDetailTab(k)}
                >
                  {label}
                </Button>
              ))}
            </div>

            {detailTab === "overview" && (
              <div className="rounded-xl border border-border bg-secondary/35 p-3.5 text-xs space-y-1.5">
                <div>类型：{detailCard.type} · 档位：{ADT_TIER_BADGES[detailCard.tier].labelZh}</div>
                <div>
                  维度：{detailCard.subject.age_band} / {detailCard.subject.gender} / {detailCard.subject.body_type}
                </div>
                <div className="flex items-center gap-1.5 text-emerald-400">
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    minor_safe={String(detailCard.rating.minor_safe)} · content_rating={detailCard.rating.content_rating} · violence=
                    {detailCard.rating.violence}
                  </span>
                </div>
                <div>标签：{detailCard.tags.join(" · ")}</div>
              </div>
            )}

            {detailTab === "license" && (
              <div className="rounded-xl border border-border bg-secondary/35 p-3.5 text-xs space-y-1.5">
                <div>SPDX 协议：<strong>{detailCard.license.spdx}</strong></div>
                <div>商业用途：{detailCard.license.commercial} · 允许二改：{String(detailCard.license.modification)}</div>
                <div>署名要求：{detailCard.license.credit} {detailCard.license.credit_text ? `（${detailCard.license.credit_text}）` : ""}</div>
                <div>AI 许可：参考={String(detailCard.license.ai_use.as_reference)} · 训练={String(detailCard.license.ai_use.train)}</div>
              </div>
            )}

            {detailTab === "provenance" && (
              <div className="rounded-xl border border-border bg-secondary/35 p-3.5 text-xs space-y-1.5">
                <div>生成来源：{detailCard.provenance.origin}</div>
                <div>使用模型：{detailCard.provenance.generator?.model ?? "Self-rendered"} ({detailCard.provenance.generator?.license ?? "CC0"})</div>
                <div>内容标识 ID：{detailCard.provenance.content_id}</div>
                <div>GB 45438-2025 显式标识：{String(detailCard.provenance.gb45438?.label_explicit ?? true)}</div>
              </div>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <Button size="sm" variant="outline" onClick={() => onAddRecipeSlot(detailCard.id)}>
                加入配方 Dock
              </Button>
              <Button
                size="sm"
                variant="default"
                onClick={() => {
                  detailDialogRef.current?.close();
                  onOpenInStudio(detailCard);
                }}
              >
                进画布调机位
              </Button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}
