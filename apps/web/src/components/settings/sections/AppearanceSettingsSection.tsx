import { useCallback, useEffect, useState } from "react";
import { loadRuntimeSystemFonts, type CatalogFontEntry } from "../../../lib/font-catalog";
import type { SettingsSectionComponentProps } from "../../../lib/settings-catalog";
import { useStudio } from "../../../lib/store";
import {
  CHAT_FONT_SIZE_OPTIONS,
  CHAT_LINE_HEIGHT_OPTIONS,
  CODE_FONT_SIZE_OPTIONS,
  CODE_LINE_HEIGHT_OPTIONS,
  DEFAULT_CHAT_FONT_FAMILY,
  DEFAULT_CODE_FONT_FAMILY,
  DEFAULT_STUDIO_TYPOGRAPHY,
  DEFAULT_UI_FONT_FAMILY,
  UI_FONT_SIZE_OPTIONS,
  applyStudioTypographyAttributes,
  isDefaultStudioTypography,
  normalizeStudioTypography,
  type ChatLineHeightId,
  type CodeLineHeightId,
  type StudioTypographySettings,
  type UiFontSizeId,
} from "../../../lib/typography";
import { Button } from "../../ui/Button";
import { StudioSelect } from "../../ui/StudioSelect";
import { FontPickerSelect } from "../FontPickerSelect";
import { NumberOptionSelect, SettingsSection } from "../SettingsControls";
import { ThemePickerSection } from "../ThemePickerSection";

