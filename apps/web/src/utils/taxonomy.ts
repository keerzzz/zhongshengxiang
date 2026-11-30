import type { Element, ElementDimension, Recipe, SupportLevel, Tier } from "@zsx/spec";

export type LibraryScope = ElementDimension | "ALL" | "RCP";

export interface TaxonomyLabel {
  readonly key: string;
  readonly labelZh: string;
  readonly labelEn: string;
}

export interface TaxonomyL2Node extends TaxonomyLabel {
  readonly count: number;
}

export interface TaxonomyL1Node extends TaxonomyLabel {
  readonly dimension: ElementDimension;
  readonly count: number;
  readonly children: readonly TaxonomyL2Node[];
}

export interface TaxonomyL3Option extends TaxonomyLabel {
  readonly count: number;
}

export interface RecipeGroupNode extends TaxonomyLabel {
  readonly count: number;
}

export interface ElementTaxonomyInfo {
  readonly dimension: ElementDimension;
  readonly l1: TaxonomyLabel;
  readonly l2: TaxonomyLabel;
  readonly l3: TaxonomyLabel | null;
}

export interface LibraryFacetInput {
  readonly elements: readonly Element[];
  readonly recipes: readonly Recipe[];
  readonly targetModel: string;
  readonly scope: LibraryScope;
  readonly l1Key: string | null;
  readonly l2Key: string | null;
  readonly l3Key: string | null;
  readonly recipeGroupKey: string | null;
  readonly tierFilter: Tier | "ALL";
  readonly supportFilter: SupportLevel | "ALL";
  readonly searchText: string;
}

export interface LibraryFacetResult {
  readonly filteredElements: readonly Element[];
  readonly filteredRecipes: readonly Recipe[];
  readonly dimensionCounts: Record<LibraryScope, number>;
  readonly l1Tree: readonly TaxonomyL1Node[];
  readonly l3Options: readonly TaxonomyL3Option[];
  readonly tierCounts: Record<Tier, number>;
  readonly supportCounts: Record<SupportLevel, number>;
  readonly recipeGroups: readonly RecipeGroupNode[];
}

interface L1Definition extends TaxonomyLabel {
  readonly dimension: ElementDimension;
}

const L1_DEFS: Record<string, L1Definition> = {
  "D1.ROLE": { key: "D1.ROLE", dimension: "D1", labelZh: "角色", labelEn: "Characters" },
  "D1.LOOK": { key: "D1.LOOK", dimension: "D1", labelZh: "造型", labelEn: "Styling & Props" },
  "D1.ACT": {
    key: "D1.ACT",
    dimension: "D1",
    labelZh: "动作表演",
    labelEn: "Actions & Performance",
  },
  "D2.SCENE": { key: "D2.SCENE", dimension: "D2", labelZh: "场景空间", labelEn: "Environments" },
  "D2.FX": { key: "D2.FX", dimension: "D2", labelZh: "物理特效", labelEn: "Physics & FX" },
  "D2.TIME": { key: "D2.TIME", dimension: "D2", labelZh: "时间天气", labelEn: "Time & Weather" },
  "D2.ERA": { key: "D2.ERA", dimension: "D2", labelZh: "时代背景", labelEn: "Eras & History" },
  D3_STYLE: { key: "D3_STYLE", dimension: "D3", labelZh: "美术与题材", labelEn: "Art & Genre" },
  D3_LIGHT_COLOR: {
    key: "D3_LIGHT_COLOR",
    dimension: "D3",
    labelZh: "光影与色彩",
    labelEn: "Lighting & Color",
  },
  D3_CAMERA: {
    key: "D3_CAMERA",
    dimension: "D3",
    labelZh: "摄影与运镜",
    labelEn: "Camera & Lenses",
  },
  D3_TIME_EDIT: {
    key: "D3_TIME_EDIT",
    dimension: "D3",
    labelZh: "剪辑与变速",
    labelEn: "Editing & Speed",
  },
  D3_QUALITY_MAT: {
    key: "D3_QUALITY_MAT",
    dimension: "D3",
    labelZh: "画质与材质",
    labelEn: "Quality & Material",
  },
  SND_MUSIC: { key: "SND_MUSIC", dimension: "SND", labelZh: "背景音乐", labelEn: "Music & Mood" },
  SND_SFX_AMB: {
    key: "SND_SFX_AMB",
    dimension: "SND",
    labelZh: "环境音与音效",
    labelEn: "SFX & Ambience",
  },
  SND_VOICE: {
    key: "SND_VOICE",
    dimension: "SND",
    labelZh: "人声与对白",
    labelEn: "Voice & Dialogue",
  },
  SND_ASMR_MIX: {
    key: "SND_ASMR_MIX",
    dimension: "SND",
    labelZh: "ASMR 与混音",
    labelEn: "ASMR & Mix",
  },
};

const L1_ORDERED_KEYS: readonly string[] = [
  "D1.ROLE",
  "D1.LOOK",
  "D1.ACT",
  "D2.SCENE",
  "D2.FX",
  "D2.TIME",
  "D2.ERA",
  "D3_STYLE",
  "D3_LIGHT_COLOR",
  "D3_CAMERA",
  "D3_TIME_EDIT",
  "D3_QUALITY_MAT",
  "SND_MUSIC",
  "SND_SFX_AMB",
  "SND_VOICE",
  "SND_ASMR_MIX",
];

