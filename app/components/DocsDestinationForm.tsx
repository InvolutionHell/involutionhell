"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { TreeSelect } from "antd";
import type { DataNode } from "antd/es/tree";
import { Input } from "@/components/ui/input";
import { Label } from "@/app/components/ui/label";
import { type DirNode } from "@/lib/submission";
import { sanitizeDocumentSlug } from "@/lib/sanitizer";
import {
  CREATE_SUBDIR_SUFFIX,
  toTreeSelectData,
} from "@/app/components/contribute/tree-utils";

interface DocsDestinationFormProps {
  onChange?: (path: string) => void;
}

export function DocsDestinationForm({ onChange }: DocsDestinationFormProps) {
  const t = useTranslations("contribute.dialog");
  const [tree, setTree] = useState<DirNode[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedKey, setSelectedKey] = useState("");
  const [expandedKeys, setExpandedKeys] = useState<string[]>([]);
  const [newSub, setNewSub] = useState("");

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    (async () => {
      try {
        const res = await fetch("/api/docs-tree", { cache: "no-store" });
        const data = await res.json();
        if (mounted && data?.ok) {
          setTree(data.tree || []);
        }
      } catch {
        // API 失败是预期行为（开发环境常见），静默回退到静态文件
        try {
          const res = await fetch("/docs-tree.json");
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json();
          if (mounted && data?.ok) {
            setTree(data.tree || []);
          }
        } catch (fallbackError) {
          // 静态文件也失败才是真正的问题
          console.error("无法加载文档目录树:", fallbackError);
          // 用户仍可继续使用，但无法选择目录
        }
      } finally {
        if (mounted) setLoading(false);
      }
    })();

    return () => {
      mounted = false;
    };
  }, []);

  const options = useMemo(() => toTreeSelectData(tree), [tree]);

  const sanitizedSubdir = useMemo(
    () => sanitizeDocumentSlug(newSub, ""),
    [newSub],
  );

  const finalDirPath = useMemo(() => {
    if (!selectedKey) return "";
    if (!selectedKey.endsWith(CREATE_SUBDIR_SUFFIX)) return selectedKey;
    const [l1] = selectedKey.split("/");
    if (!l1 || !sanitizedSubdir) return "";
    return `${l1}/${sanitizedSubdir}`;
  }, [selectedKey, sanitizedSubdir]);

  useEffect(() => {
    onChange?.(finalDirPath);
  }, [finalDirPath, onChange]);

  const needsSubdirName = selectedKey.endsWith(CREATE_SUBDIR_SUFFIX);

  return (
    <div className="space-y-4 rounded-lg border border-border bg-card p-4 shadow-sm">
      <div>
        <h2 className="text-lg font-semibold">{t("title")}</h2>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
      </div>

      <div className="space-y-2">
        <Label>{t("selectLabel")}</Label>
        <TreeSelect
          className="w-full"
          treeData={options as DataNode[]}
          loading={loading}
          value={selectedKey || undefined}
          onChange={(val) => setSelectedKey((val as string) ?? "")}
          showSearch
          treeNodeFilterProp="label"
          filterTreeNode={(input, node) =>
            String(node.label ?? "")
              .toLowerCase()
              .includes(input.toLowerCase())
          }
          treeExpandedKeys={expandedKeys}
          onTreeExpand={(keys) => setExpandedKeys(keys as string[])}
          treeExpandAction="click"
          placeholder={t("selectPlaceholder")}
          allowClear
          treeLine
          listHeight={360}
          popupMatchSelectWidth={false}
          getPopupContainer={(trigger) =>
            trigger?.parentElement ?? document.body
          }
        />
      </div>

      {needsSubdirName && (
        <div className="space-y-2">
          <Label>{t("subdirLabel")}</Label>
          <Input
            placeholder="e.g. foundation-models"
            value={newSub}
            onChange={(e) => setNewSub(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {t("subdirPathPrefix")}
            {selectedKey.split("/")[0]} / {sanitizedSubdir || t("subdirEmpty")}
          </p>
        </div>
      )}

      <div className="text-xs text-muted-foreground">
        {t("pathPreview")}
        <code className="ml-1 font-mono">{finalDirPath || t("pathEmpty")}</code>
      </div>
    </div>
  );
}
