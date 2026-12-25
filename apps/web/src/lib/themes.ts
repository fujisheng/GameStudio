import type { CSSProperties } from "react";

export type StudioThemeMode = "dark" | "light";

export type StudioThemeFamily =
  | "VS Code"
  | "GitHub"
  | "Catppuccin"
  | "Ayu"
  | "Classic"
  | "Studio";

export type StudioThemeId =
  | "studio-quiet-dark"
  | "vs-code-dark-modern"
  | "vs-code-dark"
  | "github-dark-default"
  | "github-dark-dimmed"
  | "github-dark-high-contrast"
  | "ayu-dark"
  | "ayu-mirage"
  | "catppuccin-mocha"
  | "catppuccin-macchiato"
  | "catppuccin-frappe"
  | "tokyo-night"
  | "one-dark"
  | "dracula"
  | "nord"
  | "night-owl"
  | "rose-pine"
  | "gruvbox-dark"
  | "everforest-dark"
  | "solarized-dark"
  | "synthwave-84"
  | "studio-neutral-dark"
  | "studio-quiet-light"
  | "vs-code-light-modern"
  | "vs-code-light"
  | "github-light-default"
  | "github-light-high-contrast"
  | "ayu-light"
  | "catppuccin-latte"
  | "one-light"
  | "rose-pine-dawn"
  | "gruvbox-light"
  | "solarized-light"
  | "studio-neutral-light";

export const DEFAULT_DARK_THEME_ID: StudioThemeId = "studio-quiet-dark";
export const DEFAULT_LIGHT_THEME_ID: StudioThemeId = "studio-quiet-light";
export const DEFAULT_STUDIO_THEME_ID: StudioThemeId = DEFAULT_DARK_THEME_ID;

export interface StudioThemeSwatches {
  bg: string;
  sidebar: string;
  surface: string;
  accent: string;
}

export interface StudioThemeTokens {
  bg: string;
  rail?: string;
  sidebar: string;
  surface: string;
  card?: string;
  surfaceSubtle: string;
  surfaceHover: string;
  sidebarActive: string;
  surfaceElevated: string;
  composer: string;
  input?: string;
  textStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  textSubtle: string;
  accent: string;
  accentText?: string;
  accentFg: string;
  userBubble: string;
  codeText: string;
  ring: string;
  success: string;
  warning: string;
  danger: string;
  info: string;
  terminalBg: string;
  terminalHeader: string;
  segmentTrack?: string;
  segmentThumb?: string;
  borderSubtle?: string;
  hairline?: string;
  border?: string;
  borderStrong?: string;
  highContrast?: boolean;
}

export interface StudioThemePreset {
  id: StudioThemeId;
  label: string;
  /** Compatibility alias for legacy consumers reading `name`. */
  name: string;
  mode: StudioThemeMode;
  family: StudioThemeFamily;
  description: string;
  isDefault?: boolean;
  keywords: ReadonlyArray<string>;
  swatches: StudioThemeSwatches;
  tokens: StudioThemeTokens;
}

interface ThemeSeed {
  id: StudioThemeId;
  label: string;
  mode: StudioThemeMode;
  family: StudioThemeFamily;
  description: string;
  isDefault?: boolean;
  keywords?: ReadonlyArray<string>;
  tokens: StudioThemeTokens;
}

function defineTheme(seed: ThemeSeed): StudioThemePreset {
  return {
    id: seed.id,
    label: seed.label,
    name: seed.label,
    mode: seed.mode,
    family: seed.family,
    description: seed.description,
    isDefault: seed.isDefault,
    keywords: [
      seed.id,
      seed.label,
      seed.family,
      seed.mode === "dark" ? "深色 dark" : "浅色 light",
      ...(seed.keywords ?? []),
    ],
    swatches: {
      bg: seed.tokens.bg,
      sidebar: seed.tokens.sidebar,
      surface: seed.tokens.surface,
      accent: seed.tokens.accent,
    },
    tokens: seed.tokens,
  };
}

/**
 * Curated 34-theme registry featuring Studio Quiet defaults (UI v3) alongside
 * Orca-inspired VS Code / GitHub themes and classic editor presets.
 */