const PREFIX_TO_L1_KEY: Record<string, string> = {
  "D1.ROLE": "D1.ROLE",
  "D1.LOOK": "D1.LOOK",
  "D1.ACT": "D1.ACT",
  "D2.SCENE": "D2.SCENE",
  "D2.FX": "D2.FX",
  "D2.TIME": "D2.TIME",
  "D2.ERA": "D2.ERA",
  "D3.ART": "D3_STYLE",
  "D3.GENRE": "D3_STYLE",
  "D3.STYLE": "D3_STYLE",
  "D3.LIGHT": "D3_LIGHT_COLOR",
  "D3.COLOR": "D3_LIGHT_COLOR",
  "D3.MOVE": "D3_CAMERA",
  "D3.SHOT": "D3_CAMERA",
  "D3.ANGLE": "D3_CAMERA",
  "D3.LENS": "D3_CAMERA",
  "D3.COMP": "D3_CAMERA",
  "D3.CAM": "D3_CAMERA",
  "D3.EDIT": "D3_TIME_EDIT",
  "D3.SPEED": "D3_TIME_EDIT",
  "D3.LOOK": "D3_QUALITY_MAT",
  "D3.MAT": "D3_QUALITY_MAT",
  "SND.MUSIC": "SND_MUSIC",
  "SND.MOOD": "SND_MUSIC",
  "SND.SFX": "SND_SFX_AMB",
  "SND.AMB": "SND_SFX_AMB",
  "SND.VOICE": "SND_VOICE",
  "SND.SYNTAX": "SND_VOICE",
  "SND.ASMR": "SND_ASMR_MIX",
  "SND.MIX": "SND_ASMR_MIX",
};

const DIMENSION_FALLBACK_L1: Record<ElementDimension, string> = {
  D1: "D1.ROLE",
  D2: "D2.SCENE",
  D3: "D3_CAMERA",
  SND: "SND_SFX_AMB",
};

/**
 * Generic wrapper root segments stripped from `core` and `extended` `path[]` arrays
 * to unify both tiers into one coherent L1 -> L2 -> L3 hierarchy.
 */
const GENERIC_WRAPPER_SEGMENTS = new Set<string>([
  "人物和表演",
  "世界和风格",
  "世界和时空",
  "视听和镜头",
  "美学与视听",
  "表演",
  "角色",
  "造型",
  "动作与表演",
  "角色主体",
  "服化道造型",
  "场景空间",
  "时代背景",
  "时间与气候",
  "物理与特效",
  "物理与特效元素",
  "美术风格",
  "类型题材",
  "光影设计",
  "色彩与调色",
  "摄影与运镜",
  "画质与介质质感",
  "声音",
  "背景音乐风格",
  "环境音与拟音",
  "人声与对白",
  "ASMR与白噪音",
]);

