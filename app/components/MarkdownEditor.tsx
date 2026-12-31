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
import { getLocalImageUrls, useEditorStore } from "@/lib/editor-store";

// 导入 Crepe 主题样式
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/frame.css";

interface MarkdownEditorProps {
  defaultMarkdown: string;
}

export interface MarkdownEditorHandle {
  getSnapshot: () => ReturnType<typeof readDraft> | undefined;
}

function readDraft(crepe: Crepe) {
  const { doc } = crepe.editor.ctx.get(editorViewCtx).state;
  return { markdown: crepe.getMarkdown(), imageUrls: getLocalImageUrls(doc) };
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
>(function MarkdownEditor({ defaultMarkdown }, ref) {
  const editorRef = useRef<HTMLDivElement>(null);
  const crepeRef = useRef<Crepe | null>(null);

  useImperativeHandle(
    ref,
    () => ({
      getSnapshot: () =>
        crepeRef.current ? readDraft(crepeRef.current) : undefined,
    }),
    [],
  );

  useLayoutEffect(() => {
    const root = editorRef.current;
    if (!root) return;

    let disposed = false;
    let syncMarkdown: (() => void) | undefined;
    const {
      draftId,
      initializeMarkdown,
      setMarkdown,
      addImage,
      releaseUnusedImages,
    } = useEditorStore.getState();
    const isCurrentDraft = () => useEditorStore.getState().draftId === draftId;

    const initEditor = async () => {
      try {
        const handleImageUpload = async (file: File): Promise<string> => {
          if (disposed || !isCurrentDraft()) throw new Error("编辑器已卸载");
          return addImage(file);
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

        if (disposed || !isCurrentDraft()) return crepe;

        const view = crepe.editor.ctx.get(editorViewCtx);
        let syncedDoc = view.state.doc;
        syncMarkdown = () => {
          const { doc } = view.state;
          if (doc === syncedDoc) return;

          try {
            const { markdown, imageUrls } = readDraft(crepe);
            setMarkdown(markdown, imageUrls);
            syncedDoc = doc;
          } catch (error) {
            console.error("获取 Markdown 内容失败:", error);
          }
        };
        crepe.on((listener) =>
          listener.updated(() => {
            if (isCurrentDraft()) syncMarkdown?.();
          }),
        );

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
      // 软导航时冲刷防抖中的输入。发布、重置或切换账号后，旧编辑器不能再写入新草稿。
      if (isCurrentDraft()) {
        syncMarkdown?.();
        releaseUnusedImages();
      }
      syncMarkdown = undefined;
      editor
        .then((crepe) => crepe?.destroy())
        .catch((error) => console.error("编辑器销毁失败:", error));
    };
  }, [defaultMarkdown]);

  return (
    <div className="rounded-lg border border-border bg-card shadow-sm overflow-visible">
      <div
        ref={editorRef}
        className="min-h-[500px] prose prose-slate dark:prose-invert max-w-none p-4"
      />
    </div>
  );
});
