import { describe, expect, it } from "vitest";
import {
  DISPATCH_IMAGE_ALLOWED_MIME_TYPES,
  DISPATCH_IMAGE_MAX_BYTES,
  DISPATCH_MESSAGE_MAX_ATTACHMENTS,
  DispatchAttachmentSchema,
  SendDispatchMessageSchema,
  validateDispatchImageMeta,
} from "../src/index.js";

describe("dispatch-attachments protocol contract", () => {
  it("accepts text-only, image-only, and text+image dispatch messages", () => {
    const textOnly = SendDispatchMessageSchema.parse({ text: "  修一下主界面按钮  " });
    expect(textOnly).toEqual({ text: "修一下主界面按钮", attachmentIds: [] });

    const imageOnly = SendDispatchMessageSchema.parse({
      text: "   ",
      attachmentIds: ["att-1", "att-2", "att-1"],
    });
    expect(imageOnly).toEqual({ text: "", attachmentIds: ["att-1", "att-2"] });

    const both = SendDispatchMessageSchema.parse({
      text: "看这张截图的阴影偏移",
      attachmentIds: ["att-3"],
    });
    expect(both).toEqual({
      text: "看这张截图的阴影偏移",
      attachmentIds: ["att-3"],
    });
  });

  it("rejects empty text without attachments and rejects exceeding max attachment count", () => {
    expect(SendDispatchMessageSchema.safeParse({ text: "   " }).success).toBe(false);
    expect(
      SendDispatchMessageSchema.safeParse({ text: "", attachmentIds: [] }).success,
    ).toBe(false);

    const tooMany = Array.from(
      { length: DISPATCH_MESSAGE_MAX_ATTACHMENTS + 1 },
      (_, idx) => `att-${idx}`,
    );
    expect(
      SendDispatchMessageSchema.safeParse({ text: "", attachmentIds: tooMany }).success,
    ).toBe(false);
  });

  it("validates image mime types and byte size boundaries", () => {
    for (const mime of DISPATCH_IMAGE_ALLOWED_MIME_TYPES) {
      expect(validateDispatchImageMeta(mime, 1024, "shot.png").ok).toBe(true);
    }

    const badMime = validateDispatchImageMeta("application/pdf", 1024, "doc.pdf");
    expect(badMime.ok).toBe(false);
    expect(badMime.code).toBe("UNSUPPORTED_IMAGE_TYPE");

    const svgMime = validateDispatchImageMeta("image/svg+xml", 1024, "vector.svg");
    expect(svgMime.ok).toBe(false);
    expect(svgMime.code).toBe("UNSUPPORTED_IMAGE_TYPE");

    const emptyFile = validateDispatchImageMeta("image/png", 0, "empty.png");
    expect(emptyFile.ok).toBe(false);
    expect(emptyFile.code).toBe("EMPTY_FILE");

    const tooBig = validateDispatchImageMeta(
      "image/png",
      DISPATCH_IMAGE_MAX_BYTES + 1,
      "huge.png",
    );
    expect(tooBig.ok).toBe(false);
    expect(tooBig.code).toBe("IMAGE_TOO_LARGE");
  });

  it("validates DispatchAttachmentSchema shape", () => {
    const parsed = DispatchAttachmentSchema.parse({
      id: "datt-123",
      projectId: "proj-1",
      messageId: "msg-1",
      name: "screenshot.png",
      mimeType: "image/png",
      sizeBytes: 2048,
      isImage: true,
      url: "/api/projects/proj-1/dispatch/attachments/datt-123",
      createdAt: 1765000000000,
    });
    expect(parsed.id).toBe("datt-123");
    expect(parsed.isImage).toBe(true);
  });
});
