import { z } from "zod";

export const SystemFontEntrySchema = z.object({
  family: z.string().min(1).max(160),
  monospace: z.boolean(),
});

export type SystemFontEntry = z.infer<typeof SystemFontEntrySchema>;

export const SystemFontsSourceSchema = z.enum(["os_native", "fallback"]);

export type SystemFontsSource = z.infer<typeof SystemFontsSourceSchema>;

export const SystemFontsResponseSchema = z.object({
  platform: z.string().min(1),
  source: SystemFontsSourceSchema,
  fonts: z.array(SystemFontEntrySchema),
  cachedAt: z.number().int(),
});

export type SystemFontsResponse = z.infer<typeof SystemFontsResponseSchema>;
