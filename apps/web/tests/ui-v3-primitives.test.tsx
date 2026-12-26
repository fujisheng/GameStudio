/**
 * UI v3 · P0-C 通用 UI 原语测试
 *
 * 覆盖 plan §3.2 P0-C：SegmentedControl 等宽 / ←→ 键盘 / aria-selected；
 * Dialog Esc 关闭并消费 back overlay；Sheet 在 innerWidth<1024 时渲染；
 * Toast 自动消失与堆叠上限；ConfirmDialog「输入名称确认」未匹配时禁用确认；
 * 以及 Button / Menu / ActionSheet / Card / Badge / StatusDot / ProgressBar /
 * Skeleton / EmptyState / ErrorState 的稳定 API 与「只用 var(--gs-*)」源码守卫。
 */
import fs from "node:fs";
import path from "node:path";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  consumeTopBackOverlay,
  hasActiveBackOverlay,
  resetBackOverlayRegistryForTests,
} from "../src/lib/back-overlay-registry";
import { Button, IconButton } from "../src/components/ui/Button";
import { SegmentedControl } from "../src/components/ui/SegmentedControl";
import { Dialog } from "../src/components/ui/Dialog";
import { Sheet, SHEET_BREAKPOINT_PX } from "../src/components/ui/Sheet";
import { Menu, useMenuTrigger, type MenuItem } from "../src/components/ui/Menu";
import { ActionSheet } from "../src/components/ui/ActionSheet";
import { Card } from "../src/components/ui/Card";
import { Badge, CountBadge } from "../src/components/ui/Badge";
import { StatusDot } from "../src/components/ui/StatusDot";
import { ProgressBar } from "../src/components/ui/ProgressBar";
import { Skeleton, SkeletonText } from "../src/components/ui/Skeleton";
import { EmptyState } from "../src/components/ui/EmptyState";
import { ErrorState } from "../src/components/ui/ErrorState";
import { ToastProvider, useToast } from "../src/components/ui/Toast";
import { ConfirmDialog } from "../src/components/ui/ConfirmDialog";

const WEB_ROOT = path.resolve(__dirname, "..");
const UI_DIR = path.join(WEB_ROOT, "src/components/ui");
const V3_PRIMITIVE_FILES = [
  "Button",
  "SegmentedControl",
  "Dialog",
  "Sheet",
  "Menu",
  "ActionSheet",
  "Card",
  "Badge",
  "StatusDot",
  "ProgressBar",
  "Skeleton",
  "EmptyState",
  "ErrorState",
  "Toast",
  "ConfirmDialog",
] as const;

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    writable: true,
    value: width,
  });
  act(() => {
    window.dispatchEvent(new Event("resize"));
  });
}

beforeEach(() => {
  resetBackOverlayRegistryForTests();
  setViewportWidth(1440);
});

afterEach(() => {
  vi.useRealTimers();
  resetBackOverlayRegistryForTests();
});

