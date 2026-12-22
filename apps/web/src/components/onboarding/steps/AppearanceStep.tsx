import { useEffect, useState } from "react";
import {
  OUTPUT_LANGUAGE_META,
  normalizeOutputLanguage,
  type OutputLanguage,
} from "@gamestudio/protocol";
import { api } from "../../../lib/api";
import { useStudio } from "../../../lib/store";
import { ThemePickerSection } from "../../settings/ThemePickerSection";
import { StudioSelect } from "../../ui/StudioSelect";
import type { OnboardingStepProps } from "../types";

export function AppearanceStep({ onPatchSummary }: OnboardingStepProps) {
  const {
    studioThemeId,
    setStudioTheme,
    toggleTheme,
    resetStudioTheme,
    studioSettings,
    setStudioSettingsSnapshot,
    can,
  } = useStudio();

  const canManage = can("governance_manage");
  const currentLanguage: OutputLanguage = normalizeOutputLanguage(
    studioSettings?.outputLanguage,
  );
  const [savingLang, setSavingLang] = useState(false);
  const [langError, setLangError] = useState<string | null>(null);

  useEffect(() => {
    onPatchSummary({ themeId: studioThemeId });
  }, [onPatchSummary, studioThemeId]);

  const handleSelectTheme = (nextThemeId: typeof studioThemeId) => {
    setStudioTheme(nextThemeId);
  };

  const handleToggleMode = () => {
    toggleTheme();
  };

  const handleResetTheme = () => {
    resetStudioTheme();
  };

  const handleSelectLanguage = async (nextLangRaw: string) => {
    const nextLang = normalizeOutputLanguage(nextLangRaw);
    onPatchSummary({ outputLanguage: nextLang });
    if (!canManage || typeof api.updateStudioSettings !== "function") {
      return;
    }
    setSavingLang(true);
    setLangError(null);
    try {
      const res = await api.updateStudioSettings({ outputLanguage: nextLang });
      if (res?.settings) {
        setStudioSettingsSnapshot(res.settings);
      }
    } catch (err) {
      setLangError(err instanceof Error ? err.message : "保存输出语言失败");
    } finally {
      setSavingLang(false);
    }
  };

  return (
    <div data-testid="onboarding-step-appearance" className="space-y-4">
      <ThemePickerSection
        studioThemeId={studioThemeId}
        onSelectTheme={handleSelectTheme}
        onToggleMode={handleToggleMode}
        onResetTheme={handleResetTheme}
      />

      <div className="gs-settings-list">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-x-4 gap-y-2.5 px-4 py-3 text-xs min-w-0">
          <div className="min-w-0 flex-1">
            <div className="font-medium text-[var(--gs-text)]">
              Agent 输出语言
            </div>
            <div className="mt-0.5 text-[11px] gs-text-muted leading-snug">
              统一约束总控、后台 Worker 与评审回复语言，可随时在设置中修改
            </div>
          </div>
          <div className="w-full sm:w-[220px] max-w-full min-w-0">
            <StudioSelect
              testId="onboarding-language-select"
              ariaLabel="Agent 输出语言"
              value={currentLanguage}
              disabled={!canManage || savingLang}
              onChange={(val) => void handleSelectLanguage(val)}
              options={OUTPUT_LANGUAGE_META.map((item) => ({
                value: item.id,
                label: item.label,
                hint: item.hint,
              }))}
            />
          </div>
        </div>
      </div>

      {langError && (
        <div className="text-[11px] gs-status-text-danger font-medium">
          {langError}
        </div>
      )}
    </div>
  );
}
