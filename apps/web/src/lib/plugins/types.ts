import type { ReactNode } from "react";
import type { Project, StudioPluginRecord } from "@gamestudio/protocol";
import type { ProjectDispatchState } from "../api";

export type GamePreviewViewport =
  | "responsive"
  | "desktop"
  | "tablet"
  | "mobile";

export interface GamePreviewStageProps {
  project: Project;
  dispatchState: ProjectDispatchState | null;
  pluginRecord: StudioPluginRecord | null;
  viewport: GamePreviewViewport;
  bezelSizeClass: string;
  reloadNonce: number;
  loading: boolean;
  onRefresh: () => void;
  onBackToChat: () => void;
  onOpenReport: (jobId?: string | null) => void;
  onOpenPluginStore: () => void;
  onCanPreviewChange?: (canPreview: boolean, externalUrl?: string | null) => void;
}

export interface GamePreviewPlugin {
  id: string;
  name: string;
  description: string;
  engineTypes: ReadonlyArray<Project["engineType"]>;
  priority?: number;
  match: (project: Project, record?: StudioPluginRecord | null) => boolean;
  renderStage: (props: GamePreviewStageProps) => ReactNode;
}
