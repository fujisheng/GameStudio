import type { Project } from "@gamestudio/protocol";

export interface Col2SlotCommonProps {
  projectId: string | null;
  project: Project | null;
  onCollapse: () => void;
}

export type InboxCol2PanelProps = Col2SlotCommonProps;

export interface ChatCol2PanelProps extends Col2SlotCommonProps {
  onOpenCreateGroup?: () => void;
}

export type WorkCol2PanelProps = Omit<Col2SlotCommonProps, "onCollapse"> & {
  onCollapse?: () => void;
};

export type DocsCol2PanelProps = Col2SlotCommonProps;

export interface TeamCol2PanelProps extends Col2SlotCommonProps {
  onOpenAddMember?: (projectId: string) => void;
  pendingProposalsCount?: number;
}

export type PreviewCol2PanelProps = Col2SlotCommonProps;

export interface StudioCenterCol2PanelProps extends Col2SlotCommonProps {
  onCreateProject?: () => void;
}

export interface SettingsCol2PanelProps extends Col2SlotCommonProps {
  searchQuery: string;
  onSearchQueryChange: (next: string) => void;
}
