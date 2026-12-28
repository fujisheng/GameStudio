import { describe, expect, it } from "vitest";
import {
  ChatQuoteSourceSessionSchema,
  MentionEntityKindSchema,
  MessageEntityEnvelopeSchema,
  StructuredMentionSchema,
  extractMentionsWithOffsets,
  extractMessageEntityEnvelopeFromPayload,
  extractStructuredMentionsFromPayload,
  findMarkdownCodeRanges,
  isOffsetInsideRanges,
} from "../src/index.js";

describe("@gamestudio/protocol message-entities & code-aware mention scanner (TDD)", () => {
  it("validates MentionEntityKindSchema, StructuredMentionSchema, and MessageEntityEnvelopeSchema", () => {
    expect(MentionEntityKindSchema.options).toEqual([
      "member",
      "role",
      "all",
      "task",
      "doc",
    ]);

    const mention = StructuredMentionSchema.parse({
      id: "mem-dev-1",
      kind: "member",
      handle: "@dev-zhou",
      displayLabel: "周程序",
      offset: 2,
      length: 9,
    });
    expect(mention).toEqual({
      id: "mem-dev-1",
      kind: "member",
      handle: "@dev-zhou",
      displayLabel: "周程序",
      offset: 2,
      length: 9,
    });

    // Optional offset/length allowed
    expect(
      StructuredMentionSchema.parse({
        id: "all",
        kind: "all",
        handle: "@all",
        displayLabel: "所有人",
      }),
    ).toMatchObject({ id: "all", kind: "all", handle: "@all" });

    // Invalid inputs rejected
    expect(
      StructuredMentionSchema.safeParse({
        id: "",
        kind: "member",
        handle: "@a",
        displayLabel: "A",
      }).success,
    ).toBe(false);
    expect(
      StructuredMentionSchema.safeParse({
        id: "m1",
        kind: "member",
        handle: "@a",
        displayLabel: "A",
        offset: -1,
      }).success,
    ).toBe(false);
    expect(
      StructuredMentionSchema.safeParse({
        id: "m1",
        kind: "member",
        handle: "@a",
        displayLabel: "A",
        length: 0,
      }).success,
    ).toBe(false);
    expect(
      StructuredMentionSchema.safeParse({
        id: "m1",
        kind: "template",
        handle: "@template:x",
        displayLabel: "X",
      }).success,
    ).toBe(false);

    // Envelope defaults safely to empty arrays
    expect(MessageEntityEnvelopeSchema.parse({})).toEqual({
      mentions: [],
      quotes: [],
      attachments: [],
      entityRefs: [],
    });

    const envelope = MessageEntityEnvelopeSchema.parse({
      mentions: [mention],
      quotes: [
        {
          id: "q-1",
          sourceSession: "org_thread",
          scope: "message",
          targetKind: "user_message",
          targetId: "omsg-1",
          sourceLabel: "群聊消息",
          quoteText: "这里需要确认一下",
        },
      ],
      attachments: [
        {
          id: "att-1",
          name: "spec.png",
          url: "/api/projects/p1/dispatch/attachments/att-1",
          mimeType: "image/png",
          sizeBytes: 1024,
          isImage: true,
        },
      ],
      entityRefs: [
        {
          kind: "work_item",
          id: "wi-42",
          label: "WI-42 战斗数值",
        },
      ],
    });
    expect(envelope.mentions).toHaveLength(1);
    expect(envelope.quotes).toHaveLength(1);
    expect(envelope.attachments).toHaveLength(1);
    expect(envelope.entityRefs).toHaveLength(1);

    // Payload extraction drops malformed items safely
    const extracted = extractMessageEntityEnvelopeFromPayload({
      mentions: [mention, { bad: true }],
      quotes: [{ bad: true }],
      attachments: [{ id: "a1", name: "x.png" }, { id: "" }],
      entityRefs: [{ kind: "doc", id: "docs/a.md" }, { kind: "unknown", id: "1" }],
    });
    expect(extracted.mentions).toHaveLength(1);
    expect(extracted.quotes).toHaveLength(0);
    expect(extracted.attachments).toHaveLength(1);
    expect(extracted.entityRefs).toHaveLength(1);
    expect(extractStructuredMentionsFromPayload({ mentions: [mention, null] })).toEqual([
      mention,
    ]);
    expect(extractStructuredMentionsFromPayload(null)).toEqual([]);
  });

  it("extends ChatQuoteSourceSessionSchema with org_thread and work_item while staying backward compatible", () => {
    for (const s of [
      "project_dispatch",
      "global_dispatch",
      "worker_session",
      "task_report",
      "wiki_doc",
      "org_thread",
      "work_item",
    ] as const) {
      expect(ChatQuoteSourceSessionSchema.parse(s)).toBe(s);
    }
    expect(ChatQuoteSourceSessionSchema.safeParse("invalid_session").success).toBe(false);
  });

  it("finds fenced and inline markdown code ranges accurately", () => {
    const text = [
      "前文 @ok",
      "行内 `@skip1` 和 ``@skip2``",
      "```ts",
      "const a = '@skip3';",
      "```",
      "~~~md",
      "@skip4",
      "~~~",
      "尾随未闭合围栏",
      "```js",
      "@skip5",
    ].join("\n");

    const ranges = findMarkdownCodeRanges(text);
    expect(isOffsetInsideRanges(text.indexOf("@ok"), ranges)).toBe(false);
    expect(isOffsetInsideRanges(text.indexOf("@skip1"), ranges)).toBe(true);
    expect(isOffsetInsideRanges(text.indexOf("@skip2"), ranges)).toBe(true);
    expect(isOffsetInsideRanges(text.indexOf("@skip3"), ranges)).toBe(true);
    expect(isOffsetInsideRanges(text.indexOf("@skip4"), ranges)).toBe(true);
    expect(isOffsetInsideRanges(text.indexOf("@skip5"), ranges)).toBe(true);

    // Unclosed inline backtick handling when enabled
    const typingInline = "试试 `@dev";
    expect(
      isOffsetInsideRanges(
        typingInline.indexOf("@dev"),
        findMarkdownCodeRanges(typingInline, { treatUnclosedInlineAsCode: true }),
      ),
    ).toBe(true);
    expect(
      isOffsetInsideRanges(
        typingInline.indexOf("@dev"),
        findMarkdownCodeRanges(typingInline, { treatUnclosedInlineAsCode: false }),
      ),
    ).toBe(false);
  });

  it("extracts mentions with exact UTF-16 offsets, repeats, skips code/emails/npm scopes", () => {
    const body = [
      "请 @dev-zhou 和 @所有人 看下 @role:qa 与 @template:starter-director",
      "顺便关联 @WI-42、@task:wi-99 以及 @doc:docs/design/combat.md",
      "忽略 foo@example.com 与 @gamestudio/protocol 和 `@ignored-inline`",
      "```ts",
      "const note = '@ignored-fence';",
      "```",
      "再次提醒 @dev-zhou 核对。",
    ].join("\n");

    const spans = extractMentionsWithOffsets(body);
    expect(spans.map((s) => ({ raw: s.raw, kind: s.kind, key: s.key }))).toEqual([
      { raw: "@dev-zhou", kind: "member", key: "dev-zhou" },
      { raw: "@所有人", kind: "all", key: "all" },
      { raw: "@role:qa", kind: "role", key: "qa" },
      { raw: "@template:starter-director", kind: "template", key: "starter-director" },
      { raw: "@WI-42", kind: "task", key: "WI-42" },
      { raw: "@task:wi-99", kind: "task", key: "wi-99" },
      { raw: "@doc:docs/design/combat.md", kind: "doc", key: "docs/design/combat.md" },
      { raw: "@dev-zhou", kind: "member", key: "dev-zhou" },
    ]);

    for (const span of spans) {
      expect(body.slice(span.offset, span.offset + span.length)).toBe(span.raw);
    }

    // Both repeated occurrences have distinct offsets
    expect(spans[0]!.offset).toBeLessThan(spans[7]!.offset);
  });
});