const CATEGORY_EN_MAP: Record<string, string> = {
  // All 146 L2 categories + starter categories
  "2D 动画与二次元": "2D Anime & Illustration",
  "3D 动画与渲染": "3D Animation & Render",
  ASMR: "ASMR",
  "一天中的时段": "Time of Day",
  "世界历史时期": "World History Eras",
  "东方特色幻想题材": "Eastern Fantasy",
  "中国古代与近现代历史时期": "Chinese Historical Eras",
  "中国特色场景": "Chinese Heritage Sites",
  "中国风": "Chinese Aesthetic",
  "互动": "Interactions",
  "交通空间": "Transit Spaces",
  "人声与配音": "Voice & Dubbing",
  "人声音色与角色原型": "Vocal Timbre & Archetypes",
  "人类": "Humans",
  "传统绘画与艺术流派": "Fine Art & Painting",
  "体育竞技运动": "Competitive Sports",
  "体育运动": "Sports & Athletics",
  "光学胶片介质": "Optical Film Stock",
  "光影": "Lighting",
  "光源类型": "Light Sources",
  "其他": "Other",
  "写实摄影": "Photorealism",
  "写实摄影与电影感": "Cinema & Photorealism",
  "动作与物理碰撞拟音": "Foley & Collisions",
  "动作质感修饰": "Motion Modifiers",
  "动物": "Animals",
  "动物与自然生物": "Animals & Wildlife",
  "动物行为": "Animal Behavior",
  "动画": "Animation",
  "卡通/二次元形象": "Cartoon & Anime",
  "卡通/二次元角色与群体群像": "Anime & Ensemble",
  "原生音频提示写法": "Native Audio Syntax",
  "双人/多人交互动作": "Duo & Group Actions",
  "发型": "Hairstyles",
  "发声与口型状态": "Vocal & Lip-Sync",
  "发声状态与表达模式": "Vocal Delivery",
  "变身、施法与超能力释放": "Powers & Transformation",
  "变身与超能力": "Transformation & Powers",
  "四季物候特征": "Seasons",
  "城市": "Urban & City",
  "城市、室内与机械科技音": "Urban & Tech SFX",
  "城市与建筑": "Architecture & City",
  "基础日常动作": "Everyday Actions",
  "天文与自然奇观": "Celestial & Phenomena",
  "天气状态": "Weather Conditions",
  "太空": "Outer Space",
  "太空与宇宙": "Space & Cosmos",
  "奇幻异世界": "Fantasy Realms",
  "妆发与外貌": "Hair & Makeup",
  "妆容": "Makeup",
  "定格动画与手工材质": "Stop-Motion & Craft",
  "定格手工": "Stop-Motion",
  "室内": "Interiors",
  "室内空间": "Indoor Spaces",
  "对白与声音表演": "Dialogue & Instruments",
  "布光方式与光影形态": "Lighting Setups",
  "幻想与超自然生物": "Mythic & Supernatural",
  "幻想生物": "Fantasy Creatures",
  "废土与末日": "Wasteland & Apocalypse",
  "异世界、赛博空间与超现实空间": "Cyber & Surreal Realms",
  "当代与未来架空时空": "Modern & Sci-Fi Eras",
  "影调与饱和度倾向": "Tone & Saturation",
  "微观世界": "Micro Worlds",
  "悬疑、惊悚与恐怖题材": "Mystery & Horror",
  "情感、喜剧与幻想冒险题材": "Drama, Comedy & Epic",
  "情绪节奏、速度与音乐抑制": "Mood & Tempo Control",
  "拟人化与静物载体": "Anthropomorphic & Toys",
  "拟人物体": "Anthropomorphic",
  "数字与科技": "Digital & Tech FX",
  "日常动作": "Daily Actions",
  "时代": "Eras",
  "时间与天气": "Time & Weather",
  "时间与速度控制": "Time & Speed Control",
  "景别": "Shot Sizes",
  "服装": "Costumes & Apparel",
  "机位与视角": "Angles & Perspectives",
  "机位角度": "Camera Angles",
  "机器人与科幻": "Robots & Sci-Fi",
  "材质质感": "Surface Materials",
  "构图": "Composition",
  "武打与特技": "Combat & Stunts",
  "武打格斗与特技动作": "Martial Arts & Stunts",
  "水下": "Underwater",
  "水下世界": "Underwater Worlds",
  "水与液体": "Water & Liquids",
  "水流与液态模拟": "Fluid Simulation",
  "混音与控制": "Audio Mixing",
  "游戏风格": "Game Aesthetics",
  "火焰": "Fire & Flames",
  "火焰与燃烧": "Fire & Combustion",
  "烟雾与云气": "Smoke & Vapor",
  "烟雾气体": "Smoke & Gas",
  "爆炸与冲击波": "Explosions & Shockwaves",
  "爆炸破坏": "Blasts & Destruction",
  "环境音": "Ambience",
  "现代超高清数字与数字中间片质感": "Digital Cinema & UHD",
  "电与能量": "Electricity & Energy",
  "电影类型": "Film Genres",
  "电影调色": "Film Color Grading",
  "画质质感": "Image Quality",
  "短视频题材": "Short-Drama Formats",
  "碎裂、坍塌与特殊物理模拟": "Fracture & Destruction",
  "磁带、监控与早期电子媒介": "VHS, CCTV & Lo-Fi",
  "科幻与未来题材": "Sci-Fi & Cyberpunk",
  "科幻与机械体": "Sci-Fi & Mechs",
  "稳态助眠白噪音": "Ambient White Noise",
  "粒子": "Particles",
  "粒子、光斑与火星": "Particles & Sparks",
  "纪实、科普与商业功能题材": "Documentary & Commercial",
  "经典色彩搭配与电影调色": "Color Palettes & Grading",
  "绘画": "Illustration & Painting",
  "群体": "Crowds & Ensembles",
  "职业与技能动作": "Craft & Skill Actions",
  "职业与生活技能动作": "Occupational Actions",
  "肢体与手势": "Body & Gestures",
  "肢体语言与手势特写": "Gestures & Posture",
  "自然地貌": "Natural Landscapes",
  "自然环境声景": "Nature Soundscapes",
  "舞蹈": "Dance",
  "色调": "Color Tone",
  "表情与情绪": "Expressions & Emotion",
  "触觉材质与精细操作 ASMR": "Tactile ASMR",
  "设计风格": "Design Styles",
  "语种与地域口音": "Languages & Accents",
  "赛博与未来城市": "Cyber & Future Cities",
  "身体特征": "Body Features",
  "转场与剪辑": "Transitions & Cuts",
  "运镜": "Camera Movement",
  "运镜方式": "Camera Motion",
  "近现代复古流行年代": "Retro Decades",
  "速度与时间": "Speed & Time",
  "配色方案": "Color Schemes",
  "配饰与手持道具": "Props & Accessories",
  "配饰道具": "Accessories & Props",
  "镜头光学": "Lens & Optics",
  "镜头光学与构图": "Optics & Framing",
  "面部特征": "Facial Features",
  "面部表情与微情绪": "Micro-Expressions",
  "音乐情绪": "Music Mood",
  "音乐流派与器乐编配": "Music Genres & Instruments",
  "音乐风格": "Music Styles",
  "音效": "Sound Effects",
  "饮食咀嚼与烹饪声": "Eating & Cooking ASMR",
  "饱和与对比": "Saturation & Contrast",
  "魔法、全息与能量力场": "Magic & Holograms",
  "魔法光效": "Magic FX",
  "动作": "Actions",
  "场景": "Scenes",
  "时空与天气": "Time & Weather",
  "镜头": "Camera",
  "光线": "Lighting",
  "风格": "Style",
  "人声": "Voice",

  // Common L3 categories (extended + core + starter)
  "猫": "Cats",
  "狗": "Dogs",
  "年龄段": "Age Groups",
  "性别与称谓": "Gender & Titles",
  "性别与生理特征": "Gender & Traits",
  "体型与外貌体态特征": "Physique & Posture",
  "中外历史与传统文化身份": "Historical & Cultural Roles",
  "现代与当代职业身份": "Modern Professions",
  "人物状态与特殊身份标签": "Character States & Archetypes",
  "家庭伴侣宠物": "Companion Pets",
  "陆生野生哺乳动物": "Wild Land Mammals",
  "海洋与水生生物": "Marine Wildlife",
  "爬行与两栖动物": "Reptiles & Amphibians",
  "昆虫与微观节肢动物": "Insects & Arthropods",
  "动漫与卡通角色谱系": "Anime & Cartoon Archetypes",
  "群体与群像结构": "Ensembles & Crowds",
  "克苏鲁与暗黑怪诞生物": "Eldritch & Dark Creatures",
  "潮玩/手办/毛绒玩具": "Designer Toys & Plushies",
  "食物/水果/甜品拟人": "Food & Dessert Characters",
  "日用品与载具拟人及商业静物": "Props & Commercial Still Life",
  "机甲与机器人": "Mechs & Robots",
  "仿生人与赛博格": "Androids & Cyborgs",
  "外星生命与星际物种": "Aliens & Cosmic Species",
  "数字虚拟与能量生命": "Digital & Energy Beings",
  "发型结构": "Hair Structure",
  "发色与质地": "Hair Color & Texture",
  "日常与时尚妆容": "Everyday & Editorial Makeup",
  "特效妆、伤效妆与戏曲脸谱": "SFX, Wound & Opera Makeup",
  "专业职业制服": "Professional Uniforms",
  "中国各朝代传统服饰": "Chinese Dynastic Attire",
  "世界历史服饰": "World Historical Attire",
  "奇幻与高定礼服": "Fantasy & Haute Couture",
  "现代日常与复古潮流穿搭": "Modern & Retro Streetwear",
  "赛博机能与科幻战甲": "Techwear & Sci-Fi Armor",
  "冷兵器与古代武器": "Blades & Ancient Weapons",
  "热武器与科幻未来武器": "Firearms & Sci-Fi Weapons",
  "东西方魔法器物与法宝": "Magic Relics & Artifacts",
  "生活工具、乐器与个人随身载具": "Tools, Instruments & Gear",
  "首饰、眼镜与头饰": "Jewelry, Eyewear & Headwear",
  "球类与场地对抗项目": "Ball & Court Sports",
  "竞速与极限户外运动": "Racing & Extreme Sports",
  "对抗、追逐与协作": "Combat, Chase & Teamwork",
  "情感连接与社交交互": "Emotional & Social Interaction",
  "歌唱与非语言发声": "Singing & Non-Verbal Vocal",
  "言语交流与演说": "Speech & Oratory",
  "形态转换与材质异变": "Shapeshifting & Material Morph",
  "施法吟唱与超自然力场": "Spellcasting & Energy Fields",
  "基本饮食与起居": "Eating & Daily Routine",
  "移动与姿态切换": "Locomotion & Stance Shifts",
  "中国传统武术与武侠动作": "Chinese Martial Arts & Wuxia",
  "现代搏击与动作片特技": "Modern Combat & Stunts",
  "烹饪与饮食制作": "Cooking & Culinary",
  "艺术创作与器乐演奏": "Art & Instrumental Play",
  "驾驶、科研与工业精密操作": "Driving, Lab & Precision Ops",
  "戏曲与礼仪程式手势": "Opera & Ceremonial Gestures",
  "日常交流与情绪手势": "Expressive Hand Gestures",
  "中国与世界民族民间舞": "Folk & Ethnic Dance",
  "街头与流行商业舞": "Street & Commercial Dance",
  "西方古典与现当代舞台舞": "Ballet & Contemporary Dance",
  "专注与生理反应": "Focus & Physical Reactions",
  "惊讶、恐惧与紧张情绪": "Shock, Fear & Tension",
  "积极与温和情绪": "Warm & Positive Emotion",
  "现代与当代": "Modern & Contemporary",
  "K-pop与偶像舞": "K-pop & Idol Dance",
  "基本情绪": "Core Emotions",
  "位移": "Locomotion",
  "特效动作": "FX Actions",
  "历史遗迹与传统建筑群": "Historic Landmarks & Old Towns",
  "工业设施与片场外景": "Industrial & Backlot Sets",
  "现代大都市与街区": "Modern Metropolis & Streets",
  "深空天体与异星地表": "Deep Space & Alien Surfaces",
  "近地轨道与载人航天空间": "Low-Earth Orbit & Spacecraft",
  "专业摄影棚、实验室与特殊建筑通道": "Studios, Labs & Corridors",
  "商业、消费与娱乐场所": "Retail, Cafes & Venues",
  "居家与生活起居空间": "Homes & Living Spaces",
  "赛博朋克与未来主义空间": "Cyberpunk & Futuristic Spaces",
  "超现实、数字虚空与东方幻境": "Surreal, Void & Eastern Mythic",
  "浅海与热带礁盘生态": "Shallow Reefs & Tropical Seas",
  "深海幽暗渊底与沉船遗迹": "Deep Abyss & Shipwrecks",
  "山地、冰雪与岩溶地貌": "Mountains, Snow & Karst",
  "植被、森林与荒漠": "Forests, Flora & Deserts",
  "水域与海岸地貌": "Waters & Coastlines",
  "古镇": "Ancient Town",
  "石板小巷": "Stone Alley",
  "日间与夜间稳态时段": "Day & Night Steady Hours",
  "晨昏交替时刻": "Dawn & Dusk",
  "春夏生长季节": "Spring & Summer",
  "秋冬肃杀季节": "Autumn & Winter",
  "星象、日蚀与气象灾害": "Astronomy, Eclipses & Storms",
  "极地与光学天象": "Aurora & Optical Skies",
  "晴朗与云风气象": "Clear, Cloud & Wind",
  "降水气象": "Rain, Snow & Hail",
  "雾霾与能见度现象": "Fog, Mist & Haze",
  "古代文明与中世纪": "Antiquity & Middle Ages",
  "文艺复兴至工业时代": "Renaissance to Industrial",
  "先秦至魏晋南北朝": "Pre-Qin to Six Dynasties",
  "隋唐宋元明清": "Sui to Qing Dynasties",
  "近现代民国时期": "Early Modern Republic Era",
  "当代现实世界": "Contemporary Era",
  "未来与末世架空时空": "Future & Post-Apocalyptic",
  "20 世纪中叶": "Mid-20th Century",
  "20 世纪末至千禧年": "Late 90s & Y2K",
  "宏观流体与巨浪": "Macro Waves & Floods",
  "微观与静物流体": "Micro & Still Liquids",
  "受控小规模火源": "Controlled Small Flames",
  "大规模猛烈火海与火球": "Infernos & Fireballs",
  "受物理扰动的体积烟雾": "Turbulent Volumetric Smoke",
  "热气与细微烟缕": "Steam & Wisps",
  "物理爆破与气压震荡": "Blasts & Shockwaves",
  "刚体破碎与大尺度坍塌": "Rigid Fracture & Collapse",
  "时空凝固与表面物理破坏": "Time Freeze & Surface Wear",
  "引导轨迹与抽象光斑粒子": "Light Trails & Bokeh Particles",
  "物理微粒与火花": "Dust, Ash & Sparks",
  "发光法阵与魔法能量束": "Magic Circles & Energy Beams",
  "科幻全息与力场护盾": "Holograms & Force Shields",
  "日本动画体系": "Japanese Anime",
  "美式、国漫与扁平插画": "Western, Donghua & Flat",
  "写实游戏引擎与离线物理渲染": "Game Engines & PBR Render",
  "商业动画电影与潮玩风格": "Feature 3D & Vinyl Toys",
  "东方传统绘画体系": "Eastern Traditional Painting",
  "数字复古艺术流派": "Retro Digital Art",
  "西方架上绘画与平面艺术": "Western Painting & Print",
  "商业广告与微距静物摄影": "Commercial & Macro Photo",
  "影视与剧照级写实": "Cinema Still Realism",
  "纪实与人文摄影": "Documentary Photography",
  "纸艺、木艺与积木拼插": "Paper, Wood & Brick Craft",
  "雕塑、泥塑与纤维纺织": "Clay, Sculpture & Felt",
  "胶片质感": "Film Texture",
  "江湖与修真谱系": "Jianghu & Xianxia",
  "恐怖与怪诞惊悚": "Horror & Eldritch Thriller",
  "推理与心理惊悚": "Detective & Psychological",
  "情感与日常叙事": "Romance & Slice-of-Life",
  "西方奇幻与动作史诗": "Western Fantasy & Action Epic",
  "硬核与赛博谱系": "Hard Sci-Fi & Cyberpunk",
  "非虚构与商业传播": "Non-Fiction & Commercial",
  "专业影视与舞台灯具": "Studio & Stage Lighting",
  "环境与实用人造光源": "Practical & Ambient Lights",
  "自然天体光源": "Natural & Celestial Light",
  "光比反差与漫反射控制": "Contrast Ratio & Diffusion",
  "空间方向与氛围光效": "Directional & Volumetric Light",
  "经典人像与三维塑形布光": "Portrait & 3-Point Lighting",
  "实景光源": "Practical Lights",
  "光质": "Light Quality",
  "日光": "Sunlight",
  "夜光": "Night Light",
  "明度与黑白单色维度": "Luminance & Monochrome",
  "饱和度维度": "Saturation Spectrum",
  "作者导演与经典胶片色彩科学": "Auteur & Film Color Science",
  "现代好莱坞与潮流对比色": "Hollywood & Modern Contrast",
  "标准景别": "Standard Shot Sizes",
  "局部特写": "Detail Close-Ups",
  "人物组合取景": "Character Framing",
  "功能性镜头": "Functional Shots",
  "景别组合与变化": "Shot Size Transitions",
  "环境与全景尺度": "Establishing & Wide Scale",
  "垂直角度": "Vertical Angles",
  "垂直俯仰机位": "Vertical Pitch Angles",
  "倾斜角度": "Dutch & Tilt Angles",
  "机位高度": "Camera Height",
  "水平方位": "Horizontal Angles",
  "视点与主客观": "POV & Subjectivity",
  "叙事视点与水平朝向": "Narrative POV & Azimuth",
  "推拉(移动机位)": "Dolly In & Out",
  "纵深推拉与光学变焦": "Dolly & Optical Zoom",
  "环绕": "Orbit",
  "环绕、跟拍与复合轨迹": "Orbit, Follow & Compound",
  "固定镜头": "Static Locked",
  "静态锁定": "Static Locked",
  "升降": "Crane & Pedestal",
  "横移": "Truck Left & Right",
  "摇/俯仰/旋转(原地)": "Pan, Tilt & Roll",
  "变焦(光学)": "Optical Zoom",
  "跟拍": "Tracking & Follow",
  "航拍与FPV": "Aerial & FPV",
  "组合运镜": "Compound Moves",
  "特殊运镜": "Specialty Moves",
  "设备质感": "Rig & Stabilizer Feel",
  "运镜参数修饰": "Motion Modifiers",
  "焦段": "Focal Length",
  "焦段与光学畸变效应": "Focal Length & Distortion",
  "景深": "Depth of Field",
  "对焦变化": "Rack Focus",
  "光学效果": "Optical Effects",
  "画幅与传感器": "Sensor & Format",
  "经典构图法": "Classic Composition",
  "画面构图法则": "Framing Rules",
  "线条与透视": "Lines & Perspective",
  "空间与层次": "Depth & Layering",
  "平衡与留白方向": "Balance & Negative Space",
  "切": "Cuts",
  "光学转场": "Optical Transitions",
  "动势/技巧转场": "Whip & Motion Transitions",
  "节奏": "Editing Pace",
  "蒙太奇与结构": "Montage & Structure",
  "慢动作/升格": "Slow Motion",
  "快进/降格": "Timelapse & Fast",
  "延时": "Timelapse",
  "变速": "Speed Ramping",
  "帧率质感": "Frame Rate Feel",
  "时间操控": "Time Manipulation",
  "物理流速变换": "Physical Speed Shifts",
  "特殊时序效应": "Temporal Effects",
  "胶片物理光学特征": "Film Optics & Halation",
  "银盐胶片画幅颗粒": "Film Gauge & Grain",
  "超高清数字摄影与商业锐度": "UHD Digital & Commercial Sharpness",
  "安防监控与车载记录": "CCTV & Dashcam",
  "家用模拟录像与早期 DV": "VHS & Early DV",
  "移动终端与低保真美学": "Smartphone & Lo-Fi",
  "情绪与戏剧功能分类": "Dramatic Music Moods",
  "静默与无音乐控制": "Silence & No-BGM Control",
  "中国传统民乐与国风器乐": "Chinese Folk Instruments",
  "影视管弦与交响配乐": "Cinematic Orchestral Score",
  "爵士、摇滚与低保真流行": "Jazz, Rock & Lo-Fi Pop",
  "现代电子与合成器流派": "Electronic & Synth",
  "人体移动与衣物交互拟音": "Body & Cloth Foley",
  "器物撞击与材质破坏": "Object Impacts & Debris",
  "格斗竞技与超自然特效音": "Combat & Supernatural SFX",
  "城市与公共空间底噪": "Urban & Public Ambience",
  "载具引擎与科技设备音效": "Vehicles & Tech SFX",
  "天气与大气声床": "Weather & Atmosphere Beds",
  "雪夜风铃": "Snowy Wind Chimes",
  "旁白对白": "Narration & Dialogue",
  "人类年龄与性别音色": "Human Age & Gender Voices",
  "非人合成与怪诞音色": "Synthetic & Creature Voices",
  "人声抑制控制": "Voice Suppression",
  "常规交谈与口播": "Dialogue & Voiceover",
  "极端情绪与音乐性发声": "Intense Vocal & Singing",
  "主要自然语言与口音标签": "Languages & Accents",
  "助眠环境声床": "Sleep Ambient Beds",
  "办公、阅读与微观物理": "Paper, Typing & Micro ASMR",
  "解压玩具与高弹性材质摩擦": "Squishy & Tactile Toys",
  "美食制作与进食微音": "Cooking & Eating ASMR",
};

