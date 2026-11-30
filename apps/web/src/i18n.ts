export type Locale = "zh-CN" | "en-US";

export interface WebMessages {
  readonly brandTitle: string;
  readonly brandSub: string;
  readonly lexiconStarterBadge: string;
  readonly lexiconLocalBadge: string;
  readonly lexiconImportedBadge: string;
  readonly importLexicon: string;
  readonly commandButton: string;
  readonly filtersToggle: string;
  readonly compilerToggle: string;
  readonly bannerTitle: string;
  readonly bannerBody: string;
  readonly bannerPresetBtn: string;
  readonly bannerDismiss: string;
  readonly quickRecipesLabel: string;
  readonly searchPlaceholder: string;
  readonly dimensionFilterLabel: string;
  readonly allDimensions: string;
  readonly tierFilterLabel: string;
  readonly allTiers: string;
  readonly tierCore: string;
  readonly tierExtended: string;
  readonly d4SectionTitle: string;
  readonly d4SectionBadge: string;
  readonly d4SectionHint: string;
  readonly d4AspectRatio: string;
  readonly d4InputMode: string;
  readonly d4DurationSec: string;
  readonly d4CommercialOnly: string;
  readonly lockedByRecipe: string;
  readonly elementsCountSummary: (shown: number, total: number) => string;
  readonly loadMore: string;
  readonly emptyElements: string;
  readonly clearFilters: string;
  readonly compilerTitle: string;
  readonly videoModelsGroup: string;
  readonly imageModelsGroup: string;
  readonly selectedAssetsLabel: string;
  readonly activeRecipesLabel: string;
  readonly clearSelection: string;
  readonly noSelectionHint: string;
  readonly blockedBannerTitle: string;
  readonly unblockAction: string;
  readonly warningsTitle: string;
  readonly promptSectionTitle: string;
  readonly zeroD4Verified: string;
  readonly negativeSectionTitle: string;
  readonly paramsSectionTitle: string;
  readonly copyPrompt: string;
  readonly copyParams: string;
  readonly copyFullJson: string;
  readonly copiedToast: (target: string) => string;
  readonly copyDisabledBlocked: string;
  readonly detailTitleFallback: string;
  readonly detailSupportMatrix: string;
  readonly detailBilingualPrompt: string;
  readonly detailOverrides: string;
  readonly detailApiBindings: string;
  readonly detailConflictRules: string;
  readonly detailNoData: string;
  readonly commandTitle: string;
  readonly commandPlaceholder: string;
  readonly commandElementsGroup: string;
  readonly commandRecipesGroup: string;
  readonly commandModelsGroup: string;
  readonly commandHint: string;
  readonly commandEmpty: string;
  readonly importSuccess: (count: number) => string;
  readonly importFailed: (reason: string) => string;
  readonly closeLabel: string;
  // Studio v0.2 messages
  readonly viewLibrary: string;
  readonly viewStudio: string;
  readonly sendToNewShot: string;
  readonly studioNewDefaultProject: string;
  readonly studioSaveProject: string;
  readonly studioSavedToast: string;
  readonly studioSaving: string;
  readonly studioElementsTitle: string;
  readonly studioElementsSearchPlaceholder: string;
  readonly studioAddToShot: string;
  readonly studioSelectShotFirst: string;
  readonly studioCollapsePanel: string;
  readonly studioExpandPanel: string;
  readonly studioInspectorTitle: string;
  readonly studioNoShotSelectedTitle: string;
  readonly studioNoShotSelectedHint: string;
  readonly studioRecipeLabel: string;
  readonly studioNoRecipe: string;
  readonly studioDurationClampedNotice: (model: string, sec: number) => string;
  readonly studioShotsSummary: (count: number, totalSec: number) => string;
  // Studio v0.3 2D/3D Director Stage messages
  readonly studioStageMode2D: string;
  readonly studioStageMode3D: string;
  readonly studioStageModeSplit: string;
  readonly studioCameraSyncNotice: (shotTitle: string, ids: readonly string[]) => string;
  readonly studioCameraSyncNoNewNotice: string;
  readonly studioControlPackPreview: string;
  readonly studioControlPackExportedNotice: (width: number, height: number) => string;
  readonly studioD3SyncLabel: string;
  readonly studioStageSelectShotHint: string;
  readonly studioLinkedAssetsTitle: string;
  readonly studioLinkedAssetsEmpty: string;
  readonly studioQuickLinkRefBtn: string;
  readonly studioUnlinkAsset: string;
  readonly railLibrary: string;
  readonly railStudio: string;
  readonly railStage3D: string;
}

