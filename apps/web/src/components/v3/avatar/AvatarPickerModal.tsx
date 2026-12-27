import { useEffect, useRef, useState, type ChangeEvent } from "react";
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
import { Button, IconButton } from "../../ui/Button";
import { Dialog } from "../../ui/Dialog";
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
      if (event.key === "Escape" && !event.defaultPrevented) {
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
  const showBotSection = !restrictToSubjectKind || subjectKind === "bot";
  const showHumanSection = !restrictToSubjectKind || subjectKind === "human";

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
        className={`flex h-[84px] w-full flex-col items-stretch justify-center overflow-hidden rounded-[8px] border-0 px-2 transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
          isSelected
            ? "bg-[var(--surface-selected,var(--gs-surface-hover))]"
            : "bg-[var(--muted-fill,var(--gs-surface-elevated))] hover:bg-[var(--surface-hover,var(--gs-surface-hover))]"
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
            className={`text-[11px] leading-none truncate max-w-full ${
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
        <div className="flex items-start justify-between gap-4 gs-hairline-b px-4 py-3 md:px-6 md:py-4">
          <div className="min-w-0 space-y-1">
            <h2 className="text-[16px] font-semibold leading-snug text-[var(--foreground,var(--gs-text))]">
              {title}
            </h2>
            <p className="text-[11px] leading-relaxed text-[var(--muted-foreground,var(--gs-text-muted))]">
              {restrictToSubjectKind
                ? subjectKind === "bot"
                  ? "12 款 Bot 极简几何头像（圆角方形），支持 6 种中性底色与自定义上传"
                  : "12 款人类极简几何头像（正圆形），支持 6 种中性底色与自定义上传"
                : "告别单字缩写 · 24 款极简克制几何头像（Bot 方圆角 / 人类正圆），支持自定义上传与重置"}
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

        {/* Body */}
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-4 overflow-y-auto p-4 md:grid-cols-[210px_minmax(0,1fr)] md:gap-6 md:p-6">
          {/* Left preview column */}
          <div className="flex flex-col items-center rounded-[10px] bg-[var(--muted-fill,var(--gs-surface-elevated))] px-5 py-6 text-center">
            <div className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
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
            <div className="mt-4 text-[12px] font-semibold text-[var(--foreground,var(--gs-text))]">
              {previewImageUrl
                ? "自定义头像"
                : `${activePreset.name}（${
                    activePreset.kind === "bot" ? "Bot · 方圆角" : "人类 · 正圆"
                  }）`}
            </div>
            {subjectName ? (
              <div className="mt-1 text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
                应用对象：{subjectName}
              </div>
            ) : null}

            <div className="my-5 w-full gs-hairline-t" />

            <div className="w-full space-y-2.5 text-left">
              <div className="text-[11px] font-medium text-[var(--muted-foreground,var(--gs-text-muted))]">
                底色基调（低饱和中性）
              </div>
              <div
                data-testid="avatar-tone-palette"
                className="grid grid-cols-3 gap-1.5"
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
                        backgroundColor: `var(--gs-avatar-${tone.id}-bg, var(--surface-hover))`,
                      }}
                      className={`flex h-[28px] items-center justify-center rounded-[6px] border-0 text-[11px] transition-opacity disabled:opacity-50 ${
                        isActive
                          ? "font-semibold text-[var(--foreground,var(--gs-text))] ring-2 ring-[var(--brand,var(--gs-accent))]"
                          : "font-medium text-[var(--muted-foreground,var(--gs-text-secondary))] hover:opacity-85"
                      }`}
                    >
                      {tone.shortLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="my-5 w-full gs-hairline-t" />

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
            <div className="mt-2.5 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
              支持 PNG / JPEG / WebP，≤ 2MB
            </div>

            <Button
              variant="ghost"
              size="md"
              fullWidth
              disabled={busy}
              testId="avatar-modal-reset-button"
              className="mt-3"
              onClick={handleReset}
            >
              恢复默认头像
            </Button>

            <div className="mt-auto pt-4 text-[11px] text-[var(--faint-foreground,var(--gs-text-subtle))]">
              Bot 统一圆角方形，人类统一正圆
            </div>
          </div>

          {/* Right preset grids */}
          <div className="min-w-0 space-y-5">
            {showBotSection && (
              <section className="space-y-3">
                <div className="text-[12px] font-semibold text-[var(--foreground,var(--gs-text))]">
                  Bot 预设（12 款 · 圆角方形）
                </div>
                <div
                  data-testid="avatar-grid-bot"
                  className="grid grid-cols-4 gap-2 sm:grid-cols-6 sm:gap-2.5"
                >
                  {V3_BOT_AVATAR_PRESETS.map(renderPresetTile)}
                </div>
              </section>
            )}

            {showBotSection && showHumanSection && <div className="gs-hairline-t" />}

            {showHumanSection && (
              <section className="space-y-3">
                <div className="text-[12px] font-semibold text-[var(--foreground,var(--gs-text))]">
                  人类成员预设（12 款 · 正圆形）
                </div>
                <div
                  data-testid="avatar-grid-human"
                  className="grid grid-cols-4 gap-2 sm:grid-cols-6 sm:gap-2.5"
                >
                  {V3_HUMAN_AVATAR_PRESETS.map(renderPresetTile)}
                </div>
              </section>
            )}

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
        <div className="flex flex-wrap items-center justify-between gap-2.5 gs-hairline-t px-4 py-3 md:gap-3 md:px-6 md:py-4">
          <div className="text-[11px] text-[var(--muted-foreground,var(--gs-text-muted))]">
            {previewImageUrl
              ? "已选中：自定义图片 · 切换后立即同步至侧栏、群聊、看板与移动端"
              : `已选中：${activePreset.name}（${activeToneMeta.label} · ${
                  activePreset.kind === "bot" ? "Bot" : "人类"
                }）· 切换后立即同步至侧栏、群聊、看板与移动端`}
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
