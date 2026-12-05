import { AppShell } from "./components/AppShell";
import { LoginView } from "./components/LoginView";
import { StudioProvider, useStudio } from "./lib/store";

function StudioRoot() {
  const { authStatus } = useStudio();

  if (authStatus === "loading") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-xs text-slate-400">
        正在验证会话并连接控制面...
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
    <StudioProvider>
      <StudioRoot />
    </StudioProvider>
  );
}

export default App;
