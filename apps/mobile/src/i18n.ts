import { createInstance } from "i18next";

const zh = {
  brand: "众生相", title: "众生相 · 移动预演端", readonly: "只读", open: "打开工程", language: "切换语言",
  navigation: "移动端导航", lexicon: "词库", recipes: "配方", storyboard: "分镜", preview: "预演",
  search: "搜索人物、场景、运镜、声音", all: "全部", detail: "要素详情", close: "关闭",
  remove: "移出编译集", add: "加入编译集", active: "已启用", apply: "选用",
  compiled: "实时编译提示词（D4 已隔离）", empty: "（已阻断或为空）", copy: "一键复制编译提示词",
  manual: "手动复制提示词", blocked: "当前提示词不可复制。", copied: "已复制 {{model}} 提示词",
  copyFailed: "剪贴板写入失败，请使用下方文本框手动复制。",
  loaded: "已加载只读工程（共 {{shots}} 镜）", invalidProject: "无法打开工程，请选择有效的 .zsx.json 文件。",
  noProject: "尚未打开工程", album: "相册", photo: "本地只读参考图预览（未上传）", dismiss: "关闭本地图片预览",
  albumCancelled: "已取消相册选择，工程未被修改。", albumFailed: "无法读取相册图片，工程未被修改。",
  albumInvalid: "图片无法解码，工程未被修改。", albumReady: "已加载本地图片预览，工程未被修改。",
  storyboardHint: "导入 .zsx.json 工程文件即可按 9:16 竖屏故事板只读浏览。",
  unassigned: "未分场", corrupt: "图片损坏", unportable: "待重连", missing: "无图",
  mediaMissing: "未绑定首帧或参考图", mediaReady: "内嵌媒体可离线预演",
  mediaCorrupt: "内嵌图片数据已损坏或无法解码，工程仍可继续只读浏览。",
  mediaUnportable: "媒体引用不可离线访问，请在桌面或 Web 端重新绑定图片。",
  previewHint: "请先加载工程文件以进行时间轴只读顺序预演。", noClips: "时间轴中没有可播放的镜头。",
  pause: "暂停", play: "预演",
};

const en: Record<keyof typeof zh, string> = {
  brand: "ZhongShengXiang", title: "ZhongShengXiang · Mobile Preview", readonly: "Readonly", open: "Open .zsx.json", language: "Switch language",
  navigation: "Mobile navigation", lexicon: "Lexicon", recipes: "Recipes", storyboard: "Shots", preview: "Preview",
  search: "Search D1/D2/D3/SND elements", all: "All", detail: "Element detail", close: "Close",
  remove: "Remove from compiler", add: "Add to compiler", active: "Active", apply: "Apply",
  compiled: "Compiled Prompt (D4 Isolated)", empty: "(Blocked or empty)", copy: "Copy Compiled Prompt",
  manual: "Copy prompt manually", blocked: "Copy blocked.", copied: "Copied prompt for {{model}}",
  copyFailed: "Clipboard copy failed. Copy the prompt manually from the text box below.",
  loaded: "Loaded readonly project ({{shots}} shots)", invalidProject: "Could not open this project. Choose a valid .zsx.json file.",
  noProject: "No project loaded", album: "Album", photo: "Local readonly reference preview", dismiss: "Dismiss local photo preview",
  albumCancelled: "Album selection cancelled, project unchanged.", albumFailed: "Could not read the album image, project unchanged.",
  albumInvalid: "Could not decode this image, project unchanged.", albumReady: "Local image preview loaded, project unchanged.",
  storyboardHint: "Import a .zsx.json project archive to view the vertical 9:16 storyboard.",
  unassigned: "Unassigned", corrupt: "Corrupt", unportable: "Relink", missing: "No image",
  mediaMissing: "No bound first-frame or reference image", mediaReady: "Embedded media ready for offline preview",
  mediaCorrupt: "Embedded image is corrupt or undecodable. The storyboard remains readable.",
  mediaUnportable: "Media is unavailable offline. Relink the image on Web or Desktop.",
  previewHint: "Load a project to run readonly sequential timeline preview.", noClips: "No playable shots on this timeline.",
  pause: "Pause", play: "Play",
};

export const mobileI18n = createInstance();
void mobileI18n.init({
  lng: "zh-CN",
  fallbackLng: "zh-CN",
  initAsync: false,
  interpolation: { escapeValue: false },
  resources: { "zh-CN": { translation: zh }, "en-US": { translation: en } },
});
