import type { Node as ProseMirrorNode } from "@milkdown/kit/prose/model";
import { create } from "zustand";

export function getLocalImageUrls(doc: ProseMirrorNode) {
  const urls = new Set<string>();
  // 只处理图片节点，文章代码示例中的 blob 地址不应触发上传或阻止发布。
  doc.descendants(({ attrs }) => {
    if (typeof attrs.src === "string" && /^blob:/i.test(attrs.src)) {
      urls.add(attrs.src);
    }
  });
  return urls;
}

/**
 * 编辑器状态管理 Store
 * 用于管理文章元数据、Markdown 内容和图片文件
 */
interface EditorState {
  draftId: number;
  ownerId: number | null;
  // 文章元数据
  title: string;
  description: string;
  tags: string[];
  filename: string;

  // 编辑器内容
  markdown: string;
  hasEditedMarkdown: boolean;
  images: ReadonlyMap<string, File>;
  imageUrls: ReadonlySet<string>;

  // Actions
  setTitle: (title: string) => void;
  setDescription: (description: string) => void;
  setTags: (tags: string[]) => void;
  setFilename: (filename: string) => void;
  initializeMarkdown: (defaultMarkdown: string) => string;
  setMarkdown: (markdown: string, imageUrls?: ReadonlySet<string>) => void;
  addImage: (file: File) => string;
  releaseUnusedImages: () => void;

  // 重置所有状态
  reset: (ownerId?: number | null) => void;
}

const createInitialState = (ownerId: number | null = null) => ({
  ownerId,
  title: "",
  description: "",
  tags: [] as string[],
  filename: "",
  markdown: "",
  hasEditedMarkdown: false,
  images: new Map<string, File>(),
  imageUrls: new Set<string>(),
});

export const useEditorStore = create<EditorState>((set, get) => ({
  draftId: 0,
  ...createInitialState(),

  setTitle: (title) => set({ title }),
  setDescription: (description) => set({ description }),
  setTags: (tags) => set({ tags }),
  setFilename: (filename) => set({ filename }),
  initializeMarkdown: (defaultMarkdown) => {
    if (!get().hasEditedMarkdown) set({ markdown: defaultMarkdown });
    return get().markdown;
  },
  setMarkdown: (markdown, imageUrls = new Set<string>()) =>
    set({ markdown, imageUrls, hasEditedMarkdown: true }),
  addImage: (file) => {
    const url = URL.createObjectURL(file);
    set({ images: new Map(get().images).set(url, file) });
    return url;
  },
  releaseUnusedImages: () => {
    // 编辑器卸载后撤销历史才会失效，草稿中仍引用的图片要留给下一次挂载。
    const { images, imageUrls } = get();
    const kept = new Map(images);
    for (const url of images.keys()) {
      if (imageUrls.has(url)) continue;
      URL.revokeObjectURL(url);
      kept.delete(url);
    }
    if (kept.size !== images.size) set({ images: kept });
  },
  reset: (ownerId) => {
    for (const url of get().images.keys()) URL.revokeObjectURL(url);
    set({ ...createInitialState(ownerId), draftId: get().draftId + 1 });
  },
}));
