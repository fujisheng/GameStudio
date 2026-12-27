import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import {
  ALLOWED_USER_AVATAR_MIME_TYPES,
  DEFAULT_STUDIO_BOT_AVATAR_PRESET_ID,
  DEFAULT_STUDIO_HUMAN_AVATAR_PRESET_ID,
  USER_AVATAR_MAX_BYTES,
  type AvatarToneId,
  type StudioAvatarRoleKey,
  type V3AvatarPresetId,
} from "@gamestudio/protocol";
import {
  STUDIO_AVATAR_PRESETS,
  STUDIO_AVATAR_ROLES,
  getV3AvatarPreset,
  resolveAvatarTone,
  type AvatarPresetDefinition,
} from "../../../lib/v3/avatar-presets";
import { Button, IconButton } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
import { PresetAvatar } from "./PresetAvatar";

const SHORT_ROLE_TAB_LABELS: Readonly<Record<StudioAvatarRoleKey, string>> = {
  producer: "制作人",
  designer: "策划",
  engineer: "程序",
  art2d: "2D原画",
  art3d: "3D建模",
  vfx: "特效TA",
  audio: "音频",
  qa: "QA",
  ops: "发行运营",
};

export interface AvatarPickerValue {
  presetId: string | null | undefined;
  tone?: AvatarToneId | null;
  imageUrl?: string | null;
}

export interface AvatarPickerModalProps {
  open?: boolean;
  subjectKind: "human" | "bot";
  subjectName?: string;
  value: AvatarPickerValue;
  onChange: (next: { presetId: V3AvatarPresetId; tone: AvatarToneId }) => void | Promise<void>;
  onUpload?: (file: File) => void | Promise<void>;
  onReset?: () => void | Promise<void>;
  onClose?: () => void;
  /** @deprecated All 36 Style A occupational avatars are unified for both humans and bots. */
  restrictToSubjectKind?: boolean;
  busy?: boolean;
  error?: string | null;
  status?: string | null;
  title?: string;
}