const RECIPE_GROUP_EN_MAP: Record<string, string> = {
  "双人互动": "Duo Interactions",
  "趣味物理": "Physics & Squish FX",
  "手办玩偶": "Figurines & Plushies",
  "变身变装": "Transform & Dress-Up",
  "风格转绘": "Style Transfer",
  "舞蹈与动作": "Dance & Motion",
  "萌宠": "Cute Pets",
  "视频复刻/换主角": "Recast & Viral Remake",
  "对口型与数字人": "Lip-Sync & Avatars",
  "写真大片": "Editorial Portraits",
  "照片动起来": "Animate Photos",
  "运镜特效": "Camera VFX",
  "节日祝福": "Holiday & Wishes",
  "搞怪整蛊": "Pranks & Comedy",
  "超能力与魔法": "Superpowers & Magic",
  "转场与首尾帧": "Transitions & Keyframes",
  "场景与视角壳子": "POV & Framing Shells",
  "ASMR与解压": "ASMR & Satisfying",
  "年龄性别变换": "Age & Gender Swap",
  "运动场景": "Sports Action",
  "惊悚恐怖": "Horror & Thriller",
  "豪车富豪": "Luxury & Lifestyle",
  "核心防呆配方": "Core Guardrail Recipes",
  "演示预设": "Starter Presets",
  "口型对白": "Lip-Sync Dialogue",
};

