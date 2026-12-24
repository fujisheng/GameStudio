import { isBotMemberKind, type ProjectOrgMember } from "@gamestudio/protocol";
import type { CommMemberPrefs } from "../../../lib/v3/workspace-state";
import { useMenuTrigger, type MenuItem, type MenuTriggerBindings } from "../../ui/Menu";

export interface MemberContextMenuHandlers {
  member: ProjectOrgMember;
  prefs?: CommMemberPrefs;
  onOpenProfile: (tab: "profile" | "memory" | "config") => void;
  onOpenAvatarPicker: () => void;
  onNewSession: () => void;
  onSendMessage: () => void;
  onTogglePin: () => void;
  onToggleMute: () => void;
  onRemove?: () => void;
}

/**
 * 纯函数：生成成员右键菜单 / 悬停 ⋯ / 移动端长按 ActionSheet 共用的菜单项。
 * 对齐 core-comm-bot-context-menu.svg。
 */
export function buildMemberContextMenuItems({
  member,
  prefs,
  onOpenProfile,
  onOpenAvatarPicker,
  onNewSession,
  onSendMessage,
  onTogglePin,
  onToggleMute,
  onRemove,
}: MemberContextMenuHandlers): MenuItem[] {
  const isBot = isBotMemberKind(member.kind);
  const pinned = Boolean(prefs?.pinned);
  const muted = Boolean(prefs?.muted);

  const items: MenuItem[] = [
    {
      id: "profile",
      label: "设置资料与人设",
      shortcut: "在右栏打开",
      icon: "user-cog",
      testId: "member-menu-profile",
      onSelect: () => onOpenProfile("profile"),
    },
    {
      id: "avatar",
      label: "更换头像（24 款预设）",
      icon: "palette",
      testId: "member-menu-avatar",
      onSelect: onOpenAvatarPicker,
    },
  ];

  if (isBot) {
    items.push(
      {
        id: "memory",
        label: "记忆与偏好",
        icon: "sparkles",
        testId: "member-menu-memory",
        onSelect: () => onOpenProfile("memory"),
      },
      {
        id: "config",
        label: "模型、权限与预算",
        icon: "sliders",
        testId: "member-menu-config",
        onSelect: () => onOpenProfile("config"),
      },
    );
  }

  items.push(
    {
      id: "new-session",
      label: "新建会话",
      icon: "plus",
      dividerBefore: true,
      testId: "member-menu-new-session",
      onSelect: onNewSession,
    },
    {
      id: "message",
      label: "发消息",
      icon: "message",
      testId: "member-menu-message",
      onSelect: onSendMessage,
    },
    {
      id: "pin",
      label: pinned ? "取消置顶" : "置顶该成员",
      icon: "pin",
      checked: pinned,
      testId: "member-menu-pin",
      onSelect: onTogglePin,
    },
    {
      id: "mute",
      label: muted ? "取消静音" : "消息静音",
      icon: "bell",
      checked: muted,
      testId: "member-menu-mute",
      onSelect: onToggleMute,
    },
  );

  if (member.orgRole !== "owner" && onRemove) {
    items.push({
      id: "remove",
      label: "从项目中移除",
      icon: "trash",
      tone: "danger",
      dividerBefore: true,
      testId: "member-menu-remove",
      onSelect: onRemove,
    });
  }

  return items;
}

export function useMemberContextMenu(
  params: MemberContextMenuHandlers,
): MenuTriggerBindings {
  const items = buildMemberContextMenuItems(params);
  return useMenuTrigger({
    items,
    ariaLabel: `${params.member.displayName} 操作菜单`,
    testId: `member-context-menu-${params.member.memberId}`,
  });
}
