import { Suspense, lazy } from "react";
import { AppShell } from "./components/AppShell";
import { LoginView } from "./components/LoginView";
import { ToastProvider } from "./components/ui/Toast";
import { ChunkErrorBoundary } from "./lib/lazy-with-retry";
import { StudioProvider, useStudio } from "./lib/store";
import { WorkspaceV3Provider } from "./lib/v3/workspace-context";

const LazyP6aOverlayGallery = lazy(() =>
  import("./components/v3/qa/P6aOverlayGallery").then((m) => ({
    default: m.P6aOverlayGallery,
  })),
);

const LazyP6bMobileGallery = lazy(() =>
  import("./components/v3/qa/P6bMobileGallery").then((m) => ({
    default: m.P6bMobileGallery,
  })),
);

function getP6aGalleryScreen(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const val = new URLSearchParams(window.location.search).get("uiv3_p6a_gallery");
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function getP6bGalleryScreen(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const val = new URLSearchParams(window.location.search).get("uiv3_p6b_gallery");
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

function StudioRoot() {
  const { authStatus, desktopServerStatusNotice } = useStudio();

  if (authStatus === "loading") {
    return (
      <div className="gs-page h-dvh w-full overflow-hidden flex items-center justify-center text-xs gs-text-muted">
        {desktopServerStatusNotice || "正在验证会话并连接控制面..."}
      </div>
    );
  }

  if (authStatus === "unauthenticated") {
    return <LoginView />;
  }

  return <AppShell />;
}

export function App() {
  const galleryScreen = getP6aGalleryScreen();
  const mobileGalleryScreen = getP6bGalleryScreen();
  if (mobileGalleryScreen) {
    return (
      <ChunkErrorBoundary>
        <ToastProvider>
          <Suspense fallback={<div className="gs-page h-dvh w-full" />}>
            <LazyP6bMobileGallery screenId={mobileGalleryScreen} />
          </Suspense>
        </ToastProvider>
      </ChunkErrorBoundary>
    );
  }
  if (galleryScreen) {
    return (
      <ChunkErrorBoundary>
        <ToastProvider>
          <Suspense fallback={<div className="gs-page h-dvh w-full" />}>
            <LazyP6aOverlayGallery screenId={galleryScreen} />
          </Suspense>
        </ToastProvider>
      </ChunkErrorBoundary>
    );
  }
  return (
    <ChunkErrorBoundary>
      <ToastProvider>
        <StudioProvider>
          <WorkspaceV3Provider>
            <StudioRoot />
          </WorkspaceV3Provider>
        </StudioProvider>
      </ToastProvider>
    </ChunkErrorBoundary>
  );
}

export default App;
