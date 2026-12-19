import { useCallback, useEffect, useRef, useState } from "react";
import type { QuoteContextMenuItem } from "./QuoteContextMenu";

export interface QuoteContextMenuState {
  open: boolean;
  x: number;
  y: number;
  headerLabel?: string;
  items: QuoteContextMenuItem[];
}

export async function copyTextSafely(text: string): Promise<boolean> {
  const clean = text.trim();
  if (!clean) return false;
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(clean);
      return true;
    }
  } catch {
    // 忽略无剪贴板权限时的错误
  }
  return false;
}

/**
 * 统一管理「卡片选中态 + 右键上下文菜单 + 移动端长按兜底」的状态钩子。
 * 支持 Esc / 点击画布空白处自动取消选中。
 */
export function useQuoteContextMenu() {
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [contextMenu, setContextMenu] = useState<QuoteContextMenuState | null>(
    null,
  );

  const openContextMenu = useCallback(
    (
      x: number,
      y: number,
      items: QuoteContextMenuItem[],
      options?: { cardId?: string | null; headerLabel?: string },
    ) => {
      if (options?.cardId !== undefined) {
        setSelectedCardId(options.cardId);
      }
      if (items.length === 0) {
        setContextMenu(null);
        return;
      }
      setContextMenu({
        open: true,
        x,
        y,
        headerLabel: options?.headerLabel,
        items,
      });
    },
    [],
  );

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  const clearSelection = useCallback(() => {
    setSelectedCardId(null);
  }, []);

  // 按 Escape 且没有菜单打开时，清除卡片选中态
  useEffect(() => {
    if (!selectedCardId) return;
    const handleKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === "Escape" && !contextMenu?.open) {
        setSelectedCardId(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedCardId, contextMenu?.open]);

  return {
    selectedCardId,
    setSelectedCardId,
    clearSelection,
    contextMenu,
    openContextMenu,
    closeContextMenu,
  };
}

/**
 * 为触屏/移动端卡片生成轻量化长按触发器（500ms 触发，移动超过 10px 自动取消）。
 */
export function useLongPressContextTrigger() {
  const timerRef = useRef<number | null>(null);
  const startPosRef = useRef<{ x: number; y: number } | null>(null);

  const cancel = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    startPosRef.current = null;
  }, []);

  useEffect(() => cancel, [cancel]);

  const bindLongPress = useCallback(
    (onLongPress: (x: number, y: number) => void) => ({
      onTouchStart: (evt: React.TouchEvent) => {
        if (evt.touches.length !== 1) {
          cancel();
          return;
        }
        const touch = evt.touches[0]!;
        const startX = touch.clientX;
        const startY = touch.clientY;
        startPosRef.current = { x: startX, y: startY };
        if (timerRef.current !== null) {
          window.clearTimeout(timerRef.current);
        }
        timerRef.current = window.setTimeout(() => {
          timerRef.current = null;
          startPosRef.current = null;
          onLongPress(startX, startY);
        }, 500);
      },
      onTouchMove: (evt: React.TouchEvent) => {
        if (!startPosRef.current || evt.touches.length !== 1) {
          cancel();
          return;
        }
        const touch = evt.touches[0]!;
        const dx = Math.abs(touch.clientX - startPosRef.current.x);
        const dy = Math.abs(touch.clientY - startPosRef.current.y);
        if (dx > 10 || dy > 10) {
          cancel();
        }
      },
      onTouchEnd: cancel,
      onTouchCancel: cancel,
    }),
    [cancel],
  );

  return { bindLongPress, cancelLongPress: cancel };
}