export function AvatarPickerModal({
  open = true,
  subjectKind,
  subjectName,
  value,
  onChange,
  onUpload,
  onReset,
  onClose,
  busy = false,
  error = null,
  status = null,
  title = "选择头像",
}: AvatarPickerModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const initialPreset = getV3AvatarPreset(value.presetId, subjectKind);
  const initialTone = resolveAvatarTone(initialPreset, value.tone);

  const [draftPresetId, setDraftPresetId] = useState<V3AvatarPresetId>(initialPreset.id);
  const [draftTone, setDraftTone] = useState<AvatarToneId>(initialTone);
  const [roleFilter, setRoleFilter] = useState<"all" | StudioAvatarRoleKey>("all");
  const [showCustomPreview, setShowCustomPreview] = useState(Boolean(value.imageUrl));
  const [localError, setLocalError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const preset = getV3AvatarPreset(value.presetId, subjectKind);
    setDraftPresetId(preset.id);
    setDraftTone(resolveAvatarTone(preset, value.tone));
    setRoleFilter("all");
    setShowCustomPreview(Boolean(value.imageUrl));
    setLocalError(null);
  }, [open, subjectKind, value.presetId, value.tone, value.imageUrl]);

  useEffect(() => {
    if (!open || !onClose) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented) {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  const visiblePresets = useMemo(
    () =>
      roleFilter === "all"
        ? STUDIO_AVATAR_PRESETS
        : STUDIO_AVATAR_PRESETS.filter((p) => p.roleKey === roleFilter),
    [roleFilter],
  );

  if (!open) return null;

  const activePreset = getV3AvatarPreset(draftPresetId, subjectKind);
  const previewImageUrl = showCustomPreview ? (value.imageUrl ?? null) : null;
  const displayedError = localError ?? error;

  const handleSelectPreset = (preset: AvatarPresetDefinition) => {
    if (busy) return;
    setLocalError(null);
    setShowCustomPreview(false);
    setDraftPresetId(preset.id);
    setDraftTone(preset.defaultTone);
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy) return;

    if (file.size > USER_AVATAR_MAX_BYTES) {
      setLocalError("头像图片不能超过 2MB");
      return;
    }
    if (
      !(ALLOWED_USER_AVATAR_MIME_TYPES as readonly string[]).includes(file.type)
    ) {
      setLocalError("仅支持 PNG、JPEG 或 WEBP 格式图片");
      return;
    }

    setLocalError(null);
    void onUpload?.(file);
  };

  const handleReset = () => {
    if (busy) return;
    const defaultId =
      subjectKind === "bot"
        ? DEFAULT_STUDIO_BOT_AVATAR_PRESET_ID
        : DEFAULT_STUDIO_HUMAN_AVATAR_PRESET_ID;
    const defaultPreset = getV3AvatarPreset(defaultId, subjectKind);
    setLocalError(null);
    setShowCustomPreview(false);
    setDraftPresetId(defaultPreset.id);
    setDraftTone(defaultPreset.defaultTone);
    void onReset?.();
  };

  const handleApply = () => {
    if (busy) return;
    setLocalError(null);
    void onChange({ presetId: activePreset.id, tone: draftTone });
  };

  return (
    <Dialog
      open={open}
      onClose={() => onClose?.()}
      ariaLabel={title}
      size="xl"
      testId="avatar-picker-modal"
      hideCloseButton
      bodyClassName="flex min-h-0 flex-1 flex-col !p-0"
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-4 gs-hairline-b px-4 py-3 md:px-5 md:py-3">
        <div className="min-w-0 space-y-0.5">
          <h2 className="text-[16px] font-semibold leading-snug text-[var(--foreground,var(--gs-text))]">
            {title}
          </h2>
          <p className="text-[11px] leading-relaxed text-[var(--muted-foreground,var(--gs-text-muted))]">
            36 款风格 A 统一职业头像（人类与机器人通用 · 正圆形），支持自定义上传与重置
          </p>
        </div>
        <IconButton
          icon="close"
          label="关闭头像选择器"
          testId="avatar-picker-modal-close"
          data-overlay-close="true"
          onClick={() => onClose?.()}
        />
      </div>

      {/* Body — sized so all 6 rows of 36 avatars + labels fit cleanly above the fold at 1440×900 */}
      <div
        data-testid="avatar-picker-body"
        className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-[204px_minmax(0,1fr)] md:gap-5 md:px-5 md:py-4"
      >
        {/* Left preview column */}
        <div className="flex flex-col items-center self-start rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-elevated))] px-4 py-5 text-center md:sticky md:top-0">
          <div className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
            当前预览
          </div>
          <div className="mt-3.5">
            <PresetAvatar
              presetId={activePreset.id}
              tone={draftTone}
              kind={subjectKind}
              size={88}
              imageUrl={previewImageUrl}
              active
              alt={subjectName || activePreset.name}
              testId="avatar-modal-preview"
            />
          </div>
          <div className="mt-3.5 text-[13px] font-semibold text-[var(--foreground,var(--gs-text))]">
            {previewImageUrl ? "自定义头像" : activePreset.name}
          </div>
          <div className="mt-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            {previewImageUrl ? "已上传图片 · 正圆形" : `${activePreset.roleLabel} · 全员通用`}
          </div>
          {subjectName ? (
            <div className="mt-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
              应用对象：{subjectName}
            </div>
          ) : null}

          <div className="my-4 w-full gs-hairline-t" />

          <input
            ref={inputRef}
            type="file"
            data-testid="avatar-modal-upload-input"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleFileChange}
            className="hidden"
          />
          <Button
            variant="secondary"
            size="lg"
            fullWidth
            disabled={busy}
            testId="avatar-modal-upload-button"
            onClick={() => inputRef.current?.click()}
          >
            上传自定义图片…
          </Button>
          <div className="mt-2 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            支持 PNG / JPEG / WebP，≤ 2MB
          </div>

          <Button
            variant="ghost"
            size="md"
            fullWidth
            disabled={busy}
            testId="avatar-modal-reset-button"
            className="mt-2.5"
            onClick={handleReset}
          >
            恢复默认头像
          </Button>

          <div className="mt-4 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            9 大职业 × 4 款 · 人类与机器人共享
          </div>
        </div>

        {/* Right unified grid with single-row restrained occupational filter */}
        <div className="flex min-w-0 flex-col gap-2.5">
          <div
            role="tablist"
            aria-label="按职业筛选头像"
            data-testid="avatar-role-filter"
            className="flex flex-wrap items-center gap-0.5 gs-hairline-b pb-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected={roleFilter === "all"}
              data-testid="avatar-role-filter-all"
              onClick={() => setRoleFilter("all")}
              className={`h-[24px] shrink-0 whitespace-nowrap rounded-[6px] border-0 px-2 text-[11px] transition-colors ${
                roleFilter === "all"
                  ? "bg-[var(--surface-selected,var(--gs-surface-hover))] font-semibold text-[var(--foreground,var(--gs-text))] ring-1 ring-inset ring-[var(--border-strong,var(--gs-border))]"
                  : "bg-transparent font-normal text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
              }`}
            >
              全部 (36)
            </button>
            {STUDIO_AVATAR_ROLES.map((role) => {
              const active = roleFilter === role.key;
              return (
                <button
                  key={role.key}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  title={role.label}
                  data-testid={`avatar-role-filter-${role.key}`}
                  onClick={() => setRoleFilter(role.key)}
                  className={`h-[24px] shrink-0 whitespace-nowrap rounded-[6px] border-0 px-2 text-[11px] transition-colors ${
                    active
                      ? "bg-[var(--surface-selected,var(--gs-surface-hover))] font-semibold text-[var(--foreground,var(--gs-text))] ring-1 ring-inset ring-[var(--border-strong,var(--gs-border))]"
                      : "bg-transparent font-normal text-[var(--muted-foreground,var(--gs-text-muted))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))] hover:text-[var(--foreground,var(--gs-text))]"
                  }`}
                >
                  {SHORT_ROLE_TAB_LABELS[role.key]}
                </button>
              );
            })}
          </div>

          <div
            data-testid="avatar-grid-unified"
            className="grid grid-cols-4 gap-1.5 sm:grid-cols-6 sm:gap-2"
          >
            {visiblePresets.map((preset) => {
              const isSelected = !previewImageUrl && activePreset.id === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`avatar-modal-preset-${preset.id}`}
                  aria-pressed={isSelected}
                  aria-label={`选择头像：${preset.name}（${preset.roleLabel}）`}
                  title={`${preset.name} · ${preset.roleLabel}`}
                  disabled={busy}
                  onClick={() => handleSelectPreset(preset)}
                  className={`flex h-[74px] w-full flex-col items-stretch justify-center gap-1 overflow-hidden rounded-[8px] border-0 px-1 transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                    isSelected
                      ? "bg-[var(--surface-selected,var(--gs-surface-hover))] ring-1 ring-inset ring-[var(--brand,var(--gs-accent))]"
                      : "bg-[var(--muted-fill,var(--gs-surface-elevated))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
                  }`}
                >
                  <span className="flex w-full flex-col items-center justify-center gap-1 overflow-hidden">
                    <PresetAvatar
                      presetId={preset.id}
                      kind={subjectKind}
                      size={42}
                      active={isSelected}
                      alt={preset.name}
                    />
                    <span
                      className={`max-w-full truncate text-[11px] leading-none ${
                        isSelected
                          ? "font-semibold text-[var(--foreground,var(--gs-text))]"
                          : "font-normal text-[var(--muted-foreground,var(--gs-text-secondary))]"
                      }`}
                    >
                      {preset.name}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>

          {displayedError ? (
            <div
              role="alert"
              data-testid="avatar-modal-error"
              className="text-[11px] font-medium gs-status-text-danger"
            >
              {displayedError}
            </div>
          ) : null}
          {status && !displayedError ? (
            <div
              role="status"
              data-testid="avatar-modal-status"
              className="text-[11px] font-medium gs-status-text-success"
            >
              {status}
            </div>
          ) : null}
        </div>
      </div>

      {/* Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 gs-hairline-t px-4 py-2.5 md:gap-3 md:px-5 md:py-3">
        <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
          {previewImageUrl
            ? "已选中：自定义图片 · 切换后立即同步至侧栏、会话、看板与移动端"
            : `已选中：${activePreset.name}（${activePreset.roleLabel}）· 切换后立即同步至侧栏、会话、看板与移动端`}
        </div>
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="lg"
            disabled={busy}
            testId="avatar-modal-cancel-button"
            onClick={() => onClose?.()}
          >
            取消
          </Button>
          <Button
            variant="primary"
            size="lg"
            disabled={busy}
            testId="avatar-modal-apply-button"
            onClick={handleApply}
          >
            应用头像
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