export const STUDIO_THEMES: ReadonlyArray<StudioThemePreset> = [
  // === DARK (22) ===
  defineTheme({
    id: "studio-quiet-dark",
    label: "Dark Quiet",
    mode: "dark",
    family: "Studio",
    description: "Multica OKLCH 四级明度阶梯、极致克制冷灰暗底与瓷白主动作（v2 默认深色）",
    isDefault: true,
    keywords: ["quiet", "dark quiet", "studio", "default", "默认", "克制深色", "multica"],
    tokens: {
      bg: "#08080a",
      rail: "#08080a",
      sidebar: "#0c0c0e",
      surface: "#0f0f11",
      card: "#17171a",
      surfaceSubtle: "#17171a",
      surfaceHover: "#2a2a2d",
      sidebarActive: "#2a2a2d",
      surfaceElevated: "#212124",
      composer: "#17171a",
      input: "#17171a",
      textStrong: "#ececef",
      text: "#ececef",
      textSecondary: "#c4c4cc",
      textMuted: "#9f9fa9",
      textSubtle: "#7f7f89",
      accent: "#e4e4e7",
      accentText: "#4390ee",
      accentFg: "#18181b",
      userBubble: "#212124",
      codeText: "#4390ee",
      ring: "#4390ee",
      success: "#61bd67",
      warning: "#edae3b",
      danger: "#ff7172",
      info: "#50b0ff",
      terminalBg: "#08080a",
      terminalHeader: "#0c0c0e",
      segmentTrack: "#17171a",
      segmentThumb: "#2a2a2d",
      borderSubtle: "rgba(255, 255, 255, 0.05)",
      hairline: "rgba(255, 255, 255, 0.06)",
      border: "rgba(255, 255, 255, 0.08)",
      borderStrong: "rgba(255, 255, 255, 0.14)",
    },
  }),
  defineTheme({
    id: "vs-code-dark-modern",
    label: "VS Code Dark Modern",
    mode: "dark",
    family: "VS Code",
    description: "现代 VS Code 默认深炭层次与标志性蓝强调色",
    keywords: ["vscode", "dark modern", "default", "默认", "现代深色"],
    tokens: {
      bg: "#1f1f1f",
      sidebar: "#181818",
      surface: "#242424",
      surfaceSubtle: "#2b2b2b",
      surfaceHover: "#323232",
      sidebarActive: "#2d2d2d",
      surfaceElevated: "#292929",
      composer: "#252526",
      textStrong: "#f3f3f3",
      text: "#d4d4d4",
      textSecondary: "#b4b4b4",
      textMuted: "#9c9c9c",
      textSubtle: "#808080",
      accent: "#0078d4",
      accentFg: "#ffffff",
      userBubble: "#2a2d32",
      codeText: "#4fc1ff",
      ring: "#3794ff",
      success: "#57e389",
      warning: "#f2c94c",
      danger: "#ff757a",
      info: "#4fc1ff",
      terminalBg: "#181818",
      terminalHeader: "#202020",
    },
  }),
  defineTheme({
    id: "vs-code-dark",
    label: "VS Code Dark+",
    mode: "dark",
    family: "VS Code",
    description: "经典 VS Code Dark+ 深灰编辑器配色",
    keywords: ["vscode", "dark+", "dark plus", "经典深色"],
    tokens: {
      bg: "#1e1e1e",
      sidebar: "#252526",
      surface: "#232324",
      surfaceSubtle: "#2b2b2d",
      surfaceHover: "#333336",
      sidebarActive: "#303033",
      surfaceElevated: "#2a2a2c",
      composer: "#242426",
      textStrong: "#f4f4f4",
      text: "#d4d4d4",
      textSecondary: "#b5b5b5",
      textMuted: "#9d9d9d",
      textSubtle: "#808080",
      accent: "#007acc",
      accentFg: "#ffffff",
      userBubble: "#292c30",
      codeText: "#569cd6",
      ring: "#3794ff",
      success: "#57e389",
      warning: "#f2c94c",
      danger: "#ff757a",
      info: "#569cd6",
      terminalBg: "#161616",
      terminalHeader: "#202020",
    },
  }),
  defineTheme({
    id: "github-dark-default",
    label: "GitHub Dark Default",
    mode: "dark",
    family: "GitHub",
    description: "GitHub 官方深蓝炭底色与翠绿主动作",
    keywords: ["github", "dark default"],
    tokens: {
      bg: "#0d1117",
      sidebar: "#010409",
      surface: "#151b23",
      surfaceSubtle: "#1f2630",
      surfaceHover: "#29323e",
      sidebarActive: "#212832",
      surfaceElevated: "#1c222b",
      composer: "#161b22",
      textStrong: "#f0f6fc",
      text: "#e6edf3",
      textSecondary: "#b8c3ce",
      textMuted: "#919ca8",
      textSubtle: "#768390",
      accent: "#238636",
      accentFg: "#ffffff",
      userBubble: "#1b222c",
      codeText: "#58a6ff",
      ring: "#1f6feb",
      success: "#3fb950",
      warning: "#d29922",
      danger: "#ff7b72",
      info: "#58a6ff",
      terminalBg: "#090c10",
      terminalHeader: "#141920",
    },
  }),
  defineTheme({
    id: "github-dark-dimmed",
    label: "GitHub Dark Dimmed",
    mode: "dark",
    family: "GitHub",
    description: "柔和降对比度 GitHub 蓝灰深色主题",
    keywords: ["github", "dimmed", "柔和"],
    tokens: {
      bg: "#22272e",
      sidebar: "#1c2128",
      surface: "#282e36",
      surfaceSubtle: "#303741",
      surfaceHover: "#39414d",
      sidebarActive: "#323943",
      surfaceElevated: "#2e353f",
      composer: "#292f37",
      textStrong: "#edf2f7",
      text: "#cdd9e5",
      textSecondary: "#b2becb",
      textMuted: "#9ca8b5",
      textSubtle: "#818d9b",
      accent: "#316dca",
      accentFg: "#ffffff",
      userBubble: "#2f3640",
      codeText: "#6cb6ff",
      ring: "#539bf5",
      success: "#6bc46d",
      warning: "#e5b54c",
      danger: "#ff8078",
      info: "#6cb6ff",
      terminalBg: "#181c22",
      terminalHeader: "#22272e",
    },
  }),
  defineTheme({
    id: "github-dark-high-contrast",
    label: "GitHub Dark High Contrast",
    mode: "dark",
    family: "GitHub",
    description: "极高可读性的 GitHub 无障碍高对比深色",
    keywords: ["github", "high contrast", "高对比"],
    tokens: {
      bg: "#0a0c10",
      sidebar: "#010409",
      surface: "#14181f",
      surfaceSubtle: "#1e242d",
      surfaceHover: "#28303c",
      sidebarActive: "#222832",
      surfaceElevated: "#1b212a",
      composer: "#14181f",
      textStrong: "#ffffff",
      text: "#f0f3f6",
      textSecondary: "#c9d1d9",
      textMuted: "#a3adb8",
      textSubtle: "#8b949e",
      accent: "#26cd4d",
      accentFg: "#0a0c10",
      userBubble: "#1a2029",
      codeText: "#71b7ff",
      ring: "#409eff",
      success: "#26cd4d",
      warning: "#f0b72f",
      danger: "#ff6a69",
      info: "#71b7ff",
      terminalBg: "#05070a",
      terminalHeader: "#11151b",
      highContrast: true,
    },
  }),
  defineTheme({
    id: "ayu-dark",
    label: "Ayu Dark",
    mode: "dark",
    family: "Ayu",
    description: "极暗冷墨画布搭配温润琥珀高光",
    keywords: ["ayu", "amber", "琥珀"],
    tokens: {
      bg: "#0d1016",
      sidebar: "#090c11",
      surface: "#131720",
      surfaceSubtle: "#1c222e",
      surfaceHover: "#262d3c",
      sidebarActive: "#202736",
      surfaceElevated: "#191f2a",
      composer: "#141821",
      textStrong: "#f2efe9",
      text: "#d5d2ca",
      textSecondary: "#b2afa7",
      textMuted: "#95928a",
      textSubtle: "#78756e",
      accent: "#e6b450",
      accentFg: "#15120a",
      userBubble: "#1b212c",
      codeText: "#59c2ff",
      ring: "#e6b450",
      success: "#7fd962",
      warning: "#f2b857",
      danger: "#ff757c",
      info: "#59c2ff",
      terminalBg: "#080a0e",
      terminalHeader: "#11151c",
    },
  }),
  defineTheme({
    id: "ayu-mirage",
    label: "Ayu Mirage",
    mode: "dark",
    family: "Ayu",
    description: "舒缓海雾蓝灰底色与暖金点缀",
    keywords: ["ayu", "mirage", "雾蓝"],
    tokens: {
      bg: "#1f2430",
      sidebar: "#191d27",
      surface: "#242a38",
      surfaceSubtle: "#2d3445",
      surfaceHover: "#363e52",
      sidebarActive: "#30384b",
      surfaceElevated: "#2a3142",
      composer: "#252b39",
      textStrong: "#f2f0e8",
      text: "#d8d5cc",
      textSecondary: "#b6b4ac",
      textMuted: "#9f9d95",
      textSubtle: "#818079",
      accent: "#ffcc66",
      accentFg: "#1a150a",
      userBubble: "#2b3242",
      codeText: "#73d0ff",
      ring: "#ffcc66",
      success: "#87d96c",
      warning: "#ffcc66",
      danger: "#ff7a82",
      info: "#73d0ff",
      terminalBg: "#171b24",
      terminalHeader: "#212734",
    },
  }),
  defineTheme({
    id: "catppuccin-mocha",
    label: "Catppuccin Mocha",
    mode: "dark",
    family: "Catppuccin",
    description: "柔和深邃莫卡紫灰与薰衣草强调色",
    keywords: ["catppuccin", "mocha", "pastel", "莫卡"],
    tokens: {
      bg: "#1e1e2e",
      sidebar: "#181825",
      surface: "#242437",
      surfaceSubtle: "#2e2e44",
      surfaceHover: "#383852",
      sidebarActive: "#32324a",
      surfaceElevated: "#2b2b40",
      composer: "#252538",
      textStrong: "#eef2ff",
      text: "#cdd6f4",
      textSecondary: "#b4bede",
      textMuted: "#9ea7c8",
      textSubtle: "#838ba8",
      accent: "#cba6f7",
      accentFg: "#14111f",
      userBubble: "#2b2b42",
      codeText: "#89b4fa",
      ring: "#cba6f7",
      success: "#8ce386",
      warning: "#f9e2af",
      danger: "#ff7b9b",
      info: "#89b4fa",
      terminalBg: "#141420",
      terminalHeader: "#1e1e2e",
    },
  }),
  defineTheme({
    id: "catppuccin-macchiato",
    label: "Catppuccin Macchiato",
    mode: "dark",
    family: "Catppuccin",
    description: "温润玛奇朵暮蓝底色配柔和矢车菊蓝",
    keywords: ["catppuccin", "macchiato", "玛奇朵"],
    tokens: {
      bg: "#24273a",
      sidebar: "#1e2030",
      surface: "#2a2e43",
      surfaceSubtle: "#343952",
      surfaceHover: "#3e4461",
      sidebarActive: "#373d58",
      surfaceElevated: "#30354d",
      composer: "#2b2f45",
      textStrong: "#eef2ff",
      text: "#cad3f5",
      textSecondary: "#b6bfdf",
      textMuted: "#a3accb",
      textSubtle: "#868fae",
      accent: "#8aadf4",
      accentFg: "#151824",
      userBubble: "#32374f",
      codeText: "#8aadf4",
      ring: "#c6a0f6",
      success: "#8be07e",
      warning: "#eed49f",
      danger: "#ff7d93",
      info: "#8aadf4",
      terminalBg: "#1a1c2a",
      terminalHeader: "#24273a",
    },
  }),
  defineTheme({
    id: "catppuccin-frappe",
    label: "Catppuccin Frappé",
    mode: "dark",
    family: "Catppuccin",
    description: "中低对比度冰蓝灰柔和深色",
    keywords: ["catppuccin", "frappe", "frappé"],
    tokens: {
      bg: "#2c3040",
      sidebar: "#252836",
      surface: "#313648",
      surfaceSubtle: "#3b4054",
      surfaceHover: "#454b62",
      sidebarActive: "#3e445a",
      surfaceElevated: "#373c50",
      composer: "#32374a",
      textStrong: "#f0f3ff",
      text: "#d4dcf8",
      textSecondary: "#bec6e3",
      textMuted: "#acb4d1",
      textSubtle: "#8d96b4",
      accent: "#8caaee",
      accentFg: "#161924",
      userBubble: "#393e52",
      codeText: "#8caaee",
      ring: "#ca9ee6",
      success: "#8be078",
      warning: "#f0d49a",
      danger: "#ff8d98",
      info: "#8caaee",
      terminalBg: "#212430",
      terminalHeader: "#2c3040",
    },
  }),
  defineTheme({
    id: "tokyo-night",
    label: "Tokyo Night",
    mode: "dark",
    family: "Classic",
    description: "东京夜景靛青暗底与清透电光蓝",
    keywords: ["tokyo", "night", "indigo", "东京之夜", "slate"],
    tokens: {
      bg: "#1a1b26",
      sidebar: "#16161e",
      surface: "#202230",
      surfaceSubtle: "#292c3e",
      surfaceHover: "#33374d",
      sidebarActive: "#2d3146",
      surfaceElevated: "#26293a",
      composer: "#212332",
      textStrong: "#e6ecff",
      text: "#c8d3f5",
      textSecondary: "#adb7da",
      textMuted: "#96a0c4",
      textSubtle: "#7a84a8",
      accent: "#7aa2f7",
      accentFg: "#111420",
      userBubble: "#282b3d",
      codeText: "#7dcfff",
      ring: "#7aa2f7",
      success: "#9ece6a",
      warning: "#e0af68",
      danger: "#f7768e",
      info: "#7aa2f7",
      terminalBg: "#13141c",
      terminalHeader: "#1c1e2a",
    },
  }),
  defineTheme({
    id: "one-dark",
    label: "One Dark",
    mode: "dark",
    family: "Classic",
    description: "经典 Atom One Dark 均衡灰蓝深色",
    keywords: ["one dark", "atom"],
    tokens: {
      bg: "#282c34",
      sidebar: "#21252b",
      surface: "#2d323b",
      surfaceSubtle: "#363c47",
      surfaceHover: "#404754",
      sidebarActive: "#393f4b",
      surfaceElevated: "#333842",
      composer: "#2e333c",
      textStrong: "#eef2f8",
      text: "#d0d7e2",
      textSecondary: "#b6becb",
      textMuted: "#a1a9b8",
      textSubtle: "#848c9b",
      accent: "#61afef",
      accentFg: "#111720",
      userBubble: "#343a45",
      codeText: "#61afef",
      ring: "#528bff",
      success: "#82d66b",
      warning: "#e5c07b",
      danger: "#ff7a85",
      info: "#61afef",
      terminalBg: "#1d2026",
      terminalHeader: "#262a32",
    },
  }),
  defineTheme({
    id: "dracula",
    label: "Dracula",
    mode: "dark",
    family: "Classic",
    description: "经典 Dracula 炭紫画布与鲜明丁香紫",
    keywords: ["dracula", "purple", "德古拉"],
    tokens: {
      bg: "#282a36",
      sidebar: "#21222c",
      surface: "#2e303e",
      surfaceSubtle: "#373a4b",
      surfaceHover: "#414559",
      sidebarActive: "#3b3e50",
      surfaceElevated: "#343746",
      composer: "#2f3240",
      textStrong: "#ffffff",
      text: "#f0f0ea",
      textSecondary: "#c8cad8",
      textMuted: "#adb1c4",
      textSubtle: "#8e93a8",
      accent: "#bd93f9",
      accentFg: "#181920",
      userBubble: "#36394a",
      codeText: "#8be9fd",
      ring: "#bd93f9",
      success: "#50fa7b",
      warning: "#f1fa8c",
      danger: "#ff7777",
      info: "#8be9fd",
      terminalBg: "#1c1e26",
      terminalHeader: "#262833",
    },
  }),
  defineTheme({
    id: "nord",
    label: "Nord",
    mode: "dark",
    family: "Classic",
    description: "北欧冰川青灰底色与霜蓝主强调",
    keywords: ["nord", "arctic", "北欧"],
    tokens: {
      bg: "#2b303b",
      sidebar: "#242933",
      surface: "#313744",
      surfaceSubtle: "#3b4252",
      surfaceHover: "#454d5f",
      sidebarActive: "#3e4657",
      surfaceElevated: "#363d4c",
      composer: "#323846",
      textStrong: "#f4f7fb",
      text: "#e5e9f0",
      textSecondary: "#c4ccd8",
      textMuted: "#aeb7c6",
      textSubtle: "#8f99aa",
      accent: "#88c0d0",
      accentFg: "#171d24",
      userBubble: "#38404f",
      codeText: "#88c0d0",
      ring: "#81a1c1",
      success: "#86d97e",
      warning: "#ebcb8b",
      danger: "#ff808b",
      info: "#88c0d0",
      terminalBg: "#20242c",
      terminalHeader: "#2b303b",
    },
  }),
  defineTheme({
    id: "night-owl",
    label: "Night Owl",
    mode: "dark",
    family: "Classic",
    description: "深夜专注藏青底色与湖青代码高亮",
    keywords: ["night owl", "navy", "夜猫"],
    tokens: {
      bg: "#011627",
      sidebar: "#01111d",
      surface: "#081f33",
      surfaceSubtle: "#112b42",
      surfaceHover: "#1a3752",
      sidebarActive: "#14304a",
      surfaceElevated: "#0d263d",
      composer: "#092136",
      textStrong: "#f2f7ff",
      text: "#d6deeb",
      textSecondary: "#aec0d6",
      textMuted: "#8ea3bc",
      textSubtle: "#7187a2",
      accent: "#82aaff",
      accentFg: "#031524",
      userBubble: "#102a42",
      codeText: "#7fdbca",
      ring: "#82aaff",
      success: "#22da6e",
      warning: "#ecc48d",
      danger: "#ff7370",
      info: "#82aaff",
      terminalBg: "#010e1a",
      terminalHeader: "#071b2d",
    },
  }),
  defineTheme({
    id: "rose-pine",
    label: "Rosé Pine",
    mode: "dark",
    family: "Classic",
    description: "低饱和松烟紫夜配温润玫瑰金",
    keywords: ["rose pine", "rosé", "玫瑰松"],
    tokens: {
      bg: "#191724",
      sidebar: "#13111c",
      surface: "#201d2e",
      surfaceSubtle: "#2a263c",
      surfaceHover: "#34304a",
      sidebarActive: "#2e2a42",
      surfaceElevated: "#262336",
      composer: "#211e30",
      textStrong: "#f4f2fc",
      text: "#e0def4",
      textSecondary: "#bfbadd",
      textMuted: "#a59fc4",
      textSubtle: "#8680a6",
      accent: "#ebbcba",
      accentFg: "#191724",
      userBubble: "#28253a",
      codeText: "#9ccfd8",
      ring: "#c4a7e7",
      success: "#84d6c4",
      warning: "#f6c177",
      danger: "#ff7d9e",
      info: "#c4a7e7",
      terminalBg: "#110f19",
      terminalHeader: "#1b1827",
    },
  }),
  defineTheme({
    id: "gruvbox-dark",
    label: "Gruvbox Dark",
    mode: "dark",
    family: "Classic",
    description: "复古暖炭砂底与明快芥末琥珀",
    keywords: ["gruvbox", "retro", "warm", "暖岩"],
    tokens: {
      bg: "#282828",
      sidebar: "#1d2021",
      surface: "#2f2d2c",
      surfaceSubtle: "#3a3735",
      surfaceHover: "#46423f",
      sidebarActive: "#3f3b38",
      surfaceElevated: "#363331",
      composer: "#302e2c",
      textStrong: "#fbf1c7",
      text: "#ebdbb2",
      textSecondary: "#cbbba0",
      textMuted: "#b2a288",
      textSubtle: "#948570",
      accent: "#fabd2f",
      accentFg: "#1d1a14",
      userBubble: "#383532",
      codeText: "#83a598",
      ring: "#d79921",
      success: "#a8d948",
      warning: "#fabd2f",
      danger: "#ff7366",
      info: "#83a598",
      terminalBg: "#1b1d1e",
      terminalHeader: "#272727",
    },
  }),
  defineTheme({
    id: "everforest-dark",
    label: "Everforest Dark",
    mode: "dark",
    family: "Classic",
    description: "护眼苔原松针灰绿与草本强调色",
    keywords: ["everforest", "forest", "green", "sage", "苔原"],
    tokens: {
      bg: "#293136",
      sidebar: "#22292d",
      surface: "#2f383e",
      surfaceSubtle: "#39434a",
      surfaceHover: "#434f57",
      sidebarActive: "#3d474e",
      surfaceElevated: "#353f46",
      composer: "#30393f",
      textStrong: "#f0e7d0",
      text: "#dfd3b8",
      textSecondary: "#c0b8a4",
      textMuted: "#a9a390",
      textSubtle: "#8c8778",
      accent: "#a7c080",
      accentFg: "#1c221d",
      userBubble: "#374148",
      codeText: "#7fbbb3",
      ring: "#a7c080",
      success: "#8cd674",
      warning: "#dbbc7f",
      danger: "#ff9092",
      info: "#7fbbb3",
      terminalBg: "#1e2428",
      terminalHeader: "#293136",
    },
  }),
  defineTheme({
    id: "solarized-dark",
    label: "Solarized Dark",
    mode: "dark",
    family: "Classic",
    description: "经典精确科学配比深青底色",
    keywords: ["solarized", "teal", "cyan"],
    tokens: {
      bg: "#002b36",
      sidebar: "#00212b",
      surface: "#073642",
      surfaceSubtle: "#10424f",
      surfaceHover: "#1a4f5e",
      sidebarActive: "#134756",
      surfaceElevated: "#0d3e4b",
      composer: "#083844",
      textStrong: "#eef6f6",
      text: "#cde0e2",
      textSecondary: "#a9c2c6",
      textMuted: "#92aeb2",
      textSubtle: "#749297",
      accent: "#2aa198",
      accentFg: "#002224",
      userBubble: "#0f404d",
      codeText: "#58b7e8",
      ring: "#268bd2",
      success: "#8fc12a",
      warning: "#dfad24",
      danger: "#ff7870",
      info: "#58b7e8",
      terminalBg: "#001d24",
      terminalHeader: "#06313c",
    },
  }),
  defineTheme({
    id: "synthwave-84",
    label: "Synthwave '84",
    mode: "dark",
    family: "Classic",
    description: "复古赛博暮紫底色与霓虹粉青点缀",
    keywords: ["synthwave", "84", "neon", "retro", "赛博"],
    tokens: {
      bg: "#262335",
      sidebar: "#1f1c2c",
      surface: "#2d293f",
      surfaceSubtle: "#37324d",
      surfaceHover: "#423c5c",
      sidebarActive: "#3b3652",
      surfaceElevated: "#332e48",
      composer: "#2e2a40",
      textStrong: "#ffffff",
      text: "#ede8f8",
      textSecondary: "#c8c0dc",
      textMuted: "#afa6c8",
      textSubtle: "#9087ab",
      accent: "#ff7edb",
      accentFg: "#1c1226",
      userBubble: "#36304c",
      codeText: "#36f9f6",
      ring: "#ff7edb",
      success: "#72f1b8",
      warning: "#fede5d",
      danger: "#fe7a7a",
      info: "#36f9f6",
      terminalBg: "#1a1726",
      terminalHeader: "#262335",
    },
  }),
  defineTheme({
    id: "studio-neutral-dark",
    label: "Studio Neutral Dark",
    mode: "dark",
    family: "Studio",
    description: "极简纯粹黑白中性暗底（原默认风格）",
    keywords: ["neutral", "obsidian", "mono", "中性灰", "极夜黑"],
    tokens: {
      bg: "#0a0a0a",
      sidebar: "#141414",
      surface: "#151515",
      surfaceSubtle: "#1f1f1f",
      surfaceHover: "#292929",
      sidebarActive: "#262626",
      surfaceElevated: "#1c1c1c",
      composer: "#151515",
      textStrong: "#ffffff",
      text: "#f0f0f0",
      textSecondary: "#b8b8b8",
      textMuted: "#949494",
      textSubtle: "#737373",
      accent: "#e5e5e5",
      accentFg: "#171717",
      userBubble: "#1e1e1e",
      codeText: "#58a6ff",
      ring: "#8a8a8a",
      success: "#4ade80",
      warning: "#eab308",
      danger: "#ff6d70",
      info: "#58a6ff",
      terminalBg: "#080808",
      terminalHeader: "#141414",
    },
  }),

  // === LIGHT (12) ===
  defineTheme({
    id: "studio-quiet-light",
    label: "Light Quiet",
    mode: "light",
    family: "Studio",
    description: "Multica OKLCH 纸感冷白浅底与墨黑主动作（v2 默认浅色）",
    isDefault: true,
    keywords: ["quiet", "light quiet", "studio", "default", "默认", "克制浅色", "multica"],
    tokens: {
      bg: "#efeff0",
      rail: "#efeff0",
      sidebar: "#f8f8f8",
      surface: "#fcfcfc",
      card: "#ffffff",
      surfaceSubtle: "#f3f3f4",
      surfaceHover: "#f2f2f4",
      sidebarActive: "#e5e5e7",
      surfaceElevated: "#ffffff",
      composer: "#fcfcfc",
      input: "#fcfcfc",
      textStrong: "#18181b",
      text: "#252528",
      textSecondary: "#45454d",
      textMuted: "#616169",
      textSubtle: "#7f7f87",
      accent: "#18181b",
      accentText: "#0070e3",
      accentFg: "#fafafa",
      userBubble: "#ececee",
      codeText: "#0070e3",
      ring: "#0070e3",
      success: "#06731e",
      warning: "#924f00",
      danger: "#c70006",
      info: "#005ebf",
      terminalBg: "#0f0f11",
      terminalHeader: "#17171a",
      segmentTrack: "#f3f3f4",
      segmentThumb: "#ffffff",
      borderSubtle: "rgba(0, 0, 0, 0.05)",
      hairline: "rgba(0, 0, 0, 0.06)",
      border: "rgba(0, 0, 0, 0.08)",
      borderStrong: "rgba(0, 0, 0, 0.14)",
    },
  }),
  defineTheme({
    id: "vs-code-light-modern",
    label: "VS Code Light Modern",
    mode: "light",
    family: "VS Code",
    description: "现代 VS Code 默认明快浅色与清晰蓝强调",
    keywords: ["vscode", "light modern", "现代浅色"],
    tokens: {
      bg: "#ffffff",
      sidebar: "#f8f8f8",
      surface: "#ffffff",
      surfaceSubtle: "#f2f2f2",
      surfaceHover: "#e8e8e8",
      sidebarActive: "#eaeaea",
      surfaceElevated: "#ffffff",
      composer: "#f9f9f9",
      textStrong: "#141414",
      text: "#2c2c2c",
      textSecondary: "#4c4c4c",
      textMuted: "#666666",
      textSubtle: "#787878",
      accent: "#005fb8",
      accentFg: "#ffffff",
      userBubble: "#f0f3f7",
      codeText: "#005fb8",
      ring: "#005fb8",
      success: "#147638",
      warning: "#8a5204",
      danger: "#dc2626",
      info: "#005fb8",
      terminalBg: "#181818",
      terminalHeader: "#222222",
    },
  }),
  defineTheme({
    id: "vs-code-light",
    label: "VS Code Light+",
    mode: "light",
    family: "VS Code",
    description: "经典 VS Code Light+ 纯白清爽浅色",
    keywords: ["vscode", "light+", "light plus", "经典浅色"],
    tokens: {
      bg: "#ffffff",
      sidebar: "#f3f3f3",
      surface: "#ffffff",
      surfaceSubtle: "#efefef",
      surfaceHover: "#e4e4e4",
      sidebarActive: "#e6e6e6",
      surfaceElevated: "#ffffff",
      composer: "#f8f8f8",
      textStrong: "#000000",
      text: "#1f1f1f",
      textSecondary: "#454545",
      textMuted: "#646464",
      textSubtle: "#767676",
      accent: "#0066b8",
      accentFg: "#ffffff",
      userBubble: "#eef2f6",
      codeText: "#0066b8",
      ring: "#0066b8",
      success: "#147638",
      warning: "#8a5204",
      danger: "#dc2626",
      info: "#0066b8",
      terminalBg: "#181818",
      terminalHeader: "#222222",
    },
  }),
  defineTheme({
    id: "github-light-default",
    label: "GitHub Light Default",
    mode: "light",
    family: "GitHub",
    description: "GitHub 官方清爽浅灰白底与翠绿主按钮",
    keywords: ["github", "light default"],
    tokens: {
      bg: "#ffffff",
      sidebar: "#f6f8fa",
      surface: "#ffffff",
      surfaceSubtle: "#f3f5f7",
      surfaceHover: "#eaeef2",
      sidebarActive: "#e8edf2",
      surfaceElevated: "#ffffff",
      composer: "#f8fafb",
      textStrong: "#0e1116",
      text: "#1f2328",
      textSecondary: "#48505a",
      textMuted: "#626a73",
      textSubtle: "#767e87",
      accent: "#1f883d",
      accentFg: "#ffffff",
      userBubble: "#eef2f6",
      codeText: "#0969da",
      ring: "#0969da",
      success: "#167a34",
      warning: "#8a5204",
      danger: "#d1242f",
      info: "#0969da",
      terminalBg: "#161b22",
      terminalHeader: "#20262f",
    },
  }),
  defineTheme({
    id: "github-light-high-contrast",
    label: "GitHub Light High Contrast",
    mode: "light",
    family: "GitHub",
    description: "极致清晰的 GitHub 无障碍高对比浅色",
    keywords: ["github", "high contrast", "高对比"],
    tokens: {
      bg: "#ffffff",
      sidebar: "#f4f6f8",
      surface: "#ffffff",
      surfaceSubtle: "#eff2f5",
      surfaceHover: "#e4e9ee",
      sidebarActive: "#e2e7ec",
      surfaceElevated: "#ffffff",
      composer: "#f8f9fb",
      textStrong: "#000000",
      text: "#0e1116",
      textSecondary: "#384049",
      textMuted: "#555d66",
      textSubtle: "#6b737c",
      accent: "#055d20",
      accentFg: "#ffffff",
      userBubble: "#ebf0f5",
      codeText: "#0349b4",
      ring: "#0349b4",
      success: "#0d732a",
      warning: "#744500",
      danger: "#c81928",
      info: "#0349b4",
      terminalBg: "#0a0c10",
      terminalHeader: "#161b22",
      highContrast: true,
    },
  }),
  defineTheme({
    id: "ayu-light",
    label: "Ayu Light",
    mode: "light",
    family: "Ayu",
    description: "干净瓷白浅底配暖橙琥珀点缀",
    keywords: ["ayu", "light", "orange"],
    tokens: {
      bg: "#fcfcfc",
      sidebar: "#f2f3f5",
      surface: "#ffffff",
      surfaceSubtle: "#f0f1f3",
      surfaceHover: "#e6e8eb",
      sidebarActive: "#e7e9ec",
      surfaceElevated: "#ffffff",
      composer: "#f8f9fa",
      textStrong: "#1d2228",
      text: "#323840",
      textSecondary: "#525861",
      textMuted: "#686e78",
      textSubtle: "#7c828c",
      accent: "#a85200",
      accentFg: "#ffffff",
      userBubble: "#f2f0ec",
      codeText: "#1b6ec2",
      ring: "#c26900",
      success: "#157535",
      warning: "#8a5204",
      danger: "#d42626",
      info: "#1b6ec2",
      terminalBg: "#161a22",
      terminalHeader: "#1f2530",
    },
  }),
  defineTheme({
    id: "catppuccin-latte",
    label: "Catppuccin Latte",
    mode: "light",
    family: "Catppuccin",
    description: "拿铁雾白底色配明快宝石蓝",
    keywords: ["catppuccin", "latte", "拿铁"],
    tokens: {
      bg: "#eff1f5",
      sidebar: "#e6e9ef",
      surface: "#f7f8fb",
      surfaceSubtle: "#e6e9ef",
      surfaceHover: "#dce0e8",
      sidebarActive: "#dce0e8",
      surfaceElevated: "#fafbfe",
      composer: "#f4f6fa",
      textStrong: "#1e2030",
      text: "#383b54",
      textSecondary: "#515570",
      textMuted: "#656982",
      textSubtle: "#787c96",
      accent: "#1e66f5",
      accentFg: "#ffffff",
      userBubble: "#e5e9f2",
      codeText: "#1e66f5",
      ring: "#8839ef",
      success: "#187430",
      warning: "#854f02",
      danger: "#cf1938",
      info: "#1e66f5",
      terminalBg: "#1e1e2e",
      terminalHeader: "#28283c",
    },
  }),
  defineTheme({
    id: "one-light",
    label: "One Light",
    mode: "light",
    family: "Classic",
    description: "经典 Atom One Light 柔和浅灰蓝",
    keywords: ["one light", "atom"],
    tokens: {
      bg: "#fafafa",
      sidebar: "#f0f1f4",
      surface: "#ffffff",
      surfaceSubtle: "#eff0f3",
      surfaceHover: "#e5e6eb",
      sidebarActive: "#e6e7ec",
      surfaceElevated: "#ffffff",
      composer: "#f7f8fa",
      textStrong: "#17191f",
      text: "#2d3039",
      textSecondary: "#4e525e",
      textMuted: "#666a78",
      textSubtle: "#797d8c",
      accent: "#2b64d8",
      accentFg: "#ffffff",
      userBubble: "#eef0f6",
      codeText: "#2b64d8",
      ring: "#4078f2",
      success: "#157535",
      warning: "#8a5204",
      danger: "#d42822",
      info: "#2b64d8",
      terminalBg: "#21252b",
      terminalHeader: "#2a2f37",
    },
  }),
  defineTheme({
    id: "rose-pine-dawn",
    label: "Rosé Pine Dawn",
    mode: "light",
    family: "Classic",
    description: "温润晨光宣纸浅底与梅红强调",
    keywords: ["rose pine", "dawn", "warm", "暖纸"],
    tokens: {
      bg: "#faf4ed",
      sidebar: "#f2e9de",
      surface: "#fffaf3",
      surfaceSubtle: "#f0e7dc",
      surfaceHover: "#e6dbce",
      sidebarActive: "#e7dccf",
      surfaceElevated: "#fffcf7",
      composer: "#fcf6ef",
      textStrong: "#28243a",
      text: "#3f3a59",
      textSecondary: "#595375",
      textMuted: "#6e6889",
      textSubtle: "#827c9c",
      accent: "#964060",
      accentFg: "#ffffff",
      userBubble: "#efe5da",
      codeText: "#24667a",
      ring: "#907aa9",
      success: "#147249",
      warning: "#8a4f04",
      danger: "#cc2444",
      info: "#24667a",
      terminalBg: "#191724",
      terminalHeader: "#232033",
    },
  }),
  defineTheme({
    id: "gruvbox-light",
    label: "Gruvbox Light",
    mode: "light",
    family: "Classic",
    description: "复古暖羊皮纸感与陶土赤橙",
    keywords: ["gruvbox", "light", "retro", "amber"],
    tokens: {
      bg: "#fbf1c7",
      sidebar: "#f2e5bc",
      surface: "#fdf6dc",
      surfaceSubtle: "#efe3ba",
      surfaceHover: "#e5d7a8",
      sidebarActive: "#e6d8aa",
      surfaceElevated: "#fef9e7",
      composer: "#faf1ce",
      textStrong: "#1d1b19",
      text: "#322e2b",
      textSecondary: "#504842",
      textMuted: "#665c54",
      textSubtle: "#796e64",
      accent: "#af3a03",
      accentFg: "#fffaf0",
      userBubble: "#efe2b8",
      codeText: "#076678",
      ring: "#b57614",
      success: "#187028",
      warning: "#854f00",
      danger: "#cc1e1a",
      info: "#076678",
      terminalBg: "#282828",
      terminalHeader: "#32302f",
    },
  }),
  defineTheme({
    id: "solarized-light",
    label: "Solarized Light",
    mode: "light",
    family: "Classic",
    description: "柔和护眼奶油纸底与群青强调",
    keywords: ["solarized", "light", "cream", "sage"],
    tokens: {
      bg: "#fdf6e3",
      sidebar: "#eee8d5",
      surface: "#fefaf0",
      surfaceSubtle: "#ede7d3",
      surfaceHover: "#e2dbc5",
      sidebarActive: "#e4ddc7",
      surfaceElevated: "#fffdf5",
      composer: "#fbf5e4",
      textStrong: "#0c2b33",
      text: "#24434b",
      textSecondary: "#446068",
      textMuted: "#58727a",
      textSubtle: "#6d858c",
      accent: "#1b6ca8",
      accentFg: "#ffffff",
      userBubble: "#ece5d0",
      codeText: "#1b6ca8",
      ring: "#268bd2",
      success: "#157030",
      warning: "#825200",
      danger: "#cf2222",
      info: "#1b6ca8",
      terminalBg: "#002b36",
      terminalHeader: "#073642",
    },
  }),
  defineTheme({
    id: "studio-neutral-light",
    label: "Studio Neutral Light",
    mode: "light",
    family: "Studio",
    description: "极简纯粹黑白中性浅底（原默认风格）",
    keywords: ["neutral", "mono", "中性灰", "纯白"],
    tokens: {
      bg: "#ffffff",
      sidebar: "#f5f5f5",
      surface: "#ffffff",
      surfaceSubtle: "#f2f2f2",
      surfaceHover: "#e8e8e8",
      sidebarActive: "#eaeaea",
      surfaceElevated: "#ffffff",
      composer: "#f9f9f9",
      textStrong: "#000000",
      text: "#0a0a0a",
      textSecondary: "#404040",
      textMuted: "#666666",
      textSubtle: "#787878",
      accent: "#171717",
      accentFg: "#fafafa",
      userBubble: "#f0f0f2",
      codeText: "#0969da",
      ring: "#737373",
      success: "#147638",
      warning: "#8a5204",
      danger: "#dc2626",
      info: "#0969da",
      terminalBg: "#141414",
      terminalHeader: "#1c1c1c",
    },
  }),
];

