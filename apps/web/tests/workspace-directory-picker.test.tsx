import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  WINDOWS_DRIVES_VIRTUAL_ROOT,
  type BrowseWorkspaceDirsResponse,
} from "@gamestudio/protocol";
import { api, ApiError } from "../src/lib/api";
import { WorkspaceDirectoryPicker } from "../src/components/WorkspaceDirectoryPicker";

const WIN_DRIVES = [
  { letter: "C", path: "C:\\", label: "磁盘 (C:)" },
  { letter: "D", path: "D:\\", label: "磁盘 (D:)" },
  { letter: "E", path: "E:\\", label: "磁盘 (E:)" },
];

const WIN_QUICK_ROOTS = [
  {
    id: "default-games",
    label: "默认项目目录",
    path: "C:\\Users\\Alice\\.gamestudio\\games",
    kind: "default_games" as const,
  },
  { id: "drive-c", label: "磁盘 (C:)", path: "C:\\", kind: "drive" as const },
  { id: "drive-d", label: "磁盘 (D:)", path: "D:\\", kind: "drive" as const },
  { id: "drive-e", label: "磁盘 (E:)", path: "E:\\", kind: "drive" as const },
];

function makeWinResponse(targetPath?: string): BrowseWorkspaceDirsResponse {
  const clean = (targetPath ?? "C:\\").trim();
  if (clean === WINDOWS_DRIVES_VIRTUAL_ROOT) {
    return {
      currentPath: WINDOWS_DRIVES_VIRTUAL_ROOT,
      parentPath: null,
      isVirtualRoot: true,
      platform: "win32",
      drives: WIN_DRIVES,
      defaultNewProjectParentDir: "C:\\Users\\Alice\\.gamestudio\\games",
      quickRoots: WIN_QUICK_ROOTS,
      entries: WIN_DRIVES.map((d) => ({
        name: d.label,
        path: d.path,
        kind: "drive",
        isGitRepo: false,
        hasGamestudioDir: false,
        detectedEngine: "custom",
        readable: true,
      })),
      truncated: false,
    };
  }
  if (clean === "D:\\") {
    return {
      currentPath: "D:\\",
      parentPath: WINDOWS_DRIVES_VIRTUAL_ROOT,
      isVirtualRoot: false,
      platform: "win32",
      drives: WIN_DRIVES,
      defaultNewProjectParentDir: "C:\\Users\\Alice\\.gamestudio\\games",
      quickRoots: WIN_QUICK_ROOTS,
      entries: [
        {
          name: "Games",
          path: "D:\\Games",
          kind: "directory",
          isGitRepo: false,
          hasGamestudioDir: false,
          detectedEngine: "custom",
          readable: true,
        },
      ],
      truncated: false,
    };
  }
  if (clean === "D:\\Games") {
    return {
      currentPath: "D:\\Games",
      parentPath: "D:\\",
      isVirtualRoot: false,
      platform: "win32",
      drives: WIN_DRIVES,
      defaultNewProjectParentDir: "C:\\Users\\Alice\\.gamestudio\\games",
      quickRoots: WIN_QUICK_ROOTS,
      entries: [
        {
          name: "Demo",
          path: "D:\\Games\\Demo",
          kind: "directory",
          isGitRepo: true,
          hasGamestudioDir: false,
          detectedEngine: "unity",
          readable: true,
        },
      ],
      truncated: false,
    };
  }
  if (clean === "D:\\Games\\Demo") {
    return {
      currentPath: "D:\\Games\\Demo",
      parentPath: "D:\\Games",
      isVirtualRoot: false,
      platform: "win32",
      drives: WIN_DRIVES,
      defaultNewProjectParentDir: "C:\\Users\\Alice\\.gamestudio\\games",
      quickRoots: WIN_QUICK_ROOTS,
      entries: [],
      truncated: false,
    };
  }
  if (clean === "E:\\") {
    return {
      currentPath: "E:\\",
      parentPath: WINDOWS_DRIVES_VIRTUAL_ROOT,
      isVirtualRoot: false,
      platform: "win32",
      drives: WIN_DRIVES,
      defaultNewProjectParentDir: "C:\\Users\\Alice\\.gamestudio\\games",
      quickRoots: WIN_QUICK_ROOTS,
      entries: [
        {
          name: "Work",
          path: "E:\\Work",
          kind: "directory",
          isGitRepo: false,
          hasGamestudioDir: false,
          detectedEngine: "custom",
          readable: true,
        },
      ],
      truncated: false,
    };
  }
  return {
    currentPath: "C:\\",
    parentPath: WINDOWS_DRIVES_VIRTUAL_ROOT,
    isVirtualRoot: false,
    platform: "win32",
    drives: WIN_DRIVES,
    defaultNewProjectParentDir: "C:\\Users\\Alice\\.gamestudio\\games",
    quickRoots: WIN_QUICK_ROOTS,
    entries: [
      {
        name: "Users",
        path: "C:\\Users",
        kind: "directory",
        isGitRepo: false,
        hasGamestudioDir: false,
        detectedEngine: "custom",
        readable: true,
      },
    ],
    truncated: false,
  };
}