function isPureAscii(text: string): boolean {
  return /^[\x20-\x7E]+$/.test(text);
}

function humanizeIdSegment(segment: string): string {
  const words = segment
    .split(/[_\-.]+/)
    .map((w) => w.trim())
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  return words.length > 0 ? words.join(" ") : "General";
}

function translateCategorySegment(zh: string, fallbackIdSegment?: string): string {
  const mapped = CATEGORY_EN_MAP[zh];
  if (mapped) {
    return mapped;
  }
  if (isPureAscii(zh)) {
    return zh;
  }
  if (fallbackIdSegment && isPureAscii(fallbackIdSegment)) {
    return humanizeIdSegment(fallbackIdSegment);
  }
  return "Category";
}

/**
 * Resolves the unified L1 -> L2 -> L3 taxonomy coordinates for a single element
 * from its 2-segment ID prefix and `path[]` without mutating the element ID.
 */
export function getElementTaxonomy(el: Element): ElementTaxonomyInfo {
  const segments = el.id.split(".");
  const twoPartPrefix = `${segments[0] ?? ""}.${segments[1] ?? ""}`;
  const l1Key = PREFIX_TO_L1_KEY[twoPartPrefix] ?? DIMENSION_FALLBACK_L1[el.dimension];
  const l1Def = L1_DEFS[l1Key] ?? L1_DEFS["D1.ROLE"]!;

  const stripped = el.path.filter((seg) => !GENERIC_WRAPPER_SEGMENTS.has(seg));
  const thirdSegment = segments[2];
  const l2Raw = stripped[0] ?? el.path[el.path.length - 1] ?? thirdSegment ?? l1Def.labelZh;
  const l2: TaxonomyLabel = {
    key: l2Raw,
    labelZh: l2Raw,
    labelEn: translateCategorySegment(l2Raw, thirdSegment),
  };

  const l3Raw = stripped[1];
  const l3: TaxonomyLabel | null = l3Raw
    ? {
        key: l3Raw,
        labelZh: l3Raw,
        labelEn: translateCategorySegment(l3Raw, thirdSegment),
      }
    : null;

  return {
    dimension: l1Def.dimension,
    l1: {
      key: l1Def.key,
      labelZh: l1Def.labelZh,
      labelEn: l1Def.labelEn,
    },
    l2,
    l3,
  };
}

