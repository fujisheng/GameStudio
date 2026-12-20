import { AppShell } from "./components/AppShell";
import { LoginView } from "./components/LoginView";
import { ChunkErrorBoundary } from "./lib/lazy-with-retry";
import { StudioProvider, useStudio } from "./lib/store";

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
  return (
    <ChunkErrorBoundary>
      <StudioProvider>
        <StudioRoot />
      </StudioProvider>
    </ChunkErrorBoundary>
  );
}

export default App;
