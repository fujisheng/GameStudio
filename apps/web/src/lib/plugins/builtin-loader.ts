import { Fragment, Suspense, createElement, lazy, type ComponentType } from "react";
import {
  UNITY_GAME_PREVIEW_PLUGIN_ID,
  WEB_GAME_PREVIEW_PLUGIN_ID,
} from "@gamestudio/protocol";
import { defaultMarkdownPluginRegistry } from "../markdown-plugins/registry";
import {
  defaultGamePreviewPluginRegistry,
  type GamePreviewPluginRegistry,
} from "./registry";
import type { GamePreviewPlugin, GamePreviewStageProps } from "./types";

const previewLoadingFallback = createElement(
  "div",
  {
    className:
      "flex h-full w-full items-center justify-center gap-2 text-xs gs-text-muted",
  },
  "正在加载预览插件…",
);

function createPreloadableLazy<P extends object>(
  loader: () => Promise<{ default: ComponentType<P> }>,
): { Component: ComponentType<P>; preload: () => Promise<void> } {
  let Resolved: ComponentType<P> | null = null;
  let pending: Promise<{ default: ComponentType<P> }> | null = null;
  const load = () => {
    if (!pending) {
      pending = loader()
        .then((mod) => {
          Resolved = mod.default;
          return mod;
        })
        .catch((err) => {
          pending = null;
          throw err;
        });
    }
    return pending;
  };
  const LazyInner = lazy(load);
  const Component: ComponentType<P> = (props) =>
    Resolved ? createElement(Resolved, props) : createElement(LazyInner, props);
  return {
    Component,
    preload: () => load().then(() => undefined),
  };
}

const unityStageLoader = createPreloadableLazy<GamePreviewStageProps>(() =>
  import("./builtin/UnityGamePreviewPlugin").then((m) => ({
    default: m.UnityGamePreviewStage,
  })),
);

const webStageLoader = createPreloadableLazy<GamePreviewStageProps>(() =>
  import("./builtin/WebGamePreviewPlugin").then((m) => ({
    default: function WebGamePreviewStageBridge(props: GamePreviewStageProps) {
      return createElement(
        Fragment,
        null,
        m.webGamePreviewPlugin.renderStage(props),
      );
    },
  })),
);

export const lazyUnityGamePreviewPlugin: GamePreviewPlugin = {
  id: UNITY_GAME_PREVIEW_PLUGIN_ID,
  name: "Unity 游戏预览",
  description:
    "支持「原生实时画面推流（附着 Editor / 后台 Standalone Player）」与「WebGL/WASM 沙箱」双模运行 Unity 游戏。",
  engineTypes: ["unity"],
  priority: 200,
  providesModeSwitcher: true,
  match: (project) => project.engineType === "unity",
  renderStage: (props) =>
    createElement(
      Suspense,
      { fallback: previewLoadingFallback },
      createElement(unityStageLoader.Component, props),
    ),
};

export const lazyWebGamePreviewPlugin: GamePreviewPlugin = {
  id: WEB_GAME_PREVIEW_PLUGIN_ID,
  name: "Web 游戏预览",
  description: "在严格 CSP 隔离沙箱内试玩 Web / HTML5 游戏。",
  engineTypes: ["web"],
  priority: 200,
  match: (project) => project.engineType === "web",
  renderStage: (props) =>
    createElement(
      Suspense,
      { fallback: previewLoadingFallback },
      createElement(webStageLoader.Component, props),
    ),
};

/** 幂等注册轻量级懒加载游戏预览插件描述（零重模块静态导入） */
export function registerLazyBuiltinPreviewPlugins(
  registry: GamePreviewPluginRegistry = defaultGamePreviewPluginRegistry,
): void {
  if (!registry.getPlugin(lazyUnityGamePreviewPlugin.id)) {
    registry.register(lazyUnityGamePreviewPlugin);
  }
  if (!registry.getPlugin(lazyWebGamePreviewPlugin.id)) {
    registry.register(lazyWebGamePreviewPlugin);
  }
}

let previewPluginsLoadPromise: Promise<void> | null = null;

export function ensurePreviewPluginsLoaded(): Promise<void> {
  registerLazyBuiltinPreviewPlugins();
  if (!previewPluginsLoadPromise) {
    previewPluginsLoadPromise = Promise.all([
      unityStageLoader.preload(),
      webStageLoader.preload(),
    ])
      .then(() => undefined)
      .catch((err) => {
        previewPluginsLoadPromise = null;
        throw err;
      });
  }
  return previewPluginsLoadPromise;
}

let markdownPluginsLoaded = false;
let markdownPluginsLoadPromise: Promise<void> | null = null;

export function areMarkdownPluginsLoaded(): boolean {
  return markdownPluginsLoaded;
}

/** 按需异步加载并幂等注册全部 6 个内置 Markdown 渲染插件 */
export function ensureMarkdownPluginsLoaded(): Promise<void> {
  if (markdownPluginsLoaded) {
    return Promise.resolve();
  }
  if (!markdownPluginsLoadPromise) {
    markdownPluginsLoadPromise = Promise.all([
      import("../markdown-plugins/builtin/DiagramPlugin"),
      import("../markdown-plugins/builtin/MediaPlugin"),
      import("../markdown-plugins/builtin/CalloutPlugin"),
      import("../markdown-plugins/builtin/MathPlugin"),
      import("../markdown-plugins/builtin/AttachmentLinkPlugin"),
      import("../markdown-plugins/builtin/CodeScriptPlugin"),
    ])
      .then(
        ([
          diagramMod,
          mediaMod,
          calloutMod,
          mathMod,
          attachmentMod,
          codeScriptMod,
        ]) => {
          const ordered = [
            diagramMod.diagramPlugin,
            mediaMod.mediaPlayerPlugin,
            calloutMod.calloutPlugin,
            mathMod.mathPlugin,
            attachmentMod.attachmentLinkPlugin,
            codeScriptMod.codeScriptPlugin,
          ];
          for (const plugin of ordered) {
            if (!defaultMarkdownPluginRegistry.getPlugin(plugin.id)) {
              defaultMarkdownPluginRegistry.register(plugin);
            }
          }
          markdownPluginsLoaded = true;
        },
      )
      .catch((err) => {
        markdownPluginsLoadPromise = null;
        throw err;
      });
  }
  return markdownPluginsLoadPromise;
}
