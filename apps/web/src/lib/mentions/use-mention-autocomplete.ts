import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from "react";
import {
  applyMentionInsertion,
  findActiveMentionTrigger,
  reconcileStructuredMentions,
} from "./parser";
import type {
  ActiveMentionTrigger,
  MentionCandidate,
  MentionSourceAdapter,
  StructuredMention,
} from "./types";

export interface UseMentionAutocompleteOptions {
  value: string;
  onChange: (next: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  adapter: MentionSourceAdapter;
  enabled?: boolean;
  initialMentions?: ReadonlyArray<StructuredMention>;
}

export interface MentionAutocompleteController {
  isOpen: boolean;
  trigger: ActiveMentionTrigger | null;
  candidates: MentionCandidate[];
  activeIndex: number;
  setActiveIndex: (index: number) => void;
  mentions: StructuredMention[];
  syncFromTextarea: (el?: HTMLTextAreaElement | null) => void;
  selectCandidate: (candidate: MentionCandidate) => void;
  insertTriggerAtCursor: () => void;
  dismiss: () => void;
  resetMentions: (next?: ReadonlyArray<StructuredMention>) => void;
  handleKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => boolean;
}

/**
 * 光标感知（selectionStart / selectionEnd）统一 `@` 提及自动补全 Hook。
 * 群聊输入框、线程回复、方案批注表单共用同一套状态机与结构化提及追踪。
 */
export function useMentionAutocomplete({
  value,
  onChange,
  textareaRef,
  adapter,
  enabled = true,
  initialMentions,
}: UseMentionAutocompleteOptions): MentionAutocompleteController {
  const [selection, setSelection] = useState<{ start: number; end: number }>({
    start: value.length,
    end: value.length,
  });
  const [activeIndex, setActiveIndex] = useState(0);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const [trackedMentions, setTrackedMentions] = useState<StructuredMention[]>(
    () => (initialMentions ? [...initialMentions] : []),
  );

  const trackedMentionsRef = useRef<StructuredMention[]>(trackedMentions);
  trackedMentionsRef.current = trackedMentions;
  const valueRef = useRef(value);
  valueRef.current = value;

  const syncFromTextarea = useCallback(
    (el?: HTMLTextAreaElement | null) => {
      const target = el ?? textareaRef.current;
      if (!target) return;
      const start = target.selectionStart ?? target.value.length;
      const end = target.selectionEnd ?? start;
      setSelection((prev) =>
        prev.start === start && prev.end === end ? prev : { start, end },
      );
    },
    [textareaRef],
  );

  // Clamp selection when value changes externally (e.g. cleared after send)
  useEffect(() => {
    const el = textareaRef.current;
    if (el && document.activeElement === el) {
      const start = el.selectionStart ?? value.length;
      const end = el.selectionEnd ?? start;
      setSelection((prev) =>
        prev.start === start && prev.end === end ? prev : { start, end },
      );
    } else if (value.length === 0) {
      setSelection({ start: 0, end: 0 });
      setDismissedKey(null);
      if (trackedMentionsRef.current.length > 0) {
        setTrackedMentions([]);
      }
    } else if (selection.start > value.length || selection.end > value.length) {
      setSelection({ start: value.length, end: value.length });
    }
  }, [selection.end, selection.start, textareaRef, value.length]);

  const effectiveSelection = useMemo(() => {
    const el = textareaRef.current;
    if (el && typeof document !== "undefined" && document.activeElement === el) {
      const s = Math.min(el.selectionStart ?? value.length, value.length);
      const e = Math.min(el.selectionEnd ?? s, value.length);
      return { start: s, end: e };
    }
    return {
      start: Math.min(selection.start, value.length),
      end: Math.min(selection.end, value.length),
    };
  }, [selection.end, selection.start, textareaRef, value.length]);

  const trigger = useMemo(() => {
    if (!enabled) return null;
    return findActiveMentionTrigger(
      value,
      effectiveSelection.start,
      effectiveSelection.end,
    );
  }, [effectiveSelection.end, effectiveSelection.start, enabled, value]);

  const triggerKey = trigger ? `${trigger.start}:${trigger.query}` : null;

  const candidates = useMemo(() => {
    if (!trigger) return [];
    return adapter.search(trigger.query);
  }, [adapter, trigger]);

  const isOpen = Boolean(
    enabled && trigger && candidates.length > 0 && dismissedKey !== triggerKey,
  );

  useEffect(() => {
    setActiveIndex(0);
    if (triggerKey !== dismissedKey) {
      setDismissedKey(null);
    }
  }, [dismissedKey, triggerKey]);

  const mentions = useMemo(
    () => reconcileStructuredMentions(value, trackedMentions),
    [trackedMentions, value],
  );

  const dismiss = useCallback(() => {
    if (triggerKey) {
      setDismissedKey(triggerKey);
    }
  }, [triggerKey]);

  const resetMentions = useCallback((next?: ReadonlyArray<StructuredMention>) => {
    setTrackedMentions(next ? [...next] : []);
    setDismissedKey(null);
    setActiveIndex(0);
  }, []);

  const restoreFocusAndCaret = useCallback(
    (pos: number) => {
      queueMicrotask(() => {
        const el = textareaRef.current;
        if (!el) return;
        try {
          el.focus();
          el.setSelectionRange(pos, pos);
        } catch {
          // ignore jsdom/focus edge errors
        }
        setSelection({ start: pos, end: pos });
      });
    },
    [textareaRef],
  );

  const selectCandidate = useCallback(
    (candidate: MentionCandidate) => {
      if (!trigger) return;
      const applied = applyMentionInsertion(
        valueRef.current,
        trigger,
        candidate.handle,
      );
      const nextMentions = reconcileStructuredMentions(applied.value, [
        ...trackedMentionsRef.current,
        {
          id: candidate.id,
          kind: candidate.kind,
          handle: applied.handle,
          displayLabel: candidate.displayLabel,
          offset: applied.offset,
          length: applied.length,
        },
      ]);
      setTrackedMentions(nextMentions);
      setDismissedKey(null);
      setActiveIndex(0);
      setSelection({ start: applied.nextCursor, end: applied.nextCursor });
      onChange(applied.value);
      restoreFocusAndCaret(applied.nextCursor);
    },
    [onChange, restoreFocusAndCaret, trigger],
  );

  const insertTriggerAtCursor = useCallback(() => {
    const el = textareaRef.current;
    const current = valueRef.current;
    const start =
      el && typeof el.selectionStart === "number"
        ? Math.min(el.selectionStart, current.length)
        : current.length;
    const end =
      el && typeof el.selectionEnd === "number"
        ? Math.min(el.selectionEnd, current.length)
        : start;
    const before = current.slice(0, start);
    const after = current.slice(end);
    const needsLeadingSpace = before.length > 0 && !/\s$/.test(before);
    const insertion = needsLeadingSpace ? " @" : "@";
    const nextValue = `${before}${insertion}${after}`;
    const nextCursor = before.length + insertion.length;
    setDismissedKey(null);
    setActiveIndex(0);
    setSelection({ start: nextCursor, end: nextCursor });
    onChange(nextValue);
    restoreFocusAndCaret(nextCursor);
  }, [onChange, restoreFocusAndCaret, textareaRef]);

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!isOpen || candidates.length === 0) return false;
      const isImeComposing =
        event.nativeEvent?.isComposing ||
        event.keyCode === 229;
      if (isImeComposing) return false;

      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActiveIndex((idx) => (idx + 1) % candidates.length);
        return true;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActiveIndex((idx) => (idx - 1 + candidates.length) % candidates.length);
        return true;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
        return true;
      }
      if (event.key === "Tab" || (event.key === "Enter" && !event.shiftKey)) {
        const picked = candidates[activeIndex] ?? candidates[0];
        if (!picked) return false;
        event.preventDefault();
        event.stopPropagation();
        selectCandidate(picked);
        return true;
      }
      return false;
    },
    [activeIndex, candidates, dismiss, isOpen, selectCandidate],
  );

  return {
    isOpen,
    trigger,
    candidates,
    activeIndex,
    setActiveIndex,
    mentions,
    syncFromTextarea,
    selectCandidate,
    insertTriggerAtCursor,
    dismiss,
    resetMentions,
    handleKeyDown,
  };
}
