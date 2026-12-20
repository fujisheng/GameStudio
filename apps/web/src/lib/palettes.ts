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
    description: "极简纯净中性层次与卡片框架",
    isDefault: true,
    swatches: {
      dark: {
        bg: "#0a0a0a",
        sidebar: "#171717",
        surface: "#141414",
        accent: "#e5e5e5",
      },
      light: {
        bg: "#ffffff",
        sidebar: "#f5f5f5",
        surface: "#ffffff",
        accent: "#171717",
      },
    },
  },
  {
    id: "warm",
    name: "暖岩灰",
    description: "温润柔和馆藏砂岩纸感",
    swatches: {
      dark: {
        bg: "#110f0d",
        sidebar: "#1c1916",
        surface: "#191613",
        accent: "#ede7df",
      },
      light: {
        bg: "#fffefb",
        sidebar: "#f4f1ea",
        surface: "#fffefb",
        accent: "#1c1917",
      },
    },
  },
  {
    id: "obsidian",
    name: "极夜黑",
    description: "高定纯净对比沉浸聚焦",
    swatches: {
      dark: {
        bg: "#050507",
        sidebar: "#111114",
        surface: "#0e0e12",
        accent: "#ffffff",
      },
      light: {
        bg: "#ffffff",
        sidebar: "#f3f3f6",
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
        bg: "#0c1018",
        sidebar: "#151b26",
        surface: "#131823",
        accent: "#7da6ff",
      },
      light: {
        bg: "#fbfcfe",
        sidebar: "#eef1f7",
        surface: "#ffffff",
        accent: "#2563eb",
      },
    },
  },
  {
    id: "sage",
    name: "苔原绿灰",
    description: "自然低饱和松针雅致绿灰",
    swatches: {
      dark: {
        bg: "#0c110f",
        sidebar: "#151c18",
        surface: "#131a16",
        accent: "#6ee7b7",
      },
      light: {
        bg: "#fbfdfb",
        sidebar: "#edf2ee",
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
        bg: "#110f0c",
        sidebar: "#1c1814",
        surface: "#191612",
        accent: "#f5b841",
      },
      light: {
        bg: "#fffdfa",
        sidebar: "#f3eee4",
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
