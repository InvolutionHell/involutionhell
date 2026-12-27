"use client";

import {
  forwardRef,
  useRef,
  useLayoutEffect,
  useImperativeHandle,
} from "react";
import { Crepe } from "@milkdown/crepe";
import { editorViewCtx } from "@milkdown/kit/core";
import type { ImageBlockFeatureConfig } from "@milkdown/crepe/feature/image-block";
import {
  upload,
  uploadConfig,
  type Uploader,
} from "@milkdown/kit/plugin/upload";
import type { Node as ProsemirrorNode } from "@milkdown/kit/prose/model";
import { useImageBuffer } from "@/app/components/hooks/useImageBuffer";
import { useEditorStore } from "@/lib/editor-store";

// 导入 Crepe 主题样式
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";

interface MarkdownEditorProps {
  onImagesChange?: (count: number) => void;
  defaultMarkdown: string;
}

export interface MarkdownEditorHandle {
  getMarkdown: () => string | undefined;
  getImages: () => Map<string, File>;
  removeUnreferencedImages: (markdown: string) => number;
  clearImages: () => void;
}

/**
 * Milkdown Markdown 编辑器组件
 *
 * 功能：
 * - 支持 Markdown 编辑和实时预览
 * - 图片延迟上传：粘贴/拖拽图片时生成 blob URL，使用本地引用缓存 File 对象
 * - 自动同步内容到 Zustand Store
 */
export const MarkdownEditor = forwardRef<
  MarkdownEditorHandle,
  MarkdownEditorProps
>(function MarkdownEditor({ onImagesChange, defaultMarkdown }, ref) {
  const editorRef = useRef<HTMLDivElement>(null);
  const crepeRef = useRef<Crepe | null>(null);
  const { appendFile, cleanupUnreferenced, clearAll, getSnapshot } =
    useImageBuffer(onImagesChange);

  useImperativeHandle(
    ref,
    () => ({
      getMarkdown: () => crepeRef.current?.getMarkdown(),
      getImages: () => getSnapshot(),
      removeUnreferencedImages: (currentMarkdown: string) =>
        cleanupUnreferenced(currentMarkdown),
      clearImages: () => clearAll(),
    }),
    [cleanupUnreferenced, clearAll, getSnapshot],
  );

  useLayoutEffect(() => {
    const root = editorRef.current;
    if (!root) return;

    let disposed = false;
    let syncMarkdown: (() => void) | undefined;
    const { initializeMarkdown, setMarkdown } = useEditorStore.getState();

    const initEditor = async () => {
      try {
        const handleImageUpload = async (file: File): Promise<string> => {
          console.log(
            "图片已添加:",
            file.name,
            `(${(file.size / 1024).toFixed(2)} KB)`,
          );

          return appendFile(file);
        };

        const imageBlockConfig: ImageBlockFeatureConfig = {
          onUpload: handleImageUpload,
          inlineOnUpload: handleImageUpload,
          blockOnUpload: handleImageUpload,
        };

        const customUploader: Uploader = async (files, schema) => {
          const imageType = schema.nodes.image;
          if (!imageType) {
            throw new Error("Milkdown schema 中缺少 image 节点");
          }

          const nodes: ProsemirrorNode[] = [];
          for (const file of Array.from(files)) {
            if (!file || !file.type.startsWith("image/")) continue;

            const src = await handleImageUpload(file);
            const node = imageType.createAndFill({
              src,
              alt: file.name,
            });
            if (node) {
              nodes.push(node);
            }
          }

          return nodes;
        };

        const crepe = new Crepe({
          root,
          defaultValue: initializeMarkdown(defaultMarkdown),
          featureConfigs: {
            [Crepe.Feature.ImageBlock]: imageBlockConfig,
          },
        });

        crepe.editor.config((ctx) => {
          ctx.update(uploadConfig.key, (prev) => ({
            ...prev,
            enableHtmlFileUploader: true,
            uploader: customUploader,
          }));
        });
        upload.forEach((plugin) => {
          crepe.editor.use(plugin);
        });

        await crepe.create();

        if (disposed) return crepe;

        const view = crepe.editor.ctx.get(editorViewCtx);
        let syncedDoc = view.state.doc;
        syncMarkdown = () => {
          const { doc } = view.state;
          if (doc === syncedDoc) return;

          try {
            const markdown = crepe.getMarkdown();
            setMarkdown(markdown);
            syncedDoc = doc;
            cleanupUnreferenced(markdown);
          } catch (error) {
            console.error("获取 Markdown 内容失败:", error);
          }
        };
        crepe.on((listener) => listener.updated(() => syncMarkdown?.()));

        crepeRef.current = crepe;
        return crepe;
      } catch (error) {
        console.error("编辑器初始化失败:", error);
      }
    };

    const editor = initEditor();

    return () => {
      disposed = true;
      crepeRef.current = null;
      // Milkdown 的 updated 有防抖，软导航卸载时先同步最后一次输入。
      syncMarkdown?.();
      syncMarkdown = undefined;
      editor
        .then((crepe) => crepe?.destroy())
        .catch((error) => console.error("编辑器销毁失败:", error));
    };
  }, [appendFile, cleanupUnreferenced, defaultMarkdown]);

  return (
    <div className="rounded-lg border border-border bg-card shadow-sm overflow-visible">
      <div
        ref={editorRef}
        className="min-h-[500px] prose prose-slate dark:prose-invert max-w-none p-4"
      />
    </div>
  );
});
