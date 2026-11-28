import type { AdtCardEnvelope } from "@adt/schema";
import { Badge, Button, Card, CardContent, CardHeader, CardTitle } from "@adt/studio-ui";
import { ADT_TIER_BADGES } from "@adt/ui-tokens";

export interface LibraryPageProps {
  ageFilter: string;
  onChangeAgeFilter: (age: string) => void;
  filteredCards: AdtCardEnvelope[];
  recipeSlots: string[];
  onAddRecipeSlot: (id: string) => void;
  onOpenInStudio: (card: AdtCardEnvelope) => void;
  onPromoteRecipeToStudio: () => void;
}

export function LibraryPage({
  ageFilter,
  onChangeAgeFilter,
  filteredCards,
  recipeSlots,
  onAddRecipeSlot,
  onOpenInStudio,
  onPromoteRecipeToStudio,
}: LibraryPageProps) {
  return (
    <div className="mx-auto max-w-[1400px] px-4 sm:px-6 py-6 grid gap-5">
      <Card>
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <CardTitle className="text-base">素材库大盘（按年龄/分级筛选 · 透明披露生成模型）</CardTitle>
            <p className="text-xs text-muted-foreground m-0 mt-1">
              所有开源/商业素材显式披露生成模型与许可证；`RecipeDock` 与无限分镜画布同构 Stage 数据模型。
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {["all", "child", "young", "elder"].map((age) => (
              <Button
                key={age}
                size="sm"
                variant={ageFilter === age ? "default" : "outline"}
                aria-pressed={ageFilter === age}
                onClick={() => onChangeAgeFilter(age)}
              >
                {age === "all" ? "全部年龄" : age}
              </Button>
            ))}
          </div>
        </CardHeader>

        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredCards.map((c) => {
              const tierInfo = ADT_TIER_BADGES[c.tier];
              return (
                <Card key={c.id} className="bg-secondary/35 border-border/80 flex flex-col justify-between">
                  <CardContent className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <strong className="text-sm">{c.title.zh}</strong>
                      <Badge variant={c.tier === "free" ? "success" : "default"}>{tierInfo.labelZh}</Badge>
                    </div>
                    <p className="text-xs text-muted-foreground m-0">
                      模型来源：{c.provenance.generator?.model ?? "Self"} ({c.provenance.generator?.license ?? "CC0"}) · 许可：
                      {c.license.spdx}
                    </p>
                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button size="sm" variant="outline" onClick={() => onAddRecipeSlot(c.id)}>
                        加入底部配方 Dock
                      </Button>
                      <Button size="sm" variant="default" onClick={() => onOpenInStudio(c)}>
                        进画布调机位
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card className="studio-glass-panel sticky bottom-4 z-10">
        <CardContent className="p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold m-0">
              底部常驻配方 Dock（同构 Stage 槽位：{recipeSlots.length} 项）
            </h3>
            <p className="text-xs text-muted-foreground font-mono m-0">{recipeSlots.join(" · ")}</p>
          </div>
          <Button variant="default" onClick={onPromoteRecipeToStudio}>
            一键升维进无限画布
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
