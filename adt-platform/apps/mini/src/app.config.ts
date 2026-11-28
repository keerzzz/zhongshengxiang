export const MINI_MAIN_PACKAGE_BUDGET_KB = 1800;

export const MINI_APP_CONFIG = {
  pages: [
    "pages/discover/index",
    "pages/filter/index",
    "pages/packs/index",
    "pages/mine/index",
  ],
  tabBar: {
    color: "#6b7280",
    selectedColor: "#111827",
    backgroundColor: "#ffffff",
    list: [
      { pagePath: "pages/discover/index", text: "发现" },
      { pagePath: "pages/filter/index", text: "分类筛选" },
      { pagePath: "pages/packs/index", text: "套装商城" },
      { pagePath: "pages/mine/index", text: "我的已购" },
    ],
  },
  window: {
    navigationBarTitleText: "众生相 ADT",
    navigationBarBackgroundColor: "#ffffff",
    navigationBarTextStyle: "black",
  },
  features: {
    realtimeWebGL3D: false,
    leafer2DControlComparison: true,
    prerendered9x16VideoPreview: true,
    mainPackageBudgetKb: MINI_MAIN_PACKAGE_BUDGET_KB,
  },
} as const;