const THEME_BY_ID = new Map<string, StudioThemePreset>(
  STUDIO_THEMES.map((item) => [item.id, item]),
);

const LEGACY_PALETTE_TO_THEME: Record<
  string,
  { dark: StudioThemeId; light: StudioThemeId }
> = {
  neutral: { dark: "vs-code-dark-modern", light: "vs-code-light-modern" },
  warm: { dark: "gruvbox-dark", light: "rose-pine-dawn" },
  obsidian: { dark: "studio-neutral-dark", light: "github-light-high-contrast" },
  slate: { dark: "tokyo-night", light: "catppuccin-latte" },
  sage: { dark: "everforest-dark", light: "solarized-light" },
  amber: { dark: "ayu-dark", light: "gruvbox-light" },
};

export function isStudioThemeId(value: string): value is StudioThemeId {
  return THEME_BY_ID.has(value);
}

export function getStudioTheme(id: StudioThemeId): StudioThemePreset {
  return THEME_BY_ID.get(id) ?? STUDIO_THEMES[0]!;
}

export function mapLegacyPaletteToThemeId(
  legacyPalette: string | null | undefined,
  mode: StudioThemeMode = "dark",
): StudioThemeId {
  if (typeof legacyPalette === "string") {
    const clean = legacyPalette.trim();
    if (isStudioThemeId(clean)) {
      return clean;
    }
    const mapped = LEGACY_PALETTE_TO_THEME[clean];
    if (mapped) {
      return mapped[mode];
    }
  }
  return mode === "light" ? DEFAULT_LIGHT_THEME_ID : DEFAULT_DARK_THEME_ID;
}

