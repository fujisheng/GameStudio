import { Suspense, lazy } from "react";
import { AppShell } from "./components/AppShell";
import { LocalDesktopConnectingView } from "./components/LocalDesktopConnectingView";
import { ToastProvider } from "./components/ui/Toast";
import { ChunkErrorBoundary } from "./lib/lazy-with-retry";
import {
  isElectronRuntime,
  isLocalAutoAuthPausedForSwitch,
  isLocalDesktopServerUrl,
} from "./lib/runtime";
import { StudioProvider, useStudio } from "./lib/store";
import { WorkspaceV3Provider } from "./lib/v3/workspace-context";

const LazyLoginView = lazy(() =>
  import("./components/LoginView").then((m) => ({
    default: m.LoginView,
  })),
);

const LazyP6aOverlayGallery = import.meta.env.DEV
  ? lazy(() =>
      import("./components/v3/qa/P6aOverlayGallery").then((m) => ({
        default: m.P6aOverlayGallery,
      })),
    )
  : null;

const LazyP6bMobileGallery = import.meta.env.DEV
  ? lazy(() =>
      import("./components/v3/qa/P6bMobileGallery").then((m) => ({
        default: m.P6bMobileGallery,
      })),
    )
  : null;

export function getP6aGalleryScreen(search?: string): string | null {
  if (!import.meta.env.DEV) return null;
  if (typeof window === "undefined" && search === undefined) return null;
  try {
    const val = new URLSearchParams(search ?? window.location.search).get("uiv3_p6a_gallery");
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function getP6bGalleryScreen(search?: string): string | null {
  if (!import.meta.env.DEV) return null;
  if (typeof window === "undefined" && search === undefined) return null;
  try {
    const val = new URLSearchParams(search ?? window.location.search).get("uiv3_p6b_gallery");
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function StudioRoot() {
  const { authStatus, desktopServerStatusNotice, localDesktopBootState } =
    useStudio();

  if (
    localDesktopBootState?.status === "connecting" ||
    localDesktopBootState?.status === "unreachable"
  ) {
    return <LocalDesktopConnectingView />;
  }

  if (authStatus === "loading") {
    const defaultLoadingLabel =
      isElectronRuntime() &&
      isLocalDesktopServerUrl() &&
      !isLocalAutoAuthPausedForSwitch()
        ? "正在连接本机工作台..."
        : "正在验证会话并连接控制面...";
    return (
      <div className="gs-page h-dvh w-full overflow-hidden flex items-center justify-center text-xs gs-text-muted">
        {desktopServerStatusNotice || defaultLoadingLabel}
      </div>
    );
  }

  if (authStatus === "unauthenticated") {
    return (
      <Suspense
        fallback={
          <div className="gs-page h-dvh w-full overflow-hidden flex items-center justify-center text-xs gs-text-muted">
            正在加载登录界面...
          </div>
        }
      >
        <LazyLoginView />
      </Suspense>
    );
  }

  return <AppShell />;
}

export function App() {
  const galleryScreen = import.meta.env.DEV ? getP6aGalleryScreen() : null;
  const mobileGalleryScreen = import.meta.env.DEV ? getP6bGalleryScreen() : null;

  let content = (
    <StudioProvider>
      <WorkspaceV3Provider>
        <StudioRoot />
      </WorkspaceV3Provider>
    </StudioProvider>
  );
  if (import.meta.env.DEV && mobileGalleryScreen && LazyP6bMobileGallery) {
    content = (
      <Suspense fallback={<div className="gs-page h-dvh w-full" />}>
        <LazyP6bMobileGallery screenId={mobileGalleryScreen} />
      </Suspense>
    );
  } else if (import.meta.env.DEV && galleryScreen && LazyP6aOverlayGallery) {
    content = (
      <Suspense fallback={<div className="gs-page h-dvh w-full" />}>
        <LazyP6aOverlayGallery screenId={galleryScreen} />
      </Suspense>
    );
  }

  return (
    <ChunkErrorBoundary>
      <ToastProvider>{content}</ToastProvider>
    </ChunkErrorBoundary>
  );
}

export default App;
