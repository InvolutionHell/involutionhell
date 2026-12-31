import { describe, expect, it } from "vitest";
import {
  attachmentPasteIssue,
  isAllowedAttachment,
  isImageAttachment,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENT_NAME,
} from "@/lib/ai/attachment-policy";

function file(size: number, type = "image/png", name = "sample.png") {
  return { type, size, name };
}

describe("助手附件粘贴", () => {
  it.each([
    ["image/png", true],
    ["image/jpeg", true],
    ["image/webp", true],
    ["image/gif", true],
    ["application/pdf", false],
    ["text/plain", false],
    ["text/markdown", false],
    ["text/csv", false],
    ["application/json", false],
  ] as const)("接受 %s，并区分图片和文档", (mime, image) => {
    expect(isAllowedAttachment(mime)).toBe(true);
    expect(isImageAttachment(mime)).toBe(image);
    expect(attachmentPasteIssue([file(1, mime)], [])).toBeNull();
  });

  it.each(["", "image/svg+xml", "text/html", "application/octet-stream"])(
    "包含不支持的类型 %s 时整批拒绝，不按文件名猜测格式",
    (mime) => {
      expect(isAllowedAttachment(mime)).toBe(false);
      expect(isImageAttachment(mime)).toBe(false);
      expect(attachmentPasteIssue([file(1), file(1, mime)], [])).toBe("type");
    },
  );

  it("拒绝空文件和过长文件名，允许刚好达到限制的名称", () => {
    expect(attachmentPasteIssue([file(0)], [])).toBe("empty");
    const name = "稿".repeat(MAX_ATTACHMENT_NAME);
    expect(attachmentPasteIssue([file(1, "text/plain", name)], [])).toBeNull();
    expect(attachmentPasteIssue([file(1, "text/plain", name + "件")], [])).toBe(
      "name",
    );
  });

  it("已添加附件和本次多文件粘贴共同占用限额，移除后可重新添加", () => {
    const draft = [{ file: file(3) }];
    expect(
      attachmentPasteIssue([file(MAX_ATTACHMENT_BYTES - 4), file(1)], draft),
    ).toBeNull();
    const batch = [file(MAX_ATTACHMENT_BYTES - 4), file(2)];
    expect(attachmentPasteIssue(batch, draft)).toBe("size");
    expect(attachmentPasteIssue(batch, [])).toBeNull();
    expect(attachmentPasteIssue([file(MAX_ATTACHMENT_BYTES + 1)], [])).toBe(
      "size",
    );
  });

  it("编辑时按内联附件的原始字节数计量，包括 Base64 末尾补位", () => {
    const draft = [
      { content: [{ type: "image", image: "data:image/png;base64,QQ==" }] },
      { content: [{ type: "file", data: "data:text/plain;base64,QUI=" }] },
      { content: [{ type: "file", data: "data:application/pdf;base64,QUJD" }] },
    ];
    expect(
      attachmentPasteIssue([file(MAX_ATTACHMENT_BYTES - 6)], draft),
    ).toBeNull();
    expect(attachmentPasteIssue([file(MAX_ATTACHMENT_BYTES - 5)], draft)).toBe(
      "size",
    );
  });

  it("文本粘贴不受附件限额影响，草稿中同一文件只计一次", () => {
    const draft = [
      {
        file: file(MAX_ATTACHMENT_BYTES - 1),
        content: [{ type: "file", data: "data:image/png;base64,QUJD" }],
      },
    ];
    expect(attachmentPasteIssue([file(1)], draft)).toBeNull();
    expect(attachmentPasteIssue([], [...draft, { file: file(10) }])).toBeNull();
  });
});
