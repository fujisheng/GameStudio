import { useEffect, useState } from "react";
import type { OrgTemplate } from "@gamestudio/protocol";
import { api } from "../../lib/api";
import { useStudio } from "../../lib/store";
import { AvatarPicker } from "../AvatarPicker";
import { StudioSelect } from "../ui/StudioSelect";
import {
  ensureBuiltinOnboardingSlotsLoaded,
  getOnboardingSlot,
  registerOnboardingSlot,
} from "./slot-helpers";
export { ensureBuiltinOnboardingSlotsLoaded };
import type { OnboardingSlotProps } from "./types";

function OnboardingAvatarSlot(_props: OnboardingSlotProps) {
  const { user, setUser } = useStudio();
  if (!user) return null;
  return (
    <AvatarPicker
      user={user}
      onUserUpdated={(updated) => setUser?.(updated)}
      compact
    />
  );
}

const FALLBACK_ORG_TEMPLATE_OPTIONS = [
  {
    value: "starter-solo",
    label: "Solo：Owner + 1 总控 Bot（默认）",
  },
  {
    value: "starter-blank",
    label: "空白：仅 Owner",
  },
];

function OnboardingOrgTemplateSlot({ disabled }: OnboardingSlotProps) {
  const { studioSettings, setStudioSettingsSnapshot, can } = useStudio();
  const canManage = can?.("governance_manage") !== false;
  const [templates, setTemplates] = useState<OrgTemplate[]>([]);
  const [selectedSlug, setSelectedSlug] = useState(
    () =>
      studioSettings?.orgSettings?.defaultNewProjectOrgTemplateSlug ||
      "starter-solo",
  );
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const serverSlug =
      studioSettings?.orgSettings?.defaultNewProjectOrgTemplateSlug;
    if (serverSlug) {
      setSelectedSlug(serverSlug);
    }
  }, [studioSettings?.orgSettings?.defaultNewProjectOrgTemplateSlug]);

  useEffect(() => {
    if (typeof api.listOrgTemplates !== "function") return;
    let cancelled = false;
    void api
      .listOrgTemplates()
      .then((res) => {
        if (!cancelled && Array.isArray(res?.templates)) {
          setTemplates(res.templates);
        }
      })
      .catch(() => {
        // Keep static Solo/Blank fallback options
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const options =
    templates.length > 0
      ? templates.map((ot) => ({
          value: ot.slug,
          label:
            ot.slug === "starter-solo" ? `${ot.name}（默认）` : ot.name,
        }))
      : FALLBACK_ORG_TEMPLATE_OPTIONS;

  const handleChange = async (nextSlug: string) => {
    setSelectedSlug(nextSlug);
    if (!canManage || typeof api.updateStudioSettings !== "function") return;
    setSaving(true);
    try {
      const res = await api.updateStudioSettings({
        orgSettings: {
          defaultNewProjectOrgTemplateSlug: nextSlug,
        },
      });
      if (res?.settings) {
        setStudioSettingsSnapshot?.(res.settings);
      }
    } catch {
      // Keep selection visually responsive; Settings remains authoritative
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      data-testid="onboarding-org-template-picker"
      className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 rounded-xl bg-[var(--gs-surface-subtle)] px-4 py-3"
    >
      <div className="min-w-0 space-y-0.5">
        <div className="text-xs font-semibold text-[var(--gs-text)]">
          默认项目团队预设
        </div>
        <div className="text-[11px] gs-text-muted leading-snug">
          默认以 Solo 独立创作模式开启；后续可在项目「团队」与「设置」中随时调整。
        </div>
      </div>
      <StudioSelect
        ariaLabel="默认项目团队预设"
        testId="onboarding-org-template-select"
        size="sm"
        value={selectedSlug}
        disabled={Boolean(disabled) || saving || !canManage}
        onChange={(next) => void handleChange(next)}
        options={options}
        className="w-full sm:w-[220px] shrink-0"
      />
    </div>
  );
}

/**
 * Registers built-in onboarding extension slots idempotently when absent,
 * preserving caller/test overrides registered earlier.
 */
export function ensureBuiltinOnboardingSlotsRegistered(): void {
  if (!getOnboardingSlot("account.avatar")) {
    registerOnboardingSlot("account.avatar", OnboardingAvatarSlot);
  }
  if (!getOnboardingSlot("project.orgTemplate")) {
    registerOnboardingSlot("project.orgTemplate", OnboardingOrgTemplateSlot);
  }
}
