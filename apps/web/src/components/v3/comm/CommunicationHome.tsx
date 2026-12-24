import { useMemo } from "react";
import { ProjectDispatcherChatView } from "../../ProjectDispatcherChatView";
import { StudioContext, useOptionalStudio, type StudioContextValue } from "../../../lib/store";

/**
 * UI v3 沟通模式占位包装（P1 包装既有 ProjectDispatcherChatView；P3 将替换为完整沟通工作台）。
 * 通过局部 Context 将 projectViewMode="comm" 映射为 "chat"，不修改 ProjectDispatcherChatView 源码。
 */
export function CommunicationHome() {
  const studio = useOptionalStudio();
  const bridgedStudio = useMemo<StudioContextValue | null>(() => {
    if (!studio) return null;
    if (studio.projectViewMode !== "comm") return studio;
    return {
      ...studio,
      projectViewMode: "chat",
    };
  }, [studio]);

  if (!bridgedStudio) {
    return <ProjectDispatcherChatView />;
  }

  return (
    <StudioContext.Provider value={bridgedStudio}>
      <div
        data-testid="v3-communication-home"
        className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      >
        <ProjectDispatcherChatView />
      </div>
    </StudioContext.Provider>
  );
}
