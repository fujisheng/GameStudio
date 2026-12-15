import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { MediaLightboxItem } from "../../lib/media-viewer";
import { MediaLightbox } from "./MediaLightbox";

interface RegisteredMediaEntry {
  regId: string;
  item: MediaLightboxItem;
  element: HTMLElement | null;
}

interface MediaGalleryContextValue {
  registerItem: (
    regId: string,
    item: MediaLightboxItem,
    element: HTMLElement | null,
  ) => () => void;
  updateItemDimensions: (regId: string, width: number, height: number) => void;
  openItemById: (regId: string) => void;
}

const MediaGalleryContext = createContext<MediaGalleryContextValue | null>(null);

function sortEntriesByDomOrder(entries: RegisteredMediaEntry[]): RegisteredMediaEntry[] {
  return [...entries].sort((a, b) => {
    if (!a.element || !b.element || a.element === b.element) {
      return 0;
    }
    const pos = a.element.compareDocumentPosition(b.element);
    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
    return 0;
  });
}

export function MediaGalleryScope({ children }: { children: ReactNode }) {
  const entriesRef = useRef<Map<string, RegisteredMediaEntry>>(new Map());
  const [snapshot, setSnapshot] = useState<MediaLightboxItem[]>([]);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const rebuildOrderedSnapshot = useCallback(() => {
    const ordered = sortEntriesByDomOrder(Array.from(entriesRef.current.values()));
    return ordered;
  }, []);

  const registerItem = useCallback(
    (regId: string, item: MediaLightboxItem, element: HTMLElement | null) => {
      entriesRef.current.set(regId, { regId, item, element });
      return () => {
        entriesRef.current.delete(regId);
      };
    },
    [],
  );

  const updateItemDimensions = useCallback(
    (regId: string, width: number, height: number) => {
      const existing = entriesRef.current.get(regId);
      if (!existing) return;
      existing.item = { ...existing.item, width, height };
    },
    [],
  );

  const openItemById = useCallback(
    (regId: string) => {
      const ordered = rebuildOrderedSnapshot();
      const idx = ordered.findIndex((entry) => entry.regId === regId);
      if (idx < 0) return;
      setSnapshot(ordered.map((entry) => entry.item));
      setActiveIndex(idx);
    },
    [rebuildOrderedSnapshot],
  );

  const ctxValue = useMemo<MediaGalleryContextValue>(
    () => ({
      registerItem,
      updateItemDimensions,
      openItemById,
    }),
    [registerItem, updateItemDimensions, openItemById],
  );

  return (
    <MediaGalleryContext.Provider value={ctxValue}>
      {children}
      <MediaLightbox
        open={activeIndex !== null && snapshot.length > 0}
        items={snapshot}
        index={activeIndex ?? 0}
        onIndexChange={setActiveIndex}
        onClose={() => setActiveIndex(null)}
      />
    </MediaGalleryContext.Provider>
  );
}

export function useMediaGallery(): MediaGalleryContextValue | null {
  return useContext(MediaGalleryContext);
}