export function AppearanceSettingsSection({
  highlightedAnchor,
}: SettingsSectionComponentProps) {
  const {
    toggleTheme,
    studioThemeId,
    setStudioTheme,
    resetStudioTheme,
    typography: studioTypography,
    setTypography: studioSetTypography,
    resetTypography: studioResetTypography,
  } = useStudio();

  const [fallbackTypography, setFallbackTypography] =
    useState<StudioTypographySettings>(() => ({ ...DEFAULT_STUDIO_TYPOGRAPHY }));
  const typography = studioTypography ?? fallbackTypography;
  const setTypography = useCallback(
    (patch: Partial<StudioTypographySettings>) => {
      if (studioSetTypography) {
        studioSetTypography(patch);
      } else {
        setFallbackTypography((prev) =>
          normalizeStudioTypography({ ...prev, ...patch }),
        );
      }
    },
    [studioSetTypography],
  );
  const resetTypography = useCallback(() => {
    if (studioResetTypography) {
      studioResetTypography();
    } else {
      setFallbackTypography({ ...DEFAULT_STUDIO_TYPOGRAPHY });
    }
  }, [studioResetTypography]);

  useEffect(() => {
    if (!studioTypography && typeof document !== "undefined") {
      applyStudioTypographyAttributes(document.documentElement, typography);
    }
  }, [studioTypography, typography]);

  const [systemFonts, setSystemFonts] = useState<CatalogFontEntry[]>([]);
  const [loadingSystemFonts, setLoadingSystemFonts] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadingSystemFonts(true);
    void loadRuntimeSystemFonts()
      .then((list) => {
        if (active) setSystemFonts(list);
      })
      .finally(() => {
        if (active) setLoadingSystemFonts(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <>
      <ThemePickerSection
        studioThemeId={studioThemeId}
        onSelectTheme={setStudioTheme}
        onToggleMode={toggleTheme}
        onResetTheme={resetStudioTheme}
        highlighted={highlightedAnchor === "settings-appearance-section"}
      />

      <SettingsSection
        id="settings-typography-section"
        testId="settings-typography-card"
        title="字体与排版"
        highlighted={highlightedAnchor === "settings-typography-section"}
        right={
          <Button
            variant="ghost"
            size="sm"
            leadingIcon="retry"
            testId="settings-typography-reset-button"
            onClick={resetTypography}
            disabled={isDefaultStudioTypography(typography)}
          >
            恢复默认
          </Button>
        }
      >
        <div
          data-testid="settings-row-ui-font"
          className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-x-4 gap-y-2.5 px-3.5 py-2.5 sm:px-4 sm:py-3 text-xs min-w-0"
        >
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text))]">
              界面字体
            </div>
            <div className="mt-0.5 text-[12px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              导航与按钮
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2 min-w-0 w-full sm:w-auto">
            <FontPickerSelect
              testId="settings-ui-font-select"
              ariaLabel="界面字体"
              domain="ui"
              value={typography.uiFont}
              defaultFontFamily={DEFAULT_UI_FONT_FAMILY}
              systemFonts={systemFonts}
              loadingSystemFonts={loadingSystemFonts}
              onChange={(nextFamily) => setTypography({ uiFont: nextFamily })}
              className="w-full sm:w-[216px] max-w-full min-w-0"
            />
            <StudioSelect
              testId="settings-ui-font-size-select"
              ariaLabel="界面字号"
              value={typography.uiFontSize}
              onChange={(next) => setTypography({ uiFontSize: next as UiFontSizeId })}
              options={UI_FONT_SIZE_OPTIONS.map((o) => ({
                value: o.value,
                label: o.label,
              }))}
              tabularNums
              className="flex-1 sm:flex-none sm:w-[116px] max-w-full min-w-0"
            />
          </div>
        </div>

        <div
          data-testid="settings-row-chat-font"
          className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-x-4 gap-y-2.5 px-3.5 py-2.5 sm:px-4 sm:py-3 text-xs min-w-0"
        >
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text))]">
              对话字体
            </div>
            <div className="mt-0.5 text-[12px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              对话与输入框
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2 min-w-0 w-full sm:w-auto">
            <FontPickerSelect
              testId="settings-chat-font-select"
              ariaLabel="对话字体"
              domain="chat"
              value={typography.chatFont}
              defaultFontFamily={DEFAULT_CHAT_FONT_FAMILY}
              systemFonts={systemFonts}
              loadingSystemFonts={loadingSystemFonts}
              onChange={(nextFamily) => setTypography({ chatFont: nextFamily })}
              className="w-full sm:w-[216px] max-w-full min-w-0"
            />
            <NumberOptionSelect
              testId="settings-chat-font-size-select"
              ariaLabel="对话字号"
              value={typography.chatFontSize}
              onChange={(next) => setTypography({ chatFontSize: next })}
              options={CHAT_FONT_SIZE_OPTIONS}
              className="flex-1 sm:flex-none sm:w-[116px] max-w-full min-w-0"
            />
            <StudioSelect
              testId="settings-chat-line-height-select"
              ariaLabel="对话行高"
              value={typography.chatLineHeight}
              onChange={(next) =>
                setTypography({ chatLineHeight: next as ChatLineHeightId })
              }
              options={CHAT_LINE_HEIGHT_OPTIONS.map((o) => ({
                value: o.value,
                label: o.label,
              }))}
              tabularNums
              className="flex-1 sm:flex-none sm:w-[112px] max-w-full min-w-0"
            />
          </div>
        </div>

        <div
          data-testid="settings-row-code-font"
          className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-x-4 gap-y-2.5 px-3.5 py-2.5 sm:px-4 sm:py-3 text-xs min-w-0"
        >
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium leading-[18px] text-[var(--foreground,var(--gs-text))]">
              代码字体
            </div>
            <div className="mt-0.5 text-[12px] leading-[16px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              代码与 Diff
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2 min-w-0 w-full sm:w-auto">
            <FontPickerSelect
              testId="settings-code-font-select"
              ariaLabel="代码字体"
              domain="code"
              value={typography.codeFont}
              defaultFontFamily={DEFAULT_CODE_FONT_FAMILY}
              systemFonts={systemFonts}
              loadingSystemFonts={loadingSystemFonts}
              onChange={(nextFamily) => setTypography({ codeFont: nextFamily })}
              className="w-full sm:w-[216px] max-w-full min-w-0"
            />
            <NumberOptionSelect
              testId="settings-code-font-size-select"
              ariaLabel="代码字号"
              value={typography.codeFontSize}
              onChange={(next) => setTypography({ codeFontSize: next })}
              options={CODE_FONT_SIZE_OPTIONS}
              className="flex-1 sm:flex-none sm:w-[116px] max-w-full min-w-0"
            />
            <StudioSelect
              testId="settings-code-line-height-select"
              ariaLabel="代码行高"
              value={typography.codeLineHeight}
              onChange={(next) =>
                setTypography({ codeLineHeight: next as CodeLineHeightId })
              }
              options={CODE_LINE_HEIGHT_OPTIONS.map((o) => ({
                value: o.value,
                label: o.label,
              }))}
              tabularNums
              className="flex-1 sm:flex-none sm:w-[112px] max-w-full min-w-0"
            />
          </div>
        </div>

        <div
          data-testid="settings-typography-preview"
          className="bg-[var(--gs-surface-subtle)]/35 px-4 py-3 space-y-2.5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] gs-text-muted">
            <span className="font-medium text-[var(--gs-text-secondary)]">
              实时排版预览
            </span>
            <span className="truncate tabular-nums">
              {typography.uiFont} · {typography.chatFont} · {typography.codeFont}
            </span>
          </div>

          <div
            data-testid="typography-preview-ui"
            className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-[var(--gs-text-strong)] truncate">
                界面控件与导航文案
              </span>
              <span className="text-[11px] gs-text-muted">UI · 常规</span>
            </div>
            <span className="text-[11px] gs-text-muted tabular-nums shrink-0">
              60 FPS · 14.2ms
            </span>
          </div>

          <div
            data-testid="typography-preview-chat"
            className="gs-chat-prose pt-1.5 text-[var(--gs-text)]"
          >
            GameStudio 中英文混排预览：支持{" "}
            <code className="rounded-[5px] bg-[var(--gs-surface-subtle)] px-1.5 py-[1px] font-mono text-[0.89em] text-[var(--gs-text-strong)]">
              chatFont
            </code>{" "}
            独立字号与代码等宽展示。
          </div>

          <div
            data-testid="typography-preview-code"
            className="gs-keep-dark gs-terminal overflow-hidden rounded-[10px] gs-ring-hairline"
          >
            <pre className="gs-code-block-pre font-mono whitespace-pre-wrap break-words px-3 py-2 text-[var(--gs-terminal-text)]">
              <code>
                {"const speed = clamp(v, 0, 480);\n// 0O 1lI !== === -> =>"}
              </code>
            </pre>
          </div>
        </div>
      </SettingsSection>
    </>
  );
}