export function resolveStudioThemeId(
  value: unknown,
  fallbackMode: StudioThemeMode = "dark",
): StudioThemeId {
  if (typeof value === "string") {
    const clean = value.trim();
    if (isStudioThemeId(clean)) {
      return clean;
    }
    const mapped = LEGACY_PALETTE_TO_THEME[clean];
    if (mapped) {
      return mapped[fallbackMode];
    }
  }
  return DEFAULT_STUDIO_THEME_ID;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace(/^#/, "");
  const full =
    clean.length === 3
      ? clean
          .split("")
          .map((c) => c + c)
          .join("")
      : clean;
  const r = Number.parseInt(full.slice(0, 2), 16);
  const g = Number.parseInt(full.slice(2, 4), 16);
  const b = Number.parseInt(full.slice(4, 6), 16);
  if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
    return `rgba(128, 128, 128, ${alpha})`;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * Generates the complete scoped `--gs-*` CSS variable map for a theme.
 * Border and hairline tokens are intentionally ultra-subtle for the flat UI system.
 */
export function buildThemeCssVariables(
  theme: StudioThemePreset,
): Record<string, string> {
  const t = theme.tokens;
  const isDark = theme.mode === "dark";
  const hc = Boolean(t.highContrast);

  const rail = t.rail ?? t.bg;
  const card = t.card ?? t.surfaceElevated;
  const input = t.input ?? t.composer;
  const accentText = t.accentText ?? t.accent;
  const segmentTrack = t.segmentTrack ?? t.surfaceSubtle;
  const segmentThumb = t.segmentThumb ?? t.surfaceElevated;
  const diffMix = isDark ? 13 : theme.id === "studio-quiet-light" ? 12 : 9;
  const diffGutterMix = isDark ? 20 : theme.id === "studio-quiet-light" ? 18 : 15;

  const borderSubtle =
    t.borderSubtle ??
    (isDark
      ? hc
        ? "rgba(255, 255, 255, 0.06)"
        : "rgba(255, 255, 255, 0.025)"
      : hc
        ? "rgba(0, 0, 0, 0.06)"
        : "rgba(0, 0, 0, 0.025)");
  const hairline =
    t.hairline ??
    (isDark
      ? hc
        ? "rgba(255, 255, 255, 0.09)"
        : "rgba(255, 255, 255, 0.04)"
      : hc
        ? "rgba(0, 0, 0, 0.1)"
        : "rgba(0, 0, 0, 0.045)");
  const border =
    t.border ??
    (isDark
      ? hc
        ? "rgba(255, 255, 255, 0.14)"
        : "rgba(255, 255, 255, 0.055)"
      : hc
        ? "rgba(0, 0, 0, 0.16)"
        : "rgba(0, 0, 0, 0.065)");
  const borderStrong =
    t.borderStrong ??
    (isDark
      ? hc
        ? "rgba(255, 255, 255, 0.24)"
        : "rgba(255, 255, 255, 0.12)"
      : hc
        ? "rgba(0, 0, 0, 0.28)"
        : "rgba(0, 0, 0, 0.13)");
  const glassBorder = isDark
    ? hc
      ? "rgba(255, 255, 255, 0.16)"
      : "rgba(255, 255, 255, 0.07)"
    : hc
      ? "rgba(0, 0, 0, 0.18)"
      : "rgba(0, 0, 0, 0.08)";

  const isQuietLight = theme.id === "studio-quiet-light";
  const isQuietDark = theme.id === "studio-quiet-dark";
  const multicaVars: Record<string, string> = isQuietLight
    ? {
        "--app-shell": "oklch(0.952 0.002 286.375)",
        "--sidebar": "oklch(0.978 0.001 286.375)",
        "--page-canvas": "oklch(0.992 0 0)",
        "--surface": "oklch(1 0 0)",
        "--surface-raised": "oklch(1 0 0)",
        "--surface-hover": "oklch(0.962 0.002 286.375)",
        "--surface-selected": "oklch(0.945 0.002 286.375)",
        "--sidebar-accent": "oklch(0.922 0.003 286.375)",
        "--sidebar-accent-foreground": "oklch(0.23 0.005 285.823)",
        "--muted-fill": "oklch(0.964 0.001 286.375)",
        "--board-column-bg": "color-mix(in oklab, var(--muted-fill) 55%, transparent)",
        "--foreground": "oklch(0.265 0.005 285.823)",
        "--muted-foreground": "oklch(0.495 0.012 285.938)",
        "--faint-foreground": "oklch(0.598 0.012 285.938)",
        "--border": "oklch(0 0 0 / 6%)",
        "--surface-border": "oklch(0 0 0 / 8%)",
        "--sidebar-border": "oklch(0 0 0 / 6.5%)",
        "--input-border": "oklch(0 0 0 / 10%)",
        "--page-border": "color-mix(in oklab, var(--surface-border), var(--foreground) 2%)",
        "--primary": "oklch(0.21 0.006 285.885)",
        "--primary-foreground": "oklch(0.985 0 0)",
        "--brand": "oklch(0.5608 0.1945 256.41)",
        "--success": "oklch(0.485 0.15 145)",
        "--warning": "oklch(0.495 0.145 72)",
        "--status-in-progress": "oklch(0.79 0.165 80)",
        "--info": "oklch(0.485 0.18 250)",
        "--destructive": "oklch(0.515 0.22 27.325)",
        "--category": "oklch(0.485 0.22 293)",
        "--priority-high": "oklch(0.68 0.18 50)",
        "--brand-soft": "color-mix(in oklab, var(--brand) 11%, transparent)",
        "--success-soft": "color-mix(in oklab, var(--success) 11%, transparent)",
        "--warning-soft": "color-mix(in oklab, var(--warning) 12%, transparent)",
        "--info-soft": "color-mix(in oklab, var(--info) 11%, transparent)",
        "--destructive-soft": "color-mix(in oklab, var(--destructive) 11%, transparent)",
        "--category-soft": "color-mix(in oklab, var(--category) 11%, transparent)",
        "--priority-high-soft": "color-mix(in oklab, var(--priority-high) 12%, transparent)",
        "--page-shadow": "0 1px 3px rgb(15 23 42 / 0.04), 0 1px 1px rgb(15 23 42 / 0.02)",
        "--surface-shadow": "0 1px 2px rgb(15 23 42 / 0.04), 0 1px 1px rgb(15 23 42 / 0.03)",
        "--menu-shadow": "0 8px 24px rgb(15 23 42 / 0.08), 0 2px 6px rgb(15 23 42 / 0.05)",
        "--floating-shadow": "0 20px 50px -12px rgb(15 23 42 / 0.14), 0 4px 14px -2px rgb(15 23 42 / 0.06)",
      }
    : isQuietDark
      ? {
          "--app-shell": "oklch(0.135 0.005 285.823)",
          "--sidebar": "oklch(0.154 0.005 285.823)",
          "--page-canvas": "oklch(0.168 0.005 285.823)",
          "--surface": "oklch(0.205 0.006 285.885)",
          "--surface-raised": "oklch(0.248 0.007 285.885)",
          "--surface-hover": "oklch(0.286 0.006 286.033)",
          "--surface-selected": "oklch(0.308 0.006 286.033)",
          "--sidebar-accent": "oklch(0.286 0.006 286.033)",
          "--sidebar-accent-foreground": "oklch(0.96 0.004 286)",
          "--muted-fill": "oklch(0.286 0.006 286.033)",
          "--board-column-bg": "color-mix(in oklab, var(--muted-fill) 26%, transparent)",
          "--foreground": "oklch(0.945 0.004 286)",
          "--muted-foreground": "oklch(0.705 0.015 286.067)",
          "--faint-foreground": "oklch(0.60 0.015 286.067)",
          "--border": "oklch(1 0 0 / 6%)",
          "--surface-border": "oklch(1 0 0 / 8%)",
          "--sidebar-border": "oklch(1 0 0 / 7%)",
          "--input-border": "oklch(1 0 0 / 12%)",
          "--page-border": "color-mix(in oklab, var(--surface-border), var(--foreground) 2%)",
          "--primary": "oklch(0.92 0.004 286.32)",
          "--primary-foreground": "oklch(0.21 0.006 285.885)",
          "--brand": "oklch(0.65 0.16 255)",
          "--success": "oklch(0.72 0.15 145)",
          "--warning": "oklch(0.79 0.145 78)",
          "--status-in-progress": "oklch(0.79 0.145 78)",
          "--info": "oklch(0.74 0.16 250)",
          "--destructive": "oklch(0.73 0.18 22.216)",
          "--category": "oklch(0.76 0.17 293)",
          "--priority-high": "oklch(0.72 0.17 50)",
          "--brand-soft": "color-mix(in oklab, var(--brand) 18%, transparent)",
          "--success-soft": "color-mix(in oklab, var(--success) 16%, transparent)",
          "--warning-soft": "color-mix(in oklab, var(--warning) 17%, transparent)",
          "--info-soft": "color-mix(in oklab, var(--info) 17%, transparent)",
          "--destructive-soft": "color-mix(in oklab, var(--destructive) 17%, transparent)",
          "--category-soft": "color-mix(in oklab, var(--category) 17%, transparent)",
          "--priority-high-soft": "color-mix(in oklab, var(--priority-high) 17%, transparent)",
          "--page-shadow": "0 1px 2px rgb(0 0 0 / 0.34)",
          "--surface-shadow": "0 1px 2px rgb(0 0 0 / 0.26)",
          "--menu-shadow": "0 12px 32px -4px rgb(0 0 0 / 0.54), 0 4px 10px -2px rgb(0 0 0 / 0.32)",
          "--floating-shadow": "inset 0 1px 0 0 oklch(1 0 0 / 8%), 0 28px 64px -10px rgb(0 0 0 / 0.72), 0 8px 22px -4px rgb(0 0 0 / 0.44)",
        }
      : {
          "--app-shell": rail,
          "--sidebar": t.sidebar,
          "--page-canvas": t.bg,
          "--surface": t.surface,
          "--surface-raised": t.surfaceElevated,
          "--surface-hover": t.surfaceHover,
          "--surface-selected": t.sidebarActive,
          "--sidebar-accent": t.sidebarActive,
          "--sidebar-accent-foreground": t.textStrong,
          "--muted-fill": t.surfaceSubtle,
          "--board-column-bg": hexToRgba(t.surfaceSubtle, isDark ? 0.55 : 0.7),
          "--foreground": t.text,
          "--muted-foreground": t.textMuted,
          "--faint-foreground": t.textSubtle,
          "--border": hairline,
          "--surface-border": border,
          "--sidebar-border": hairline,
          "--input-border": borderStrong,
          "--page-border": border,
          "--primary": t.accent,
          "--primary-foreground": t.accentFg,
          "--brand": accentText,
          "--success": t.success,
          "--warning": t.warning,
          "--status-in-progress": t.warning,
          "--info": t.info,
          "--destructive": t.danger,
          "--category": t.ring,
          "--priority-high": t.warning,
          "--brand-soft": hexToRgba(accentText, isDark ? 0.16 : 0.11),
          "--success-soft": hexToRgba(t.success, isDark ? 0.16 : 0.11),
          "--warning-soft": hexToRgba(t.warning, isDark ? 0.17 : 0.12),
          "--info-soft": hexToRgba(t.info, isDark ? 0.17 : 0.11),
          "--destructive-soft": hexToRgba(t.danger, isDark ? 0.17 : 0.11),
          "--category-soft": hexToRgba(t.ring, isDark ? 0.17 : 0.11),
          "--priority-high-soft": hexToRgba(t.warning, isDark ? 0.17 : 0.12),
          "--page-shadow": isDark
            ? "0 1px 2px rgb(0 0 0 / 0.34)"
            : "0 1px 3px rgb(15 23 42 / 0.04), 0 1px 1px rgb(15 23 42 / 0.02)",
          "--surface-shadow": isDark
            ? "0 1px 2px rgb(0 0 0 / 0.26)"
            : "0 1px 2px rgb(15 23 42 / 0.04), 0 1px 1px rgb(15 23 42 / 0.03)",
          "--menu-shadow": isDark
            ? "0 12px 32px -4px rgb(0 0 0 / 0.54), 0 4px 10px -2px rgb(0 0 0 / 0.32)"
            : "0 8px 24px rgb(15 23 42 / 0.08), 0 2px 6px rgb(15 23 42 / 0.05)",
          "--floating-shadow": isDark
            ? "0 20px 56px rgba(0, 0, 0, 0.56)"
            : "0 20px 50px -12px rgb(15 23 42 / 0.14), 0 4px 14px -2px rgb(15 23 42 / 0.06)",
        };

  return {
    ...multicaVars,
    "--gs-bg": t.bg,
    "--gs-rail": rail,
    "--gs-sidebar": t.sidebar,
    "--gs-shell-frame": t.sidebar,
    "--gs-surface": t.surface,
    "--gs-card": card,
    "--gs-surface-subtle": t.surfaceSubtle,
    "--gs-surface-hover": t.surfaceHover,
    "--gs-sidebar-active": t.sidebarActive,
    "--gs-surface-elevated": t.surfaceElevated,
    "--gs-composer": t.composer,
    "--gs-input": input,
    "--gs-segment-track": segmentTrack,
    "--gs-segment-thumb": segmentThumb,
    "--gs-border-subtle": borderSubtle,
    "--gs-hairline": hairline,
    "--gs-border": border,
    "--gs-border-strong": borderStrong,
    "--gs-glass-border": glassBorder,
    "--gs-text-strong": t.textStrong,
    "--gs-text": t.text,
    "--gs-text-primary": t.text,
    "--gs-text-secondary": t.textSecondary,
    "--gs-text-muted": t.textMuted,
    "--gs-text-subtle": t.textSubtle,
    "--gs-accent": t.accent,
    "--gs-accent-text": accentText,
    "--gs-accent-fg": t.accentFg,
    "--gs-accent-soft": hexToRgba(t.text, isDark ? 0.075 : 0.055),
    "--gs-user-bubble": t.userBubble,
    "--gs-user-bubble-text": t.text,
    "--gs-code-bg": hexToRgba(t.codeText, isDark ? 0.12 : 0.08),
    "--gs-code-border": hexToRgba(t.codeText, isDark ? 0.2 : 0.15),
    "--gs-code-text": t.codeText,
    "--gs-ring": t.ring,
    "--gs-success": t.success,
    "--gs-success-soft": hexToRgba(t.success, isDark ? 0.12 : 0.09),
    "--gs-success-border": hexToRgba(t.success, isDark ? 0.24 : 0.22),
    "--gs-warning": t.warning,
    "--gs-warning-soft": hexToRgba(t.warning, isDark ? 0.12 : 0.09),
    "--gs-warning-border": hexToRgba(t.warning, isDark ? 0.24 : 0.22),
    "--gs-danger": t.danger,
    "--gs-danger-soft": hexToRgba(t.danger, isDark ? 0.13 : 0.085),
    "--gs-danger-border": hexToRgba(t.danger, isDark ? 0.25 : 0.22),
    "--gs-info": t.info,
    "--gs-info-soft": hexToRgba(t.info, isDark ? 0.12 : 0.085),
    "--gs-info-border": hexToRgba(t.info, isDark ? 0.24 : 0.22),
    "--gs-diff-add-bg": `color-mix(in srgb, var(--gs-success) ${diffMix}%, var(--gs-surface))`,
    "--gs-diff-add-gutter-bg": `color-mix(in srgb, var(--gs-success) ${diffGutterMix}%, var(--gs-surface))`,
    "--gs-diff-del-bg": `color-mix(in srgb, var(--gs-danger) ${diffMix}%, var(--gs-surface))`,
    "--gs-diff-del-gutter-bg": `color-mix(in srgb, var(--gs-danger) ${diffGutterMix}%, var(--gs-surface))`,
    "--gs-terminal-bg": t.terminalBg,
    "--gs-terminal-header": t.terminalHeader,
    "--gs-terminal-border": "rgba(255, 255, 255, 0.06)",
    "--gs-terminal-text": "#f0f0f0",
    "--gs-terminal-muted": "#9c9c9c",
    "--gs-topbar-bg": t.bg,
    "--gs-tabbar-bg": t.surface,
    "--gs-glass-bg": t.surface,
    "--gs-glass-popover": t.surfaceElevated,
    "--gs-glass-surface": t.surface,
    "--gs-glass-modal": t.surfaceElevated,
    "--gs-glass-composer": t.composer,
    "--gs-shadow-popover": isDark
      ? "0 12px 32px rgba(0, 0, 0, 0.42)"
      : "0 2px 6px rgba(0, 0, 0, 0.05), 0 12px 28px rgba(0, 0, 0, 0.09)",
    "--gs-shadow-floating": isDark
      ? "0 12px 32px rgba(0, 0, 0, 0.42)"
      : "0 2px 6px rgba(0, 0, 0, 0.05), 0 12px 28px rgba(0, 0, 0, 0.09)",
    "--gs-shadow-ambient": isDark
      ? "0 12px 32px rgba(0, 0, 0, 0.42)"
      : "0 2px 6px rgba(0, 0, 0, 0.04), 0 10px 26px rgba(0, 0, 0, 0.08)",
    "--gs-scrim": isDark ? "rgba(0, 0, 0, 0.56)" : "rgba(0, 0, 0, 0.36)",
  };
}

/**
 * Returns CSS custom properties for swatch previews so TSX components remain
 * strictly free of hardcoded hex colors.
 */
export function getThemeSwatchStyle(theme: StudioThemePreset): CSSProperties {
  return {
    "--gs-swatch-bg": theme.swatches.bg,
    "--gs-swatch-sidebar": theme.swatches.sidebar,
    "--gs-swatch-surface": theme.swatches.surface,
    "--gs-swatch-accent": theme.swatches.accent,
  } as CSSProperties;
}