export const WEB_MESSAGES: Record<Locale, WebMessages> = {
  "zh-CN": {
    brandTitle: "众生相",
    brandSub: "ZhongShengXiang · 人物 + 镜头编译台",
    lexiconStarterBadge: "公开 Starter 词库",
    lexiconLocalBadge: "本地全量词库",
    lexiconImportedBadge: "已导入词库",
    importLexicon: "导入 JSON",
    commandButton: "命令面板",
    filtersToggle: "筛选与 D4",
    compilerToggle: "编译台",
    bannerTitle: "语义与结构解耦编译台",
    bannerBody:
      "左侧 D4 规格仅过滤与输出 Params JSON，绝不注入提示词正文；点击卡片组装要素，右侧实时调用 @zsx/compiler 跨 16 模型编译。",
    bannerPresetBtn: "一键试用「古镇雪夜橘猫」",
    bannerDismiss: "关闭引导",
    quickRecipesLabel: "快捷配方",
    searchPlaceholder: "搜索中/英文、ID 或别名…",
    dimensionFilterLabel: "四维要素",
    allDimensions: "全部",
    tierFilterLabel: "层级",
    allTiers: "全部",
    tierCore: "Core 核心",
    tierExtended: "Extended 扩展",
    d4SectionTitle: "D4 规格过滤",
    d4SectionBadge: "仅 Params · 严禁入词",
    d4SectionHint: "画幅、输入模式、时长与商用合规只输出到右侧结构化 Params JSON。",
    d4AspectRatio: "画幅比例",
    d4InputMode: "输入方式",
    d4DurationSec: "目标时长",
    d4CommercialOnly: "仅商用合规素材",
    lockedByRecipe: "已由配方 FORCE_LOCK 锁定",
    elementsCountSummary: (shown, total) => `显示 ${shown} / ${total} 条要素`,
    loadMore: "加载更多",
    emptyElements: "未找到匹配的要素词条，可尝试放宽搜索或筛选条件。",
    clearFilters: "重置筛选",
    compilerTitle: "实时编译器",
    videoModelsGroup: "10 视频模型",
    imageModelsGroup: "6 图片模型",
    selectedAssetsLabel: "已选要素",
    activeRecipesLabel: "激活配方",
    clearSelection: "清空",
    noSelectionHint: "从中间网格选用要素，或点击上方「古镇雪夜橘猫」预设开始编译。",
    blockedBannerTitle: "防呆红线阻断（已禁用复制）",
    unblockAction: "一键解除冲突",
    warningsTitle: "编译器警告",
    promptSectionTitle: "编译后 Prompt",
    zeroD4Verified: "零 D4 规格入词",
    negativeSectionTitle: "Negative 负向约束",
    paramsSectionTitle: "结构化 Params JSON",
    copyPrompt: "复制 Prompt",
    copyParams: "复制 Params",
    copyFullJson: "复制完整 JSON",
    copiedToast: (target) => `已复制 ${target}`,
    copyDisabledBlocked: "存在 blocked 冲突，解除后方可复制",
    detailTitleFallback: "资产详情",
    detailSupportMatrix: "16 模型支持度矩阵",
    detailBilingualPrompt: "中英提示词模板",
    detailOverrides: "模型专属 Overrides",
    detailApiBindings: "API 参数绑定",
    detailConflictRules: "防呆冲突规则",
    detailNoData: "暂无配置",
    commandTitle: "快速命令面板",
    commandPlaceholder: "输入词条名称、ID、配方或模型名，回车直达…",
    commandElementsGroup: "要素词条",
    commandRecipesGroup: "配方",
    commandModelsGroup: "目标模型",
    commandHint: "↑↓ 选择 · Enter 选用/切换 · Esc 关闭",
    commandEmpty: "没有匹配的词条、配方或模型。",
    importSuccess: (count) => `已加载本地词库（${count} 条要素）`,
    importFailed: (reason) => `词库校验失败：${reason}`,
    closeLabel: "关闭",
    viewLibrary: "词库编译台",
    viewStudio: "分镜工作室",
    sendToNewShot: "发送到工作室新镜头",
    studioNewDefaultProject: "新建默认项目",
    studioSaveProject: "保存项目",
    studioSavedToast: "已保存至本地项目库",
    studioSaving: "保存中…",
    studioElementsTitle: "要素库（拖入或点选）",
    studioElementsSearchPlaceholder: "搜索要素卡…",
    studioAddToShot: "添加到当前镜头",
    studioSelectShotFirst: "先选镜头",
    studioCollapsePanel: "收起要素栏",
    studioExpandPanel: "展开要素栏",
    studioInspectorTitle: "镜头检查器",
    studioNoShotSelectedTitle: "未选中镜头",
    studioNoShotSelectedHint:
      "在画布或底部时间轴点击任意镜头卡，即可在此切换配方、调整 D4 规格并查看实时编译输出。",
    studioRecipeLabel: "镜头配方",
    studioNoRecipe: "无配方（自由组合）",
    studioDurationClampedNotice: (model, sec) => `模型 ${model} 已将镜头时长钳制为 ${sec}s`,
    studioShotsSummary: (count, totalSec) => `${count} 镜 · ${totalSec}s`,
    studioStageMode2D: "2D 分镜画布",
    studioStageMode3D: "3D 导演台",
    studioStageModeSplit: "2D+3D 分屏",
    studioCameraSyncNotice: (shotTitle, ids) =>
      `已将运镜要素回写至「${shotTitle}」：${ids.join("、")}`,
    studioCameraSyncNoNewNotice: "当前运镜要素未在词库匹配或无新增变化",
    studioControlPackPreview: "控制包预览",
    studioControlPackExportedNotice: (width, height) => `已导出控制图包（${width}×${height}）`,
    studioD3SyncLabel: "D3 运镜同步",
    studioStageSelectShotHint: "请先在时间轴或画布选中一个镜头，以进入 3D 导演台预演。",
    studioLinkedAssetsTitle: "画布连线共享资产",
    studioLinkedAssetsEmpty: "暂无连入此镜头的共享资产，可在画布拉线或右侧快捷连入参考图。",
    studioQuickLinkRefBtn: "+ 连入参考图卡",
    studioUnlinkAsset: "断开连线",
    railLibrary: "词库",
    railStudio: "分镜",
    railStage3D: "3D",
  },
  "en-US": {
    brandTitle: "ZhongShengXiang",
    brandSub: "Character + Camera Compiler",
    lexiconStarterBadge: "Public Starter Lexicon",
    lexiconLocalBadge: "Local Full Lexicon",
    lexiconImportedBadge: "Imported Lexicon",
    importLexicon: "Import JSON",
    commandButton: "Command",
    filtersToggle: "Filters & D4",
    compilerToggle: "Compiler",
    bannerTitle: "Semantic / Spec Decoupled Compiler",
    bannerBody:
      "Left D4 specs filter & compile into Params JSON only — never into prompt prose. Pick elements in the center to compile across 16 models via @zsx/compiler.",
    bannerPresetBtn: "Apply «Snowy Alley Orange Cat» Preset",
    bannerDismiss: "Dismiss",
    quickRecipesLabel: "Quick Recipes",
    searchPlaceholder: "Search zh/en, ID, or alias…",
    dimensionFilterLabel: "Dimensions",
    allDimensions: "All",
    tierFilterLabel: "Tier",
    allTiers: "All",
    tierCore: "Core",
    tierExtended: "Extended",
    d4SectionTitle: "D4 Specs",
    d4SectionBadge: "Params Only · No Prompt",
    d4SectionHint: "Aspect ratio, input mode, duration, and rights compile to Params JSON only.",
    d4AspectRatio: "Aspect Ratio",
    d4InputMode: "Input Mode",
    d4DurationSec: "Duration",
    d4CommercialOnly: "Commercial cleared only",
    lockedByRecipe: "Locked by recipe FORCE_LOCK",
    elementsCountSummary: (shown, total) => `Showing ${shown} of ${total} elements`,
    loadMore: "Load more",
    emptyElements: "No matching elements found. Try clearing search or dimension filters.",
    clearFilters: "Reset filters",
    compilerTitle: "Live Compiler",
    videoModelsGroup: "10 Video Models",
    imageModelsGroup: "6 Image Models",
    selectedAssetsLabel: "Selected Elements",
    activeRecipesLabel: "Active Recipes",
    clearSelection: "Clear",
    noSelectionHint: "Select elements from the grid or apply the «Snowy Alley Orange Cat» preset above.",
    blockedBannerTitle: "Guardrail Blocked (Copy Disabled)",
    unblockAction: "Resolve Conflict",
    warningsTitle: "Compiler Warnings",
    promptSectionTitle: "Compiled Prompt",
    zeroD4Verified: "Zero D4 Leakage",
    negativeSectionTitle: "Negative Constraints",
    paramsSectionTitle: "Structured Params JSON",
    copyPrompt: "Copy Prompt",
    copyParams: "Copy Params",
    copyFullJson: "Copy Full JSON",
    copiedToast: (target) => `Copied ${target}`,
    copyDisabledBlocked: "Resolve blocked conflicts before copying",
    detailTitleFallback: "Asset Details",
    detailSupportMatrix: "16-Model Support Matrix",
    detailBilingualPrompt: "Bilingual Prompt Templates",
    detailOverrides: "Model Overrides",
    detailApiBindings: "API Parameter Bindings",
    detailConflictRules: "Conflict & Guardrail Rules",
    detailNoData: "None configured",
    commandTitle: "Quick Command Palette",
    commandPlaceholder: "Search elements, recipes, or target models…",
    commandElementsGroup: "Elements",
    commandRecipesGroup: "Recipes",
    commandModelsGroup: "Target Models",
    commandHint: "↑↓ Navigate · Enter Select/Switch · Esc Close",
    commandEmpty: "No matching elements, recipes, or models.",
    importSuccess: (count) => `Loaded lexicon (${count} elements)`,
    importFailed: (reason) => `Lexicon validation failed: ${reason}`,
    closeLabel: "Close",
    viewLibrary: "Lexicon Workbench",
    viewStudio: "Storyboard Studio",
    sendToNewShot: "Send to Studio Shot",
    studioNewDefaultProject: "New Default Project",
    studioSaveProject: "Save Project",
    studioSavedToast: "Saved to local store",
    studioSaving: "Saving…",
    studioElementsTitle: "Elements (Drag / Add)",
    studioElementsSearchPlaceholder: "Search elements…",
    studioAddToShot: "Add to Shot",
    studioSelectShotFirst: "Select a shot",
    studioCollapsePanel: "Collapse panel",
    studioExpandPanel: "Expand elements",
    studioInspectorTitle: "Shot Inspector",
    studioNoShotSelectedTitle: "No Shot Selected",
    studioNoShotSelectedHint:
      "Click a shot card on the canvas or a clip in the timeline to adjust its recipe, D4 specs, and live compiled output.",
    studioRecipeLabel: "Shot Recipe",
    studioNoRecipe: "No Recipe (Freeform)",
    studioDurationClampedNotice: (model, sec) => `Model ${model} clamped duration to ${sec}s`,
    studioShotsSummary: (count, totalSec) => `${count} shots · ${totalSec}s`,
    studioStageMode2D: "2D Canvas",
    studioStageMode3D: "3D Stage",
    studioStageModeSplit: "2D+3D Split",
    studioCameraSyncNotice: (shotTitle, ids) =>
      `Synced camera elements to "${shotTitle}": ${ids.join(", ")}`,
    studioCameraSyncNoNewNotice: "No camera elements matched in active lexicon",
    studioControlPackPreview: "Control Pack Preview",
    studioControlPackExportedNotice: (width, height) =>
      `Exported control pack (${width}×${height})`,
    studioD3SyncLabel: "D3 Camera Sync",
    studioStageSelectShotHint: "Select a shot on the timeline or canvas to open the 3D Director Stage.",
    studioLinkedAssetsTitle: "Linked Canvas Assets",
    studioLinkedAssetsEmpty: "No shared canvas assets or reference images linked to this shot yet.",
    studioQuickLinkRefBtn: "Link Ref Image",
    studioUnlinkAsset: "Unlink",
    railLibrary: "Library",
    railStudio: "Studio",
    railStage3D: "3D",
  },
};
