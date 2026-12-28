import type {
  MentionEntityKind,
  MessageAttachmentRef,
  MessageEntityEnvelope,
  MessageEntityRef,
  StructuredMention,
} from "@gamestudio/protocol";

export type {
  MentionEntityKind,
  MessageAttachmentRef,
  MessageEntityEnvelope,
  MessageEntityRef,
  StructuredMention,
};

/** 兼容 ProjectOrgMember (memberId)、Member (id) 与 OrgMemberSummary 的轻量成员类型 */
export interface MentionMemberLike {
  memberId?: string;
  id?: string;
  kind?: string;
  slug?: string | null;
  displayName: string;
  orgRole?: string | null;
  title?: string | null;
  enabled?: boolean;
  isActive?: boolean;
}

export interface MentionWorkItemLike {
  id: string;
  number: number;
  title: string;
}

export interface MentionDocLike {
  path: string;
  title?: string | null;
}

export interface MentionCandidate {
  key: string;
  id: string;
  kind: MentionEntityKind;
  /** 不含前导 `@` 的插入文本或含 `@` 均可，由 normalizeHandle 统一规范 */
  handle: string;
  displayLabel: string;
  meta: string;
}

export interface MentionSourceAdapter {
  search: (query: string) => MentionCandidate[];
}

export interface ActiveMentionTrigger {
  start: number;
  end: number;
  query: string;
}

export type MentionSegment =
  | { type: "text"; text: string; start: number; end: number }
  | {
      type: "mention";
      text: string;
      start: number;
      end: number;
      mention: StructuredMention;
    };