/**
 * Extracts normalized theme group metadata for a recipe from `recipe.path`.
 */
export function getRecipeGroupInfo(recipe: Recipe): TaxonomyLabel {
  const raw = recipe.path[1] ?? recipe.path[0] ?? "其他配方";
  const stripped = raw.replace(/^\d+\s*/, "").trim() || raw;
  const mappedEn = RECIPE_GROUP_EN_MAP[stripped];
  const labelEn =
    mappedEn ?? (isPureAscii(stripped) ? stripped : humanizeIdSegment(recipe.id.split(".")[1] ?? "Recipes"));
  return {
    key: stripped,
    labelZh: stripped,
    labelEn,
  };
}

/**
 * Groups recipes by normalized theme group while preserving lexicon order and counts.
 */
export function buildRecipeTaxonomy(recipes: readonly Recipe[]): readonly RecipeGroupNode[] {
  const map = new Map<string, { label: TaxonomyLabel; count: number }>();
  for (const recipe of recipes) {
    if (recipe.lifecycle !== "active") {
      continue;
    }
    const group = getRecipeGroupInfo(recipe);
    const existing = map.get(group.key);
    if (existing) {
      existing.count += 1;
    } else {
      map.set(group.key, { label: group, count: 1 });
    }
  }
  return Array.from(map.values()).map((entry) => ({
    ...entry.label,
    count: entry.count,
  }));
}

