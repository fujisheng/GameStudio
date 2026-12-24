import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { createPortal } from "react-dom";
import {
  ALLOWED_USER_AVATAR_MIME_TYPES,
  DEFAULT_V3_BOT_AVATAR_PRESET_ID,
  DEFAULT_V3_HUMAN_AVATAR_PRESET_ID,
  USER_AVATAR_MAX_BYTES,
  type AvatarToneId,
  type V3AvatarPresetId,
} from "@gamestudio/protocol";
import {
  AVATAR_TONE_META,
  V3_BOT_AVATAR_PRESETS,
  V3_HUMAN_AVATAR_PRESETS,
  getAvatarToneMeta,
  getV3AvatarPreset,
  resolveAvatarTone,
  type AvatarPresetDefinition,
} from "../../../lib/v3/avatar-presets";
import { useBackOverlay } from "../../../lib/back-overlay-registry";
import { PresetAvatar } from "./PresetAvatar";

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
  restrictToSubjectKind = false,
  busy = false,
  error = null,
  status = null,
  title = "选择头像预设",
}: AvatarPickerModalProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const initialPreset = getV3AvatarPreset(value.presetId, subjectKind);
  const initialTone = resolveAvatarTone(initialPreset, value.tone);

  const [draftPresetId, setDraftPresetId] = useState<V3AvatarPresetId>(initialPreset.id);
  const [draftTone, setDraftTone] = useState<AvatarToneId>(initialTone);
  const [toneTouched, setToneTouched] = useState(false);
  const [showCustomPreview, setShowCustomPreview] = useState(Boolean(value.imageUrl));
  const [localError, setLocalError] = useState<string | null>(null);
  useBackOverlay(open && Boolean(onClose), () => onClose?.(), "avatar-picker-modal");

  useEffect(() => {
    if (!open) return;
    const preset = getV3AvatarPreset(value.presetId, subjectKind);
    setDraftPresetId(preset.id);
    setDraftTone(resolveAvatarTone(preset, value.tone));
    setToneTouched(false);
    setShowCustomPreview(Boolean(value.imageUrl));
    setLocalError(null);
  }, [open, subjectKind, value.presetId, value.tone, value.imageUrl]);

  useEffect(() => {
    if (!open || !onClose) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const activePreset = getV3AvatarPreset(draftPresetId, subjectKind);
  const activeToneMeta = getAvatarToneMeta(draftTone);
  const previewImageUrl = showCustomPreview ? (value.imageUrl ?? null) : null;
  const displayedError = localError ?? error;

  const handleSelectPreset = (preset: AvatarPresetDefinition) => {
    if (busy) return;
    if (restrictToSubjectKind && preset.kind !== subjectKind) return;
    setLocalError(null);
    setShowCustomPreview(false);
    setDraftPresetId(preset.id);
    if (!toneTouched) {
      setDraftTone(preset.defaultTone);
    }
  };

  const handleSelectTone = (tone: AvatarToneId) => {
    if (busy) return;
    setLocalError(null);
    setShowCustomPreview(false);
    setToneTouched(true);
    setDraftTone(tone);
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
        ? DEFAULT_V3_BOT_AVATAR_PRESET_ID
        : DEFAULT_V3_HUMAN_AVATAR_PRESET_ID;
    const defaultPreset = getV3AvatarPreset(defaultId, subjectKind);
    setLocalError(null);
    setShowCustomPreview(false);
    setDraftPresetId(defaultPreset.id);
    setDraftTone(defaultPreset.defaultTone);
    setToneTouched(false);
    void onReset?.();
  };

  const handleApply = () => {
    if (busy) return;
    setLocalError(null);
    void onChange({ presetId: activePreset.id, tone: draftTone });
  };

  const renderPresetTile = (preset: AvatarPresetDefinition) => {
    const isSelected = !previewImageUrl && activePreset.id === preset.id;
    const isDisabled =
      busy || (restrictToSubjectKind && preset.kind !== subjectKind);
    return (
      <button
        key={preset.id}
        type="button"
        data-testid={`avatar-modal-preset-${preset.id}`}
        aria-pressed={isSelected}
        aria-label={`选择预设：${preset.name}`}
        title={
          restrictToSubjectKind && preset.kind !== subjectKind
            ? `${preset.name}（仅适用于${preset.kind === "bot" ? "Bot" : "人类"}成员）`
            : preset.name
        }
        disabled={isDisabled}
        onClick={() => handleSelectPreset(preset)}
        className={`flex h-[84px] w-full flex-col items-stretch justify-center overflow-hidden rounded-[9px] border px-2 transition disabled:cursor-not-allowed disabled:opacity-45 ${
          isSelected
            ? "border-[var(--gs-accent)] bg-[var(--gs-sidebar-active,var(--gs-surface-hover))]"
            : "border-[var(--gs-hairline,var(--gs-border))] bg-[var(--gs-card,var(--gs-surface-elevated))] hover:bg-[var(--gs-surface-hover)]"
        }`}
      >
        <span className="flex min-w-0 flex-col items-center gap-2">
          <PresetAvatar
            presetId={preset.id}
            tone={isSelected ? draftTone : preset.defaultTone}
            size={44}
            active={isSelected}
            alt={preset.name}
          />
          <span
            className={`text-[9.6px] leading-none truncate max-w-full ${
              isSelected
                ? "font-semibold text-[var(--gs-text)]"
                : "font-normal text-[var(--gs-text-secondary)]"
            }`}
          >
            {preset.name}
          </span>
        </span>
      </button>
    );
  };

  const modalNode = (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center p-0 md:items-center md:p-4"
      style={{
        backgroundColor: "color-mix(in srgb, var(--gs-bg) 72%, transparent)",
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose?.();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        data-testid="avatar-picker-modal"
        className="flex max-h-[88dvh] w-full flex-col overflow-hidden rounded-t-[20px] rounded-b-none border border-[var(--gs-border-strong,var(--gs-border))] bg-[var(--gs-sidebar)] pb-[env(safe-area-inset-bottom,0px)] text-[var(--gs-text)] md:max-h-[calc(100vh-32px)] md:w-[min(820px,calc(100vw-32px))] md:rounded-[12px] md:pb-0"
      >
        <div
          aria-hidden="true"
          className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-[var(--gs-border-strong)] md:hidden"
        />
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--gs-hairline,var(--gs-border))] px-4 py-3 md:px-6 md:py-4">
          <div className="min-w-0 space-y-1">
            <h2 className="text-[16.5px] font-semibold leading-snug text-[var(--gs-text)]">
              {title}
            </h2>
            <p className="text-[10.4px] leading-relaxed text-[var(--gs-text-muted)]">
              告别单字缩写 · 24 款极简克制几何头像（Bot 方圆角 / 人类正圆），支持自定义上传与重置
            </p>
          </div>
          <button
            type="button"
            data-testid="avatar-picker-modal-close"
            aria-label="关闭头像选择器"
            onClick={() => onClose?.()}
            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[18px] leading-none text-[var(--gs-text-muted)] transition hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)]"
          >
            ×
          </button>
        </div>

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-[210px_minmax(0,1fr)] md:gap-6 md:p-6">
          {/* Left preview column */}
          <div className="flex flex-col items-center rounded-[10px] border border-[var(--gs-hairline,var(--gs-border))] bg-[var(--gs-card,var(--gs-surface-elevated))] px-5 py-6 text-center">
            <div className="text-[10.6px] font-medium text-[var(--gs-text-muted)]">
              当前预览
            </div>
            <div className="mt-4">
              <PresetAvatar
                presetId={activePreset.id}
                tone={draftTone}
                kind={activePreset.kind}
                size={88}
                imageUrl={previewImageUrl}
                active
                alt={subjectName || activePreset.name}
                testId="avatar-modal-preview"
              />
            </div>
            <div className="mt-4 text-[11.4px] font-semibold text-[var(--gs-text)]">
              {previewImageUrl
                ? "自定义头像"
                : `${activePreset.name}（${
                    activePreset.kind === "bot" ? "Bot · 方圆角" : "人类 · 正圆"
                  }）`}
            </div>
            {subjectName ? (
              <div className="mt-1 text-[9.8px] text-[var(--gs-text-muted)]">
                应用对象：{subjectName}
              </div>
            ) : null}

            <div className="my-5 w-full border-t border-[var(--gs-hairline,var(--gs-border))]" />

            <div className="w-full space-y-2.5 text-left">
              <div className="text-[9.8px] font-medium text-[var(--gs-text-muted)]">
                底色基调（低饱和中性）
              </div>
              <div
                data-testid="avatar-tone-palette"
                className="grid grid-cols-3 gap-2"
              >
                {AVATAR_TONE_META.map((tone) => {
                  const isActive = !previewImageUrl && draftTone === tone.id;
                  return (
                    <button
                      key={tone.id}
                      type="button"
                      data-testid={`avatar-tone-${tone.id}`}
                      aria-pressed={isActive}
                      aria-label={`底色基调：${tone.label}`}
                      title={tone.label}
                      disabled={busy}
                      onClick={() => handleSelectTone(tone.id)}
                      style={{
                        backgroundColor: `var(--gs-avatar-${tone.id}-bg, var(--gs-surface-elevated))`,
                        borderColor: isActive
                          ? `var(--gs-avatar-${tone.id}-mid, var(--gs-accent))`
                          : "var(--gs-border)",
                      }}
                      className="flex h-7 items-center justify-center rounded-[6px] border text-[9.2px] font-medium text-[var(--gs-text-secondary)] transition hover:text-[var(--gs-text)] disabled:opacity-50"
                    >
                      {tone.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="my-5 w-full border-t border-[var(--gs-hairline,var(--gs-border))]" />

            <input
              ref={inputRef}
              type="file"
              data-testid="avatar-modal-upload-input"
              accept="image/png,image/jpeg,image/webp"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              data-testid="avatar-modal-upload-button"
              disabled={busy}
              onClick={() => inputRef.current?.click()}
              className="flex h-9 w-full items-center justify-center rounded-[7px] border border-[var(--gs-border)] bg-[var(--gs-surface-elevated,var(--gs-surface-subtle))] text-[10.6px] font-medium text-[var(--gs-text)] transition hover:bg-[var(--gs-surface-hover)] disabled:opacity-50"
            >
              上传自定义图片…
            </button>
            <div className="mt-2.5 text-[9.2px] text-[var(--gs-text-subtle)]">
              支持 PNG / JPEG / WebP，≤ 2MB
            </div>

            <button
              type="button"
              data-testid="avatar-modal-reset-button"
              disabled={busy}
              onClick={handleReset}
              className="mt-4 flex h-8 w-full items-center justify-center rounded-[7px] border border-[var(--gs-hairline,var(--gs-border))] bg-transparent text-[10.2px] font-medium text-[var(--gs-text-muted)] transition hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)] disabled:opacity-50"
            >
              恢复默认头像
            </button>

            <div className="mt-auto pt-4 text-[9.2px] text-[var(--gs-text-subtle)]">
              Bot 统一圆角方形，人类统一正圆
            </div>
          </div>

          {/* Right preset grids */}
          <div className="min-w-0 space-y-5">
            <section className="space-y-3">
              <div className="text-[11.4px] font-semibold text-[var(--gs-text)]">
                Bot 预设（12 款 · 圆角方形）
              </div>
              <div
                data-testid="avatar-grid-bot"
                className="grid grid-cols-4 gap-2 sm:grid-cols-6 sm:gap-2.5"
              >
                {V3_BOT_AVATAR_PRESETS.map(renderPresetTile)}
              </div>
            </section>

            <div className="border-t border-[var(--gs-hairline,var(--gs-border))]" />

            <section className="space-y-3">
              <div className="text-[11.4px] font-semibold text-[var(--gs-text)]">
                人类成员预设（12 款 · 正圆形）
              </div>
              <div
                data-testid="avatar-grid-human"
                className="grid grid-cols-4 gap-2 sm:grid-cols-6 sm:gap-2.5"
              >
                {V3_HUMAN_AVATAR_PRESETS.map(renderPresetTile)}
              </div>
            </section>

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
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-[var(--gs-hairline,var(--gs-border))] px-4 py-3 md:gap-3 md:px-6 md:py-4">
          <div className="text-[10px] text-[var(--gs-text-muted)]">
            {previewImageUrl
              ? "已选中：自定义图片 · 切换后立即同步至侧栏、群聊、看板与移动端"
              : `已选中：${activePreset.name}（${activeToneMeta.label} · ${
                  activePreset.kind === "bot" ? "Bot" : "人类"
                }）· 切换后立即同步至侧栏、群聊、看板与移动端`}
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              data-testid="avatar-modal-cancel-button"
              disabled={busy}
              onClick={() => onClose?.()}
              className="inline-flex h-[34px] items-center justify-center rounded-[7px] border border-[var(--gs-border)] bg-[var(--gs-surface-elevated,var(--gs-surface-subtle))] px-5 text-[11px] font-medium text-[var(--gs-text-secondary)] transition hover:bg-[var(--gs-surface-hover)] hover:text-[var(--gs-text)] disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="button"
              data-testid="avatar-modal-apply-button"
              disabled={busy}
              onClick={handleApply}
              className="inline-flex h-[34px] items-center justify-center rounded-[7px] bg-[var(--gs-accent)] px-5 text-[11px] font-semibold text-[var(--gs-accent-fg)] transition hover:opacity-95 disabled:opacity-50"
            >
              应用头像
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== "undefined"
    ? createPortal(modalNode, document.body)
    : modalNode;
}
