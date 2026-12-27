import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { MemberTemplatesView } from "../src/components/team/MemberTemplatesView";
import { CreateProjectModal } from "../src/components/CreateProjectModal";

vi.mock("../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../src/lib/api")>("../src/lib/api");
  return {
    ...actual,
    api: {
      ...actual.api,
      listMemberTemplates: vi.fn().mockResolvedValue({
        templates: [
          {
            id: "tpl-dir",
            slug: "starter-director",
            scope: "system",
            projectId: null,
            name: "总控导演 Bot",
            description: "项目总控",
            category: "production",
            tags: [],
            kind: "bot",
            archetypeId: "director",
            defaultTitle: "总控",
            avatar: {},
            behaviorProfile: "coordinator",
            charterMd: "",
            neverRules: [],
            readScope: { tier: "R0", allowedDocGlobs: [] },
            memoryPolicy: {},
            turnModelPrefs: {},
            dispatchPrefs: {},
            recommendedSkillIds: [],
            sandboxPolicy: { allowWriteFiles: false, allowShell: false, allowDirectAssetGen: false },
            defaultPermissions: {},
            autonomy: "key_decisions",
            budget: {},
            defaultReportingHint: "owner",
            acceptanceChecklist: [],
            notifyPrefs: {},
            schemaVersion: 1,
            templateVersion: 1,
            source: "system",
            trust: "trusted",
            clonedFromTemplateId: null,
            clonedFromVersion: null,
            pluginId: null,
            extensions: {},
            isArchived: false,
            createdByUserId: null,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      }),
      listOrgTemplates: vi.fn().mockResolvedValue({
        templates: [
          {
            id: "ot-solo",
            slug: "starter-solo",
            scope: "system",
            projectId: null,
            name: "单人模式：Owner + 1 总控 Bot",
            description: "默认 Solo 预设",
            maxOrgDepth: 2,
            maxBots: 6,
            slots: [],
            schemaVersion: 1,
            templateVersion: 1,
            source: "system",
            trust: "trusted",
            pluginId: null,
            extensions: {},
            isArchived: false,
            createdByUserId: null,
            createdAt: 1,
            updatedAt: 1,
          },
          {
            id: "ot-blank",
            slug: "starter-blank",
            scope: "system",
            projectId: null,
            name: "空白模式：仅 Owner",
            description: "零预设 Bot",
            maxOrgDepth: 2,
            maxBots: 6,
            slots: [],
            schemaVersion: 1,
            templateVersion: 1,
            source: "system",
            trust: "trusted",
            pluginId: null,
            extensions: {},
            isArchived: false,
            createdByUserId: null,
            createdAt: 1,
            updatedAt: 1,
          },
        ],
      }),
      listArchetypes: vi.fn().mockResolvedValue({
        archetypes: [
          {
            id: "specialist",
            slug: "specialist",
            name: "专家",
            description: "专家原型",
            baseArchetypeId: null,
            isSystem: true,
            sandboxProfile: "coordinator",
            allowedToolGroups: [],
            maxReadScope: "R1",
            defaultPermissions: {},
            createdByUserId: null,
            createdAt: 1,
            archivedAt: null,
          },
        ],
      }),
    },
  };
});

vi.mock("../src/lib/store", () => ({
  useOptionalStudio: () => null,
  useStudio: () => ({
    createProjectModalOpen: true,
    setCreateProjectModalOpen: vi.fn(),
    createProjectModalTab: "idea",
    setCreateProjectModalTab: vi.fn(),
    runners: [],
    projects: [],
    refreshAll: vi.fn(),
    openGameStudio: vi.fn(),
    openProjectChat: vi.fn(),
    setSelectedProjectId: vi.fn(),
    setActiveTab: vi.fn(),
    proMode: true,
  }),
}));

describe("MemberTemplatesView & CreateProjectModal OD-2 starter-solo default", () => {
  it("renders templates library and opens create template modal", async () => {
    render(<MemberTemplatesView />);
    await waitFor(() => {
      expect(screen.getByText("总控导演 Bot")).toBeTruthy();
    });
    // ⋯ menu must not duplicate the card + 「添加到项目」 action
    fireEvent.click(screen.getByTestId("template-more-starter-director"));
    const tplMenu = await screen.findByRole("menu");
    expect(tplMenu.textContent).not.toContain("添加到项目");
    fireEvent.keyDown(document, { key: "Escape" });

    fireEvent.click(screen.getByTestId("create-member-template-btn"));
    expect(screen.getByTestId("member-template-editor-modal")).toBeTruthy();
  });

  it("defaults new project org template selector to starter-solo", async () => {
    render(<CreateProjectModal />);
    await waitFor(() => {
      const sel = screen.getByTestId("create-project-org-template-select");
      expect(sel.textContent).toContain("单人模式：Owner + 1 总控 Bot（默认）");
    });
  });
});
