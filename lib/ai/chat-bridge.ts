import {
  createUIMessageStreamResponse,
  type UIMessage,
  type UIMessageChunk,
} from "ai";

// Java 接口只接收角色和纯文本。图片或工具消息交给支持对应部件的直连路径处理。
export function javaMessages(messages: UIMessage[]) {
  const result: { role: "user" | "assistant" | "system"; content: string }[] =
    [];
  for (const message of messages) {
    if (
      (message?.role !== "user" && message?.role !== "assistant") ||
      !Array.isArray(message.parts)
    )
      return null;
    const parts: string[] = [];
    for (const part of message.parts) {
      if (part?.type === "step-start") continue;
      if (part?.type !== "text" || typeof part.text !== "string") return null;
      parts.push(part.text);
    }
    const content = parts.join("");
    if (!content.trim()) return null;
    result.push({ role: message.role, content });
  }
  return result;
}

// Java 流使用按行分帧的 0: 文本和 e: 错误。浏览器的 DefaultChatTransport 接收 UI 消息事件流。
export function chatResponse(response: Response) {
  if (!response.body) return null;
  if (response.headers.get("x-vercel-ai-ui-message-stream") === "v1") {
    return new Response(response.body, {
      headers: {
        "Content-Type": "text/event-stream",
        "x-vercel-ai-ui-message-stream": "v1",
        "Cache-Control": "no-cache",
      },
    });
  }
  const type = response.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (
    type !== "text/plain" &&
    response.headers.get("x-experimental-stream-data") !== "true"
  )
    return null;

  let pending = "";
  let sent = false;
  const id = "answer";
  const maxFrame = 64 * 1024;
  type Controller = TransformStreamDefaultController<UIMessageChunk>;

  function fail(controller: Controller) {
    // 上游错误可能包含请求内容，不把原始帧、令牌或解析异常回显到浏览器。
    controller.enqueue({
      type: "error",
      errorText: "回复暂时不可用，请稍后重试。",
    });
    controller.terminate();
    return false;
  }
  function accept(frame: string, controller: Controller) {
    if (!frame.trim()) return true;
    if (frame.length > maxFrame || !frame.startsWith("0:"))
      return fail(controller);
    let text: unknown;
    try {
      text = JSON.parse(frame.slice(2));
    } catch {
      return fail(controller);
    }
    if (typeof text !== "string") return fail(controller);
    if (!text) return true;
    if (!sent) {
      controller.enqueue({ type: "start" });
      controller.enqueue({ type: "text-start", id });
      sent = true;
    }
    controller.enqueue({ type: "text-delta", id, delta: text });
    return true;
  }

  // 网络分块可能切开汉字或 JSON 行，解码器和行缓存分别保留各自的未完成部分。
  const stream = response.body.pipeThrough(new TextDecoderStream()).pipeThrough(
    new TransformStream<string, UIMessageChunk>({
      transform(chunk, controller) {
        const lines = (pending + chunk).split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) if (!accept(line, controller)) return;
        if (pending.length > maxFrame) fail(controller);
      },
      flush(controller) {
        if (!accept(pending, controller)) return;
        if (!sent) {
          fail(controller);
          return;
        }
        controller.enqueue({ type: "text-end", id });
        controller.enqueue({ type: "finish" });
      },
    }),
  );
  return createUIMessageStreamResponse({ stream });
}