describe("WorkspaceDirectoryPicker multi-drive Windows & native picker support", () => {
  beforeEach(() => {
    window.localStorage.clear();
    delete (window as unknown as Record<string, unknown>).gsDesktop;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
    delete (window as unknown as Record<string, unknown>).gsDesktop;
  });

  it("navigates from C:\\ up to virtual computer drives view, enters D:\\Games\\Demo, and confirms selection", async () => {
    const browseSpy = vi
      .spyOn(api, "browseWorkspaceDirectories")
      .mockImplementation(async (params) => makeWinResponse(params?.path));
    const onSelect = vi.fn();
    const user = userEvent.setup();

    render(
      <WorkspaceDirectoryPicker
        open
        mode="select_existing"
        initialPath="C:\\"
        onSelect={onSelect}
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByTestId("picker-drive-switcher")).toBeInTheDocument();
    expect(screen.getByTestId("picker-computer-root-btn")).toBeInTheDocument();
    expect(screen.getByTestId("picker-drive-btn-C")).toBeInTheDocument();
    expect(screen.getByTestId("picker-drive-btn-D")).toBeInTheDocument();
    expect(screen.getByTestId("picker-drive-btn-E")).toBeInTheDocument();

    // Up at C:\ ascends to virtual drives root instead of being disabled
    const upBtn = screen.getByTestId("picker-up-btn");
    expect(upBtn).not.toBeDisabled();
    await user.click(upBtn);

    await waitFor(() => {
      expect(browseSpy).toHaveBeenCalledWith(
        expect.objectContaining({ path: WINDOWS_DRIVES_VIRTUAL_ROOT }),
      );
    });
    expect(screen.getByTestId("picker-path-jump-input")).toHaveValue("");
    expect(screen.getByTestId("picker-confirm-btn")).toBeDisabled();
    expect(screen.getByTestId("picker-new-folder-toggle")).toBeDisabled();

    // Single click on D:\ drive entry immediately enters D:\
    await user.click(await screen.findByTestId("picker-drive-entry-D"));
    await waitFor(() => {
      expect(screen.getByTestId("picker-path-jump-input")).toHaveValue("D:\\");
    });

    // Enter D:\Games via double-click
    await user.dblClick(await screen.findByRole("button", { name: "Games" }));
    await waitFor(() => {
      expect(screen.getByTestId("picker-path-jump-input")).toHaveValue("D:\\Games");
    });

    // Select Demo and confirm
    await user.click(await screen.findByRole("button", { name: /^Demo\b/ }));
    await user.click(screen.getByTestId("picker-confirm-btn"));
    expect(onSelect).toHaveBeenCalledWith("D:\\Games\\Demo");
  });

  it("supports quick drive switcher buttons and renders a disk drives group in quick roots select", async () => {
    vi.spyOn(api, "browseWorkspaceDirectories").mockImplementation(async (params) =>
      makeWinResponse(params?.path),
    );
    const user = userEvent.setup();

    render(
      <WorkspaceDirectoryPicker
        open
        mode="select_existing"
        initialPath="C:\\"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    await screen.findByTestId("picker-drive-btn-E");
    await user.click(screen.getByTestId("picker-drive-btn-E"));
    await waitFor(() => {
      expect(screen.getByTestId("picker-path-jump-input")).toHaveValue("E:\\");
    });

    await user.click(screen.getByTestId("picker-quick-roots-select"));
    expect(await screen.findByRole("group", { name: "磁盘驱动器" })).toBeInTheDocument();
  });

  it("jumps directly to typed Windows paths and preserves user input on error without resetting to C:\\", async () => {
    vi.spyOn(api, "browseWorkspaceDirectories").mockImplementation(async (params) => {
      if (params?.path === "Z:\\Missing") {
        throw new ApiError(400, "DIRECTORY_NOT_FOUND", "目录不存在：Z:\\Missing");
      }
      return makeWinResponse(params?.path);
    });
    const user = userEvent.setup();

    render(
      <WorkspaceDirectoryPicker
        open
        mode="select_existing"
        initialPath="C:\\"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const input = await screen.findByTestId("picker-path-jump-input");
    await user.clear(input);
    await user.type(input, "D:\\Games\\Demo");
    await user.click(screen.getByTestId("picker-path-jump-btn"));
    await waitFor(() => {
      expect(screen.getByTestId("picker-selected-path")).toHaveTextContent("D:\\Games\\Demo");
    });

    await user.clear(input);
    await user.type(input, "Z:\\Missing");
    await user.click(screen.getByTestId("picker-path-jump-btn"));
    expect(await screen.findByText(/目录不存在：Z:\\Missing/)).toBeInTheDocument();
    expect(input).toHaveValue("Z:\\Missing");
    expect(screen.getByTestId("picker-selected-path")).toHaveTextContent("D:\\Games\\Demo");
  });

  it("formats Windows preview path cleanly without double separators on drive roots", async () => {
    vi.spyOn(api, "browseWorkspaceDirectories").mockImplementation(async (params) =>
      makeWinResponse(params?.path),
    );

    render(
      <WorkspaceDirectoryPicker
        open
        mode="select_parent"
        initialPath="D:\\"
        projectFolderSlugPreview="my-game"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByText("D:\\my-game")).toBeInTheDocument();
  });

  it("exposes Electron native folder chooser on local loopback desktop and hides it on remote relay or plain web", async () => {
    vi.spyOn(api, "browseWorkspaceDirectories").mockImplementation(async (params) =>
      makeWinResponse(params?.path),
    );
    const invoke = vi.fn(async () => ({
      canceled: false,
      path: "E:\\Projects\\MyGame",
    }));
    (window as unknown as Record<string, unknown>).gsDesktop = {
      runtime: "electron",
      platform: "win32",
      invoke,
    };
    const onSelect = vi.fn();
    const user = userEvent.setup();

    const { rerender } = render(
      <WorkspaceDirectoryPicker
        open
        mode="select_existing"
        initialPath="C:\\"
        onSelect={onSelect}
        onClose={vi.fn()}
      />,
    );

    const nativeBtn = await screen.findByTestId("picker-native-dialog-btn");
    await user.click(nativeBtn);
    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith(
        "pick_directory",
        expect.objectContaining({ defaultPath: "C:\\" }),
      );
      expect(onSelect).toHaveBeenCalledWith("E:\\Projects\\MyGame");
    });

    // When remote relay token is set, hide native picker button
    window.localStorage.setItem("gamestudio_relay_token", "relay-tok-123");
    rerender(
      <WorkspaceDirectoryPicker
        open
        mode="select_parent"
        initialPath="C:\\"
        onSelect={onSelect}
        onClose={vi.fn()}
      />,
    );
    await waitFor(() => {
      expect(screen.queryByTestId("picker-native-dialog-btn")).toBeNull();
    });
  });

  it("keeps POSIX directory picker behavior intact when no drives are returned", async () => {
    vi.spyOn(api, "browseWorkspaceDirectories").mockResolvedValue({
      currentPath: "/",
      parentPath: null,
      defaultNewProjectParentDir: "/Volumes/FData/Games",
      quickRoots: [
        {
          id: "default-games",
          label: "默认项目目录",
          path: "/Volumes/FData/Games",
          kind: "default_games",
        },
      ],
      entries: [
        {
          name: "Volumes",
          path: "/Volumes",
          isGitRepo: false,
          hasGamestudioDir: false,
          detectedEngine: "custom",
          readable: true,
        },
      ],
      truncated: false,
    });

    render(
      <WorkspaceDirectoryPicker
        open
        mode="select_existing"
        initialPath="/"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(await screen.findByTestId("picker-path-jump-input")).toHaveValue("/");
    expect(screen.queryByTestId("picker-drive-switcher")).toBeNull();
    expect(screen.queryByTestId("picker-native-dialog-btn")).toBeNull();
    expect(screen.getByTestId("picker-up-btn")).toBeDisabled();
  });
});
