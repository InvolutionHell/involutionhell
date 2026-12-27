import { create } from "zustand";

/**
 * 编辑器状态管理 Store
 * 用于管理文章元数据、Markdown 内容和图片文件
 */
interface EditorState {
  // 文章元数据
  title: string;
  description: string;
  tags: string[];
  filename: string;

  // 编辑器内容
  markdown: string;
  hasEditedMarkdown: boolean;

  // Actions
  setTitle: (title: string) => void;
  setDescription: (description: string) => void;
  setTags: (tags: string[]) => void;
  setFilename: (filename: string) => void;
  initializeMarkdown: (defaultMarkdown: string) => string;
  setMarkdown: (markdown: string) => void;

  // 重置所有状态
  reset: () => void;
}

const createInitialState = () => ({
  title: "",
  description: "",
  tags: [] as string[],
  filename: "",
  markdown: "",
  hasEditedMarkdown: false,
});

export const useEditorStore = create<EditorState>((set, get) => ({
  ...createInitialState(),

  setTitle: (title) => set({ title }),
  setDescription: (description) => set({ description }),
  setTags: (tags) => set({ tags }),
  setFilename: (filename) => set({ filename }),
  initializeMarkdown: (defaultMarkdown) => {
    if (!get().hasEditedMarkdown) set({ markdown: defaultMarkdown });
    return get().markdown;
  },
  setMarkdown: (markdown) => set({ markdown, hasEditedMarkdown: true }),
  reset: () => set(createInitialState()),
}));