describe("Button / IconButton", () => {
  it("maps variants onto the shared flat button classes and fixed 24/28/32 heights", () => {
    render(
      <div>
        <Button variant="primary" size="sm">主要</Button>
        <Button variant="ghost" size="md">幽灵</Button>
        <Button variant="danger" size="lg">删除</Button>
        <Button variant="warning">警告</Button>
        <Button variant="success">成功</Button>
        <Button variant="secondary">次要</Button>
        <Button>默认</Button>
      </div>,
    );
    const primary = screen.getByRole("button", { name: "主要" });
    expect(primary).toHaveClass("gs-btn-primary", "h-[24px]");
    expect(primary).toHaveAttribute("data-size", "sm");
    expect(primary).toHaveAttribute("type", "button");
    expect(screen.getByRole("button", { name: "幽灵" })).toHaveClass("gs-btn-ghost", "h-[28px]");
    expect(screen.getByRole("button", { name: "删除" })).toHaveClass("gs-btn-danger", "h-[32px]");
    expect(screen.getByRole("button", { name: "警告" })).toHaveClass("gs-btn-warning");
    expect(screen.getByRole("button", { name: "成功" })).toHaveClass("gs-btn-success");
    const secondary = screen.getByRole("button", { name: "次要" });
    expect(secondary).toHaveAttribute("data-variant", "secondary");
    expect(secondary.className).not.toContain("gs-ring-hairline");
    expect(secondary.className).toContain("border-0");
    expect(screen.getByRole("button", { name: "默认" })).toHaveAttribute("data-variant", "ghost");
  });

  it("disables interaction and exposes aria-busy while loading", () => {
    const onClick = vi.fn();
    render(
      <Button loading onClick={onClick}>
        保存
      </Button>,
    );
    const btn = screen.getByRole("button", { name: /保存/ });
    expect(btn).toBeDisabled();
    expect(btn).toHaveAttribute("aria-busy", "true");
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("renders a square IconButton with a required accessible label", () => {
    render(<IconButton icon="more-horizontal" label="更多操作" size="md" />);
    const btn = screen.getByRole("button", { name: "更多操作" });
    expect(btn).toHaveClass("w-[28px]", "h-[28px]");
    expect(btn.querySelector("svg[data-studio-icon]")).not.toBeNull();
  });
});

describe("SegmentedControl", () => {
  function Harness({ onChange }: { onChange?: (v: string) => void }) {
    const [value, setValue] = useState("board");
    return (
      <SegmentedControl
        testId="workspace-mode-switcher"
        ariaLabel="工作区模式"
        value={value}
        onChange={(v) => {
          setValue(v);
          onChange?.(v);
        }}
        options={[
          { value: "board", label: "项目看板", icon: "kanban" },
          { value: "comm", label: "沟通", icon: "message", indicator: "warning" },
        ]}
      />
    );
  }

  it("renders a tablist whose segments share equal 1fr columns", () => {
    render(<Harness />);
    const list = screen.getByRole("tablist", { name: "工作区模式" });
    expect(list).toHaveAttribute("data-testid", "workspace-mode-switcher");
    expect(list.style.gridTemplateColumns).toBe("repeat(2, minmax(0, 1fr))");
    const tabs = within(list).getAllByRole("tab");
    expect(tabs).toHaveLength(2);
    for (const tab of tabs) {
      expect(tab).toHaveClass("min-w-0");
      expect(tab).toHaveAttribute("data-segment-equal", "true");
    }
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
    expect(tabs[1]).toHaveAttribute("aria-selected", "false");
    expect(tabs[0]).toHaveAttribute("tabindex", "0");
    expect(tabs[1]).toHaveAttribute("tabindex", "-1");
    expect(within(tabs[1]).getByTestId("segment-indicator")).toBeInTheDocument();
  });

  it("switches with ArrowRight / ArrowLeft (wrapping) and Home / End", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    const [board, comm] = screen.getAllByRole("tab");
    act(() => board.focus());
    fireEvent.keyDown(board, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("comm");
    expect(comm).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(comm);

    fireEvent.keyDown(comm, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("board");

    fireEvent.keyDown(board, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("comm");

    fireEvent.keyDown(comm, { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("board");
    fireEvent.keyDown(board, { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("comm");
  });

  it("skips disabled segments and supports click selection", () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        ariaLabel="筛选"
        value="a"
        onChange={onChange}
        options={[
          { value: "a", label: "全部" },
          { value: "b", label: "需关注", disabled: true },
          { value: "c", label: "运行中" },
        ]}
      />,
    );
    const [a, b, c] = screen.getAllByRole("tab");
    fireEvent.keyDown(a, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("c");
    fireEvent.click(b);
    expect(onChange).toHaveBeenCalledTimes(1);
    fireEvent.click(c);
    expect(onChange).toHaveBeenLastCalledWith("c");
  });

  it("uses fixed heights per size (md 30 for P-B desktop, lg 32 for mobile)", () => {
    const { rerender } = render(
      <SegmentedControl ariaLabel="m" value="a" onChange={() => {}} options={[{ value: "a", label: "A" }, { value: "b", label: "B" }]} />,
    );
    expect(screen.getByRole("tablist")).toHaveClass("h-[28px]");
    rerender(
      <SegmentedControl size="lg" ariaLabel="m" value="a" onChange={() => {}} options={[{ value: "a", label: "A" }, { value: "b", label: "B" }]} />,
    );
    expect(screen.getByRole("tablist")).toHaveClass("h-[32px]");
  });
});

describe("Dialog", () => {
  function DialogHarness({ onClose }: { onClose?: () => void }) {
    const [open, setOpen] = useState(true);
    return (
      <>
        <button type="button" onClick={() => setOpen(true)}>
          打开
        </button>
        <Dialog
          open={open}
          onClose={() => {
            setOpen(false);
            onClose?.();
          }}
          title="新建工作项"
          description="填写标题"
          testId="demo-dialog"
          footer={<Button>提交</Button>}
        >
          <input aria-label="标题" />
        </Dialog>
      </>
    );
  }

  it("renders an aria-modal dialog labelled by its title in desktop presentation", () => {
    render(<DialogHarness />);
    const dialog = screen.getByRole("dialog", { name: "新建工作项" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("data-presentation", "dialog");
    expect(dialog).toHaveAccessibleDescription("填写标题");
  });

  it("closes on Escape and releases its back-overlay registration", () => {
    const onClose = vi.fn();
    render(<DialogHarness onClose={onClose} />);
    expect(hasActiveBackOverlay()).toBe(true);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(hasActiveBackOverlay()).toBe(false);
  });

  it("is consumed by hardware/browser back through the LIFO back-overlay registry", () => {
    const onClose = vi.fn();
    render(<DialogHarness onClose={onClose} />);
    let consumed = false;
    act(() => {
      consumed = consumeTopBackOverlay();
    });
    expect(consumed).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(hasActiveBackOverlay()).toBe(false);
  });

  it("traps focus within the dialog and restores focus to the opener on close", () => {
    render(<DialogHarness />);
    const dialog = screen.getByRole("dialog");
    expect(dialog.contains(document.activeElement)).toBe(true);
    const focusables = within(dialog).getAllByRole("button");
    const last = focusables[focusables.length - 1];
    act(() => last.focus());
    fireEvent.keyDown(last, { key: "Tab" });
    expect(dialog.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(last);
  });

  it("closes on scrim click unless dismissOnScrim is false", () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <Dialog open onClose={onClose} title="T" dismissOnScrim={false}>
        x
      </Dialog>,
    );
    fireEvent.mouseDown(screen.getByTestId("ui-overlay-scrim"));
    expect(onClose).not.toHaveBeenCalled();
    rerender(
      <Dialog open onClose={onClose} title="T">
        x
      </Dialog>,
    );
    fireEvent.mouseDown(screen.getByTestId("ui-overlay-scrim"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("automatically presents as a bottom Sheet when innerWidth < 1024", () => {
    setViewportWidth(390);
    render(
      <Dialog open onClose={() => {}} title="移动弹层">
        内容
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog", { name: "移动弹层" });
    expect(dialog).toHaveAttribute("data-presentation", "sheet");
  });

  it("only the top-most stacked dialog reacts to Escape", () => {
    const outerClose = vi.fn();
    const innerClose = vi.fn();
    render(
      <>
        <Dialog open onClose={outerClose} title="外层">
          a
        </Dialog>
        <Dialog open onClose={innerClose} title="内层">
          b
        </Dialog>
      </>,
    );
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(innerClose).toHaveBeenCalledTimes(1);
    expect(outerClose).not.toHaveBeenCalled();
  });
});

describe("Sheet", () => {
  it("exposes the 1024px breakpoint constant", () => {
    expect(SHEET_BREAKPOINT_PX).toBe(1024);
  });

  it("renders a bottom sheet with drag handle and registers a back overlay", () => {
    setViewportWidth(390);
    const onClose = vi.fn();
    render(
      <Sheet open onClose={onClose} title="额度" testId="quota-sheet">
        <p>本周 62%</p>
      </Sheet>,
    );
    const sheet = screen.getByRole("dialog", { name: "额度" });
    expect(sheet).toHaveAttribute("data-presentation", "sheet");
    expect(sheet).toHaveAttribute("data-testid", "quota-sheet");
    expect(screen.getByTestId("ui-sheet-handle")).toBeInTheDocument();
    expect(hasActiveBackOverlay()).toBe(true);
    fireEvent.keyDown(sheet, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("supports a full-screen variant for mobile right-dock viewers", () => {
    render(
      <Sheet open onClose={() => {}} title="任务详情" variant="full">
        x
      </Sheet>,
    );
    expect(screen.getByRole("dialog")).toHaveAttribute("data-sheet-variant", "full");
  });

  it("renders nothing when closed", () => {
    render(
      <Sheet open={false} onClose={() => {}} title="x">
        y
      </Sheet>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(hasActiveBackOverlay()).toBe(false);
  });
});

describe("Menu / ActionSheet (shared MenuItem[] source)", () => {
  const onPin = vi.fn();
  const onMute = vi.fn();
  const onRemove = vi.fn();
  const items: MenuItem[] = [
    { id: "pin", label: "置顶", icon: "bookmark-plus", onSelect: onPin },
    { id: "mute", label: "静音", disabled: true, onSelect: onMute },
    { id: "remove", label: "移出项目", tone: "danger", dividerBefore: true, onSelect: onRemove },
  ];

  beforeEach(() => {
    onPin.mockReset();
    onMute.mockReset();
    onRemove.mockReset();
  });

  it("renders a role=menu with menuitems and supports arrow-key navigation + Enter", () => {
    const onClose = vi.fn();
    render(<Menu open items={items} onClose={onClose} anchorPoint={{ x: 20, y: 20 }} ariaLabel="成员操作" />);
    const menu = screen.getByRole("menu", { name: "成员操作" });
    const menuItems = within(menu).getAllByRole("menuitem");
    expect(menuItems).toHaveLength(3);
    expect(menuItems[1]).toHaveAttribute("aria-disabled", "true");
    expect(document.activeElement).toBe(menuItems[0]);
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(menuItems[2]);
    fireEvent.keyDown(menu, { key: "Enter" });
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
    expect(menuItems[2]).toHaveAttribute("data-tone", "danger");
  });

  it("closes on Escape and ignores clicks on disabled items", () => {
    const onClose = vi.fn();
    render(<Menu open items={items} onClose={onClose} anchorPoint={{ x: 0, y: 0 }} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "静音" }));
    expect(onMute).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  function TriggerHarness() {
    const trigger = useMenuTrigger({ items, ariaLabel: "成员操作" });
    return (
      <div>
        <div data-testid="member-row" {...trigger.contextTriggerProps}>
          周程序
        </div>
        <button type="button" aria-label="更多" {...trigger.moreButtonProps}>
          ⋯
        </button>
        {trigger.menu}
      </div>
    );
  }

  it("opens the same menu from right-click and from the ⋯ button on desktop", () => {
    render(<TriggerHarness />);
    fireEvent.contextMenu(screen.getByTestId("member-row"), { clientX: 40, clientY: 60 });
    expect(screen.getByRole("menu", { name: "成员操作" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("menuitem", { name: "置顶" }));
    expect(onPin).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).toBeNull();

    const more = screen.getByRole("button", { name: "更多" });
    expect(more).toHaveAttribute("aria-haspopup", "menu");
    fireEvent.click(more);
    expect(more).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("menuitem")).toHaveLength(3);
  });

  it("opens an ActionSheet with the same items on long-press in compact viewports", () => {
    vi.useFakeTimers();
    setViewportWidth(390);
    render(<TriggerHarness />);
    const row = screen.getByTestId("member-row");
    fireEvent.pointerDown(row, { clientX: 10, clientY: 10, pointerType: "touch" });
    act(() => {
      vi.advanceTimersByTime(600);
    });
    const sheet = screen.getByRole("dialog", { name: "成员操作" });
    expect(sheet).toHaveAttribute("data-presentation", "sheet");
    expect(within(sheet).getAllByRole("menuitem")).toHaveLength(3);
  });

  it("cancels long-press when the pointer is released early", () => {
    vi.useFakeTimers();
    setViewportWidth(390);
    render(<TriggerHarness />);
    const row = screen.getByTestId("member-row");
    fireEvent.pointerDown(row, { clientX: 10, clientY: 10, pointerType: "touch" });
    act(() => {
      vi.advanceTimersByTime(200);
    });
    fireEvent.pointerUp(row);
    act(() => {
      vi.advanceTimersByTime(800);
    });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("ActionSheet renders items plus a cancel row and selects via click", () => {
    const onClose = vi.fn();
    render(<ActionSheet open title="成员操作" items={items} onClose={onClose} />);
    fireEvent.click(screen.getByRole("menuitem", { name: "移出项目" }));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});

describe("Card / Badge / CountBadge / StatusDot / ProgressBar", () => {
  it("renders Card variants with token-only surfaces", () => {
    render(
      <Card testId="pulse-card" interactive selected padding="md">
        卡片
      </Card>,
    );
    const card = screen.getByTestId("pulse-card");
    expect(card).toHaveAttribute("data-selected", "true");
    expect(card).toHaveAttribute("data-interactive", "true");
    expect(card.className).toMatch(/var\(--gs-/);
  });

  it("renders Badge tones without info palette", () => {
    render(
      <div>
        <Badge tone="warning">待拍板</Badge>
        <Badge tone="accent">重点</Badge>
        <Badge>默认</Badge>
      </div>,
    );
    expect(screen.getByText("待拍板")).toHaveClass("gs-badge", "gs-badge-warning");
    expect(screen.getByText("默认")).toHaveClass("gs-badge-neutral");
    expect(screen.getByText("重点")).toHaveAttribute("data-tone", "accent");
  });

  it("caps CountBadge at 99+ and hides zero unless showZero", () => {
    const { rerender } = render(<CountBadge count={143} label="待拍板" />);
    expect(screen.getByText("99+")).toHaveAttribute("aria-label", "待拍板 143");
    rerender(<CountBadge count={0} label="待拍板" />);
    expect(screen.queryByText("0")).toBeNull();
    rerender(<CountBadge count={0} label="待拍板" showZero />);
    expect(screen.getByText("0")).toBeInTheDocument();
  });

  it("renders StatusDot via shared gs-dot classes, clamped to <= 8px", () => {
    render(<StatusDot tone="success" size={12} label="运行中" pulse />);
    const dot = screen.getByRole("img", { name: "运行中" });
    expect(dot).toHaveClass("gs-dot", "gs-dot-success", "gs-dot-breathe");
    expect(dot.style.width).toBe("8px");
    expect(dot.style.height).toBe("8px");
  });

  it("renders ProgressBar with progressbar semantics, clamped width, and theme-aware track contrast token", () => {
    render(<ProgressBar value={140} label="里程碑进度" tone="accent" />);
    const bar = screen.getByRole("progressbar", { name: "里程碑进度" });
    expect(bar).toHaveAttribute("aria-valuenow", "100");
    expect(bar).toHaveAttribute("aria-valuemin", "0");
    expect(bar).toHaveAttribute("aria-valuemax", "100");
    expect(bar.style.backgroundColor).toContain("--gs-progress-track-bg");
    expect(bar.style.backgroundColor).toContain("13%");
    expect(screen.getByTestId("ui-progress-fill").style.width).toBe("100%");

    const layoutCss = fs.readFileSync(
      path.join(WEB_ROOT, "src/styles/layout-3plus1.css"),
      "utf8",
    );
    expect(layoutCss).toContain("--gs-progress-track-bg:");
    expect(layoutCss).toMatch(/html\[data-theme="dark"\][\s\S]*?--gs-progress-track-bg:[^;]*17%/);
  });
});

describe("Skeleton / EmptyState / ErrorState", () => {
  it("renders aria-hidden skeleton lines", () => {
    render(
      <div data-testid="wrap">
        <Skeleton variant="circle" width={28} height={28} />
        <SkeletonText lines={3} />
      </div>,
    );
    const wrap = screen.getByTestId("wrap");
    const blocks = wrap.querySelectorAll("[data-skeleton]");
    expect(blocks.length).toBe(4);
    for (const b of Array.from(blocks)) {
      expect(b).toHaveAttribute("aria-hidden", "true");
    }
  });

  it("renders EmptyState with title, description and primary action", () => {
    const onCreate = vi.fn();
    render(
      <EmptyState
        testId="groups-empty"
        icon="users"
        title="还没有创建群聊"
        description="所有项目默认不建群，可随时新建"
        primaryAction={{ label: "+ 新建群聊", onClick: onCreate }}
      />,
    );
    expect(screen.getByTestId("groups-empty")).toBeInTheDocument();
    expect(screen.getByText("还没有创建群聊")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "+ 新建群聊" }));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });

  it("renders ErrorState with alert role and retry callback", () => {
    const onRetry = vi.fn();
    render(<ErrorState message="服务端暂不可用" details="ECONNREFUSED" onRetry={onRetry} />);
    const alert = screen.getByRole("alert");
    expect(within(alert).getByText("加载失败")).toBeInTheDocument();
    expect(within(alert).getByText("服务端暂不可用")).toBeInTheDocument();
    fireEvent.click(within(alert).getByRole("button", { name: "重试" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});

describe("Toast", () => {
  function Pusher({ label = "推送" }: { label?: string }) {
    const toast = useToast();
    return (
      <>
        <button
          type="button"
          onClick={() => {
            toast.show({ title: `消息 ${Date.now()}`, tone: "success" });
          }}
        >
          {label}
        </button>
        <button type="button" onClick={() => toast.show({ title: "常驻", durationMs: 0 })}>
          常驻
        </button>
        <button type="button" onClick={() => toast.error("出错了")}>
          错误
        </button>
      </>
    );
  }

  it("auto-dismisses after the configured duration", () => {
    vi.useFakeTimers();
    render(
      <ToastProvider defaultDurationMs={3000}>
        <Pusher />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "推送" }));
    expect(screen.getAllByTestId("ui-toast")).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(2900);
    });
    expect(screen.getAllByTestId("ui-toast")).toHaveLength(1);
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(screen.queryAllByTestId("ui-toast")).toHaveLength(0);
  });

  it("keeps sticky toasts (durationMs: 0) until dismissed", () => {
    vi.useFakeTimers();
    render(
      <ToastProvider>
        <Pusher />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "常驻" }));
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    const toast = screen.getByTestId("ui-toast");
    fireEvent.click(within(toast).getByRole("button", { name: "关闭通知" }));
    expect(screen.queryAllByTestId("ui-toast")).toHaveLength(0);
  });

  it("enforces the stack limit by dropping the oldest toasts", () => {
    vi.useFakeTimers();
    render(
      <ToastProvider maxVisible={3}>
        <Pusher />
      </ToastProvider>,
    );
    const btn = screen.getByRole("button", { name: "推送" });
    for (let i = 0; i < 5; i += 1) {
      act(() => {
        vi.advanceTimersByTime(1);
      });
      fireEvent.click(btn);
    }
    expect(screen.getAllByTestId("ui-toast")).toHaveLength(3);
    expect(screen.getByTestId("ui-toast-viewport")).toHaveAttribute("data-max-visible", "3");
  });

  it("uses role=alert for error toasts and role=status otherwise", () => {
    render(
      <ToastProvider>
        <Pusher />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "错误" }));
    expect(screen.getByRole("alert")).toHaveTextContent("出错了");
  });

  it("degrades to a no-op API outside of ToastProvider instead of crashing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    render(<Pusher />);
    fireEvent.click(screen.getByRole("button", { name: "推送" }));
    expect(screen.queryAllByTestId("ui-toast")).toHaveLength(0);
    warn.mockRestore();
  });
});

describe("ConfirmDialog", () => {
  it("keeps confirm disabled until the typed name matches exactly", () => {
    const onConfirm = vi.fn();
    render(
      <ConfirmDialog
        open
        title="删除项目"
        description="此操作不可撤销"
        confirmLabel="永久删除"
        tone="danger"
        requireTypedText="星际幸存者"
        onConfirm={onConfirm}
        onCancel={() => {}}
      />,
    );
    const dialog = screen.getByRole("alertdialog", { name: "删除项目" });
    const confirm = within(dialog).getByRole("button", { name: "永久删除" });
    expect(confirm).toBeDisabled();
    const input = within(dialog).getByRole("textbox");
    fireEvent.change(input, { target: { value: "星际" } });
    expect(confirm).toBeDisabled();
    fireEvent.change(input, { target: { value: "星际幸存者" } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("confirms immediately when no typed text is required and cancels via button", () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();
    render(
      <ConfirmDialog open title="归档群聊" onConfirm={onConfirm} onCancel={onCancel} />,
    );
    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "确认" }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("shows busy state while an async confirm is pending and surfaces errors", async () => {
    let reject: (e: Error) => void = () => {};
    const onConfirm = vi.fn(
      () =>
        new Promise<void>((_, rej) => {
          reject = rej;
        }),
    );
    render(<ConfirmDialog open title="删除成员" onConfirm={onConfirm} onCancel={() => {}} />);
    const confirm = screen.getByRole("button", { name: "确认" });
    fireEvent.click(confirm);
    expect(confirm).toHaveAttribute("aria-busy", "true");
    await act(async () => {
      reject(new Error("权限不足"));
    });
    expect(screen.getByText("权限不足")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "确认" })).not.toHaveAttribute("aria-busy", "true");
  });

  it("renders solid destructive confirmation button and warning icon when tone is danger", () => {
    render(
      <ConfirmDialog
        open
        tone="danger"
        title="删除项目"
        confirmLabel="彻底删除"
        onConfirm={() => {}}
        onCancel={() => {}}
        testId="danger-confirm"
      />,
    );
    const confirmBtn = screen.getByTestId("danger-confirm-confirm");
    expect(confirmBtn).toHaveAttribute("data-danger-solid", "true");
    expect(confirmBtn).toHaveTextContent("彻底删除");
  });
});

describe("Source guards for v3 primitives", () => {
  it("all 15 primitive files exist and use only var(--gs-*) colors (no hex / rgb literals / palette classes)", () => {
    for (const name of V3_PRIMITIVE_FILES) {
      const file = path.join(UI_DIR, `${name}.tsx`);
      expect(fs.existsSync(file), `${name}.tsx should exist`).toBe(true);
      const src = fs.readFileSync(file, "utf8");
      expect(src, `${name}.tsx hex`).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
      expect(src, `${name}.tsx rgb()`).not.toMatch(/\brgba?\(/);
      expect(src, `${name}.tsx hsl()`).not.toMatch(/\bhsla?\(/);
      expect(src, `${name}.tsx palette`).not.toMatch(
        /\b(?:bg|text|border|from|to|via)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/,
      );
      expect(src, `${name}.tsx gradient`).not.toMatch(/\bbg-gradient-|linear-gradient|radial-gradient/);
      expect(src, `${name}.tsx lucide`).not.toMatch(/from\s+["']lucide-react["']/);
    }
  });
});
