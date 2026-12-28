import { Suspense, createElement, lazy, useEffect } from "react";
import {
  areMarkdownPluginsLoaded,
  ensureMarkdownPluginsLoaded,
} from "../plugins/builtin-loader";
import {
  defaultMarkdownPluginRegistry,
  useMarkdownPlugins as useBaseMarkdownPlugins,
  type MarkdownPluginRegistry,
} from "./registry";

const LazyVideoMediaCard = lazy(() =>
  import("./builtin/MediaPlugin").then((m) => ({
    default: m.VideoMediaCard,
  })),
);

const LazyAudioMediaCard = lazy(() =>
  import("./builtin/MediaPlugin").then((m) => ({
    default: m.AudioMediaCard,
  })),
);

export function VideoMediaCard(props: {
  src: string;
  title?: string;
  poster?: string;
}) {
  return createElement(
    Suspense,
    { fallback: null },
    createElement(LazyVideoMediaCard, props),
  );
}

export function AudioMediaCard(props: { src: string; title?: string }) {
  return createElement(
    Suspense,
    { fallback: null },
    createElement(LazyAudioMediaCard, props),
  );
}

export function useMarkdownPlugins(
  registry: MarkdownPluginRegistry = defaultMarkdownPluginRegistry,
) {
  useEffect(() => {
    if (
      registry === defaultMarkdownPluginRegistry &&
      !areMarkdownPluginsLoaded()
    ) {
      void ensureMarkdownPluginsLoaded();
    }
  }, [registry]);
  return useBaseMarkdownPlugins(registry);
}

export { ensureMarkdownPluginsLoaded };

export type {
  MarkdownBlockRenderProps,
  MarkdownBlockquoteRenderProps,
  MarkdownImageRenderProps,
  MarkdownInlineCodeRenderProps,
  MarkdownLinkRenderProps,
  MarkdownPluginCategory,
  MarkdownPluginSnapshot,
  MarkdownRenderContext,
  MarkdownRendererPlugin,
  MarkdownSurface,
} from "./types";
export {
  MarkdownPluginRegistry,
  createMarkdownPluginRegistry,
  defaultMarkdownPluginRegistry,
  extractMarkdownPluginEnabledStates,
  type MarkdownPluginMigrationPatch,
  type MarkdownPluginSyncSourceRecord,
  type ResolvedPluginMatch,
} from "./registry";
export { PluginErrorBoundary, PluginSlot } from "./PluginErrorBoundary";
export {
  isSafeUrl,
  resolveMarkdownResourceUrl,
} from "./resource-resolver";
