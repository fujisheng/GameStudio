export type StudioPaletteId =
  | "neutral"
  | "warm"
  | "obsidian"
  | "slate"
  | "sage"
  | "amber";

export const DEFAULT_STUDIO_PALETTE: StudioPaletteId = "neutral";

export interface StudioPaletteSwatches {
  bg: string;
  sidebar: string;
  surface: string;
  accent: string;
}

export interface StudioPalettePreset {
  id: StudioPaletteId;
  name: string;
  description: string;
  isDefault?: boolean;
  swatches: {
    dark: StudioPaletteSwatches;
    light: StudioPaletteSwatches;
  };
}

export const STUDIO_PALETTES: readonly StudioPalettePreset[] = [
  {
    id: "neutral",
    name: "中性灰",
    description: "石墨深炭画布与纯粹中性层次",
    isDefault: true,
    swatches: {
      dark: {
        bg: "#181818",
        sidebar: "#212121",
        surface: "#242424",
        accent: "#ececec",
      },
      light: {
        bg: "#fafafa",
        sidebar: "#f2f2f2",
        surface: "#ffffff",
        accent: "#181818",
      },
    },
  },
  {
    id: "warm",
    name: "暖岩灰",
    description: "温润柔和馆藏砂岩纸感",
    swatches: {
      dark: {
        bg: "#161412",
        sidebar: "#100f0d",
        surface: "#1f1c19",
        accent: "#ede7df",
      },
      light: {
        bg: "#f7f5f0",
        sidebar: "#eeebe4",
        surface: "#fffefb",
        accent: "#292524",
      },
    },
  },
  {
    id: "obsidian",
    name: "极夜黑",
    description: "高定纯净对比沉浸聚焦",
    swatches: {
      dark: {
        bg: "#09090b",
        sidebar: "#040405",
        surface: "#121215",
        accent: "#ffffff",
      },
      light: {
        bg: "#ffffff",
        sidebar: "#f5f5f7",
        surface: "#ffffff",
        accent: "#09090b",
      },
    },
  },
  {
    id: "slate",
    name: "静谧蓝灰",
    description: "北欧克制沉稳靛蓝工作台",
    swatches: {
      dark: {
        bg: "#10141d",
        sidebar: "#0b0e15",
        surface: "#171c28",
        accent: "#7da6ff",
      },
      light: {
        bg: "#f4f6fb",
        sidebar: "#eaedf5",
        surface: "#ffffff",
        accent: "#2949d6",
      },
    },
  },
  {
    id: "sage",
    name: "苔原绿灰",
    description: "自然低饱和松针雅致绿灰",
    swatches: {
      dark: {
        bg: "#111614",
        sidebar: "#0c100e",
        surface: "#181e1b",
        accent: "#6ee7b7",
      },
      light: {
        bg: "#f3f6f4",
        sidebar: "#e9efeb",
        surface: "#ffffff",
        accent: "#1b684e",
      },
    },
  },
  {
    id: "amber",
    name: "琥珀砂灰",
    description: "深炭胡桃底配暖琥珀点缀",
    swatches: {
      dark: {
        bg: "#161411",
        sidebar: "#100e0c",
        surface: "#1e1b18",
        accent: "#f5b841",
      },
      light: {
        bg: "#f9f7f2",
        sidebar: "#f0ebe1",
        surface: "#fffefb",
        accent: "#a84a08",
      },
    },
  },
];

export function isStudioPaletteId(value: string): value is StudioPaletteId {
  return STUDIO_PALETTES.some((item) => item.id === value);
}

export function getStudioPalette(id: StudioPaletteId): StudioPalettePreset {
  return (
    STUDIO_PALETTES.find((item) => item.id === id) ?? STUDIO_PALETTES[0]!
  );
}
