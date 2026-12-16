import type Database from "better-sqlite3";
import {
  DEFAULT_OUTPUT_LANGUAGE,
  normalizeOutputLanguage,
  type OutputLanguage,
} from "@gamestudio/protocol";

/** 从 studio_settings 读取全局输出语言配置，兼容未迁移表结构并返回规范化值 */
export function readStudioOutputLanguage(db: Database.Database): OutputLanguage {
  try {
    const row = db
      .prepare("SELECT output_language FROM studio_settings WHERE id = 'default'")
      .get() as { output_language?: unknown } | undefined;
    return normalizeOutputLanguage(row?.output_language);
  } catch {
    return DEFAULT_OUTPUT_LANGUAGE;
  }
}