function getEffectiveSupportLevel(el: Element, targetModel: string): SupportLevel {
  return el.support?.[targetModel] ?? "prompt";
}

function matchesElementSearch(el: Element, tax: ElementTaxonomyInfo, needle: string): boolean {
  if (!needle) {
    return true;
  }
  const haystack = [
    el.id,
    el.name.zh,
    el.name.en,
    el.prompt.zh,
    el.prompt.en,
    ...(el.alias_ids ?? []),
    ...el.path,
    tax.l1.labelZh,
    tax.l1.labelEn,
    tax.l2.labelZh,
    tax.l2.labelEn,
    tax.l3?.labelZh ?? "",
    tax.l3?.labelEn ?? "",
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

function matchesRecipeSearch(recipe: Recipe, group: TaxonomyLabel, needle: string): boolean {
  if (!needle) {
    return true;
  }
  const haystack = [
    recipe.id,
    recipe.name.zh,
    recipe.name.en,
    ...(recipe.alias_ids ?? []),
    ...recipe.path,
    group.labelZh,
    group.labelEn,
  ]
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

/**
 * Computes exclude-own-facet library counts, unified L1->L2->L3 directory trees,
 * recipe group counts, and the filtered element/recipe lists.
 */
export function computeLibraryFacets(input: LibraryFacetInput): LibraryFacetResult {
  const needle = input.searchText.trim().toLowerCase();
  const activeElements = input.elements.filter((el) => el.lifecycle === "active");
  const activeRecipes = input.recipes.filter((r) => r.lifecycle === "active");

  const indexedElements = activeElements.map((el) => ({
    el,
    tax: getElementTaxonomy(el),
    supportLevel: getEffectiveSupportLevel(el, input.targetModel),
  }));

  const indexedRecipes = activeRecipes.map((recipe) => ({
    recipe,
    group: getRecipeGroupInfo(recipe),
  }));

  const dimensionCounts: Record<LibraryScope, number> = {
    ALL: 0,
    RCP: 0,
    D1: 0,
    D2: 0,
    D3: 0,
    SND: 0,
  };

  // Recipes matching search (for RCP count, groups, and filteredRecipes)
  const recipeGroupMap = new Map<string, { label: TaxonomyLabel; count: number }>();
  const filteredRecipes: Recipe[] = [];
  for (const item of indexedRecipes) {
    if (!matchesRecipeSearch(item.recipe, item.group, needle)) {
      continue;
    }
    dimensionCounts.RCP += 1;
    const existingGroup = recipeGroupMap.get(item.group.key);
    if (existingGroup) {
      existingGroup.count += 1;
    } else {
      recipeGroupMap.set(item.group.key, { label: item.group, count: 1 });
    }
    if (!input.recipeGroupKey || item.group.key === input.recipeGroupKey) {
      filteredRecipes.push(item.recipe);
    }
  }
  const recipeGroups: RecipeGroupNode[] = Array.from(recipeGroupMap.values()).map((entry) => ({
    ...entry.label,
    count: entry.count,
  }));

  // Track L1 -> L2 counts (excluding l1Key / l2Key / l3Key, honoring scope / search / tier / support)
  const l1Buckets = new Map<
    string,
    {
      count: number;
      children: Map<string, { label: TaxonomyLabel; count: number }>;
    }
  >();
  for (const key of L1_ORDERED_KEYS) {
    const def = L1_DEFS[key];
    if (def && (input.scope === "ALL" || input.scope === "RCP" || def.dimension === input.scope)) {
      l1Buckets.set(key, { count: 0, children: new Map() });
    }
  }

  // Track L3 options (for active l2Key, excluding l3Key)
  const l3Map = new Map<string, { label: TaxonomyLabel; count: number }>();

  // Track exclude-own-facet Tier and Support counts
  const tierCounts: Record<Tier, number> = { core: 0, extended: 0 };
  const supportCounts: Record<SupportLevel, number> = {
    native: 0,
    prompt: 0,
    "prompt-weak": 0,
    unsupported: 0,
  };

  const filteredElements: Element[] = [];

  for (const item of indexedElements) {
    const { el, tax, supportLevel } = item;
    if (!matchesElementSearch(el, tax, needle)) {
      continue;
    }

    const matchesTier = input.tierFilter === "ALL" || el.tier === input.tierFilter;
    const matchesSupport = input.supportFilter === "ALL" || supportLevel === input.supportFilter;
    const matchesScope =
      input.scope === "ALL" || input.scope === "RCP" || tax.dimension === input.scope;
    const matchesL1 = !input.l1Key || tax.l1.key === input.l1Key;
    const matchesL2 = !input.l2Key || tax.l2.key === input.l2Key;
    const matchesL3 = !input.l3Key || tax.l3?.key === input.l3Key;

    // Dimension counts exclude scope/l1/l2/l3
    if (matchesTier && matchesSupport) {
      dimensionCounts.ALL += 1;
      dimensionCounts[tax.dimension] += 1;
    }

    // L1 -> L2 tree counts exclude l1/l2/l3
    if (matchesScope && matchesTier && matchesSupport) {
      const bucket = l1Buckets.get(tax.l1.key);
      if (bucket) {
        bucket.count += 1;
        const l2Entry = bucket.children.get(tax.l2.key);
        if (l2Entry) {
          l2Entry.count += 1;
        } else {
          bucket.children.set(tax.l2.key, { label: tax.l2, count: 1 });
        }
      }
    }

    // L3 grandchild counts exclude l3Key
    if (input.l2Key && matchesScope && matchesL1 && matchesL2 && matchesTier && matchesSupport) {
      if (tax.l3) {
        const l3Entry = l3Map.get(tax.l3.key);
        if (l3Entry) {
          l3Entry.count += 1;
        } else {
          l3Map.set(tax.l3.key, { label: tax.l3, count: 1 });
        }
      }
    }

    // Tier counts exclude tierFilter
    if (matchesScope && matchesL1 && matchesL2 && matchesL3 && matchesSupport) {
      if (el.tier === "core") {
        tierCounts.core += 1;
      } else if (el.tier === "extended") {
        tierCounts.extended += 1;
      }
    }

    // Support counts exclude supportFilter
    if (matchesScope && matchesL1 && matchesL2 && matchesL3 && matchesTier) {
      supportCounts[supportLevel] += 1;
    }

    // Final filtered elements
    if (
      input.scope !== "RCP" &&
      matchesScope &&
      matchesL1 &&
      matchesL2 &&
      matchesL3 &&
      matchesTier &&
      matchesSupport
    ) {
      filteredElements.push(el);
    }
  }

  // When l2Key is active and l3Key === null, group/order nicely by L3 first-seen order
  let orderedElements: readonly Element[] = filteredElements;
  if (input.l2Key && input.l3Key === null && filteredElements.length > 1) {
    const l3Order = new Map<string, number>();
    const withIndex = filteredElements.map((el, idx) => {
      const l3Key = getElementTaxonomy(el).l3?.key ?? "__ungrouped__";
      if (!l3Order.has(l3Key)) {
        l3Order.set(l3Key, l3Order.size);
      }
      return { el, idx, groupIdx: l3Order.get(l3Key) ?? 0 };
    });
    withIndex.sort((a, b) => a.groupIdx - b.groupIdx || a.idx - b.idx);
    orderedElements = withIndex.map((entry) => entry.el);
  }

  const l1Tree: TaxonomyL1Node[] = [];
  for (const key of L1_ORDERED_KEYS) {
    const def = L1_DEFS[key];
    const bucket = l1Buckets.get(key);
    if (!def || !bucket) {
      continue;
    }
    if (needle !== "" && bucket.count === 0) {
      continue;
    }
    const children: TaxonomyL2Node[] = Array.from(bucket.children.values())
      .map((entry) => ({
        ...entry.label,
        count: entry.count,
      }))
      .sort((a, b) => b.count - a.count);

    l1Tree.push({
      key: def.key,
      dimension: def.dimension,
      labelZh: def.labelZh,
      labelEn: def.labelEn,
      count: bucket.count,
      children,
    });
  }

  const l3Options: TaxonomyL3Option[] = Array.from(l3Map.values()).map((entry) => ({
    ...entry.label,
    count: entry.count,
  }));

  return {
    filteredElements: orderedElements,
    filteredRecipes,
    dimensionCounts,
    l1Tree,
    l3Options,
    tierCounts,
    supportCounts,
    recipeGroups,
  };
}
