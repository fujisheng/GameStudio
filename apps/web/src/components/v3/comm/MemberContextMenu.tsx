import { type ProjectOrgMember } from "@gamestudio/protocol";
import type { CommMemberPrefs } from "../../../lib/v3/workspace-state";
import { useMenuTrigger, type MenuItem, type MenuTriggerBindings } from "../../ui/Menu";

export interface MemberContextMenuHandlers {
  member: ProjectOrgMember;
  prefs?: CommMemberPrefs;
  onOpenProfile: (tab: "profile" | "memory" | "config") => void;
  onOpenSettings?: () => void;
  onOpenAvatarPicker?: () => void;
  onNewSession: () => void;
  onSendMessage: () => void;
  onTogglePin: () => void;
  onToggleMute: () => void;
  onRemove?: () => void;
}

/**
 * 纯函数：生成成员右键菜单 / 悬停 ⋯ / 移动端长按 ActionSheet 共用的菜单项。
 * R6 精简：将人设、头像、记忆与模型权限等拆散入口合并为单个「设置」入口，保留下方快捷动作。
 */
export function buildMemberContextMenuItems({
  member,
  prefs,
  onOpenProfile,
  onOpenSettings,
  onNewSession,
  onSendMessage,
  onTogglePin,
  onToggleMute,
  onRemove,
}: MemberContextMenuHandlers): MenuItem[] {
  const pinned = Boolean(prefs?.pinned);
  const muted = Boolean(prefs?.muted);

  const items: MenuItem[] = [
    {
      id: "settings",
      label: "设置",
      icon: "settings",
      testId: "member-menu-settings",
      onSelect: () => (onOpenSettings ? onOpenSettings() : onOpenProfile("profile")),
    },
  ];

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
