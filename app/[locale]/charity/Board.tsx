"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/lib/use-auth";
import {
  contactGroups,
  contactStatuses,
  snapshotSchema,
  type Contact,
  type Snapshot,
  type Milestone,
} from "./progress";
import styles from "./page.module.css";

const groupLabels = {
  expert: ["专业人士", "Specialist"],
  university: ["高校院系", "University"],
  institution: ["公益机构", "Institution"],
  school: ["中小学", "School"],
};
const statusLabels = {
  planned: ["待联系", "Planned"],
  sent: ["待回信", "Awaiting reply"],
  replied: ["已回信", "Replied"],
  testing: ["确认测试", "Testing confirmed"],
};
const stageIds = [
  "research",
  "software",
  "prototype",
  "testing",
  "delivery",
] as const;
const stageStatus = {
  planned: ["待开始", "Planned"],
  active: ["进行中", "In progress"],
  done: ["已完成", "Done"],
};
const stages = [
  ["需求调研", "Research", "等待真实需求反馈", "Awaiting feedback"],
  [
    "软件适配",
    "Software",
    "MXL 导入及中文支持",
    "MXL import and Chinese support",
  ],
  ["设备原型", "Prototype", "制作首台设备", "Build first device"],
  [
    "用户测评",
    "User testing",
    "验证可读性与准确性",
    "Validate readability and accuracy",
  ],
  ["公益交付", "Free delivery", "免费提供资源", "Provide free resources"],
] as const;

export default function Board({ locale }: { locale: string }) {
  const { status, user } = useAuth();
  const en = locale === "en";
  const ix = en ? 1 : 0;
  const t = (zh: string, english: string) => (en ? english : zh);
  const [loaded, setLoaded] = useState<{
    userId: number;
    snapshot: Snapshot;
  } | null>(null);
  const snapshot =
    status === "authenticated" && user && loaded?.userId === user.id
      ? loaded.snapshot
      : null;
  const [canEdit, setCanEdit] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<"all" | Contact["status"]>("all");
  const [editing, setEditing] = useState<Contact | null>(null);
  const [saving, setSaving] = useState(false);
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError("");
      try {
        const token = localStorage.getItem("satoken");
        const res = await fetch("/api/charity-board", {
          headers: { "x-satoken": token ?? "" },
          cache: "no-store",
          signal,
        });
        if (signal?.aborted) return;
        if (!res.ok) {
          setLoaded(null);
          setCanEdit(false);
          setError(res.status === 403 ? "forbidden" : "unavailable");
          return;
        }
        const data = await res.json();
        if (!signal?.aborted && user)
          setLoaded({
            userId: user.id,
            snapshot: snapshotSchema.parse(data.snapshot),
          });
        setCanEdit(data.canEdit === true);
      } catch {
        if (!signal?.aborted) {
          setLoaded(null);
          setCanEdit(false);
          setError("unavailable");
        }
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [user],
  );
  useEffect(() => {
    if (status !== "authenticated") return;
    const controller = new AbortController();
    void Promise.resolve().then(() => refresh(controller.signal));
    return () => controller.abort();
  }, [status, user?.id, refresh]);
  async function saveContact(e: React.FormEvent) {
    e.preventDefault();
    if (!editing || saving) return;
    setSaving(true);
    setError("");
    try {
      const data = {
        id: editing.id,
        name: editing.name,
        organization: editing.organization,
        group: editing.group,
        status: editing.status,
        note: editing.note,
      };
      const res = await fetch("/api/charity-board", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-satoken": localStorage.getItem("satoken") ?? "",
        },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error("save failed");
      const body = await res.json();
      if (user)
        setLoaded({
          userId: user.id,
          snapshot: snapshotSchema.parse(body.snapshot),
        });
      setEditing(null);
    } catch {
      setError("save");
    } finally {
      setSaving(false);
    }
  }
  async function saveMilestone(id: Milestone["id"], next: Milestone["status"]) {
    setSaving(true);
    setError("");
    try {
      const res = await fetch("/api/charity-board", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-satoken": localStorage.getItem("satoken") ?? "",
        },
        body: JSON.stringify({ milestone: { id, status: next } }),
      });
      if (!res.ok) throw new Error("save failed");
      const body = await res.json();
      if (user)
        setLoaded({
          userId: user.id,
          snapshot: snapshotSchema.parse(body.snapshot),
        });
    } catch {
      setError("save");
    } finally {
      setSaving(false);
    }
  }
  const contacts = snapshot?.contacts ?? [];
  const reached = contacts.filter((c) => c.status !== "planned");
  const replies = reached.filter(
    (c) => c.status === "replied" || c.status === "testing",
  );
  const universities = new Set(
    reached
      .filter((c) => c.group === "university" || c.group === "school")
      .map((c) => c.organization),
  ).size;
  const experts = reached.filter((c) => c.group === "expert").length;
  const testing = reached.filter((c) => c.status === "testing").length;
  const pending = reached.filter((c) => c.status === "sent").length;
  return (
    <div className={styles.dashboard}>
      <div className={styles.shell}>
        <header className={styles.header}>
          <Link href={`/${locale}`} className={styles.brand}>
            <span className={styles.brandMark} aria-hidden="true">
              ✚
            </span>{" "}
            Involution Hell
          </Link>
          <Link className={styles.back} href={`/${en ? "zh" : "en"}/charity`}>
            {t("English", "简体中文")}
          </Link>
        </header>
        <section className={styles.hero}>
          <div className={styles.heroCopy}>
            <span className={styles.kicker}>MUSICBRAILLERAP</span>
            <h1>{t("公益进度看板", "Charity progress")}</h1>
            <p>
              {t(
                "让盲文乐谱更容易获取。从真实需求出发，完善软件、制作低成本刻印设备。",
                "Make braille music easier to access, improve software and build a low-cost embosser.",
              )}
            </p>
            <span className={styles.status}>
              <span aria-hidden="true" />
              {t("项目成员专属", "Project members only")}
            </span>
          </div>
          <div className={styles.field} aria-hidden="true">
            {Array.from({ length: 20 }, (_, i) => (
              <div
                key={i}
                className={`${styles.plot} ${snapshot && i < Math.min(reached.length, 20) ? styles.seeded : ""}`}
              >
                <span>
                  {snapshot && i < Math.min(reached.length, 20) ? "✿" : "·"}
                </span>
              </div>
            ))}
          </div>
        </section>
        {status === "unauthenticated" ? (
          <section className={styles.panel}>
            <h2>{t("请先登录", "Sign in")}</h2>
            <p>
              {t(
                "联系明细仅向项目成员开放。",
                "Outreach details are limited to project members.",
              )}
            </p>
            <Link className={styles.action} href={`/${locale}/login`}>
              {t("登录", "Sign in")}
            </Link>
          </section>
        ) : status === "loading" || (loading && !snapshot) ? (
          <p role="status" className={styles.panel}>
            {t("正在检查成员权限…", "Checking membership…")}
          </p>
        ) : status === "authenticated" && snapshot ? (
          <>
            <div className={styles.stats}>
              {[
                [t("已联系渠道", "Contacted"), reached.length],
                [t("涉及学校", "Schools"), universities],
                [t("专业人士", "Specialists"), experts],
                [t("收到回信", "Replied"), replies.length],
                [t("确认参加测试", "Testing"), testing],
              ].map(([label, num]) => (
                <div key={label} className={styles.stat}>
                  <span>{label}</span>
                  <strong>{num}</strong>
                </div>
              ))}
            </div>
            <div className={styles.columns}>
              <section className={styles.panel}>
                <div className={styles.panelHeader}>
                  <h2>{t("合作联系", "Outreach")}</h2>
                  <span className={styles.count}>
                    {pending} {t("待回信", "pending")}
                  </span>
                </div>
                <div className={styles.actions}>
                  <label>
                    {t("筛选", "Filter")}{" "}
                    <select
                      value={filter}
                      onChange={(e) =>
                        setFilter(e.target.value as typeof filter)
                      }
                    >
                      <option value="all">{t("全部", "All")}</option>
                      {contactStatuses.map((s) => (
                        <option key={s} value={s}>
                          {statusLabels[s][ix]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    className={styles.action}
                    disabled={loading}
                    onClick={() => void refresh()}
                  >
                    {t("刷新", "Refresh")}
                  </button>
                  {canEdit && (
                    <button
                      className={styles.action}
                      onClick={() =>
                        setEditing({
                          id: crypto.randomUUID(),
                          name: "",
                          organization: "",
                          group: "expert",
                          status: "planned",
                          updatedAt: new Date().toISOString(),
                          note: "",
                        })
                      }
                    >
                      {t("新增联系", "Add contact")}
                    </button>
                  )}
                </div>
                <div className={styles.groups}>
                  {contacts
                    .filter((c) => filter === "all" || c.status === filter)
                    .map((c) => (
                      <div key={c.id} className={styles.group}>
                        <div>
                          <strong>{c.name}</strong>
                          <p>
                            {c.organization} · {groupLabels[c.group][ix]}
                          </p>
                          {c.note && <p>{c.note}</p>}
                          <p>
                            {t("更新于", "Updated")}{" "}
                            <time dateTime={c.updatedAt}>
                              {new Date(c.updatedAt).toLocaleDateString(
                                en ? "en-GB" : "zh-CN",
                                { timeZone: "Asia/Shanghai" },
                              )}
                            </time>
                          </p>
                        </div>
                        <div className={styles.contactActions}>
                          <span
                            className={
                              c.status === "sent"
                                ? styles.pending
                                : styles.activeLabel
                            }
                          >
                            {statusLabels[c.status][ix]}
                          </span>
                          {canEdit && (
                            <button
                              className={styles.edit}
                              onClick={() => setEditing(c)}
                            >
                              {t("编辑", "Edit")}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                </div>
                {contacts.filter((c) => filter === "all" || c.status === filter)
                  .length === 0 && (
                  <p>{t("暂无符合条件的记录。", "No matching records.")}</p>
                )}
              </section>
              <section className={styles.panel}>
                <div className={styles.panelHeader}>
                  <h2>{t("项目路线图", "Roadmap")}</h2>
                </div>
                <ol className={styles.timeline}>
                  {stages.map((stage, i) => {
                    const milestone = snapshot.milestones.find(
                      (m) => m.id === stageIds[i],
                    );
                    const state = milestone?.status ?? "planned";
                    return (
                      <li key={stage[0]}>
                        <span
                          aria-hidden="true"
                          className={`${styles.marker} ${state !== "planned" ? styles.active : ""}`}
                        />
                        <div>
                          <div className={styles.stageHead}>
                            <strong>{stage[ix]}</strong>
                            {canEdit ? (
                              <select
                                aria-label={stage[ix]}
                                value={state}
                                disabled={saving}
                                onChange={(e) =>
                                  void saveMilestone(
                                    stageIds[i],
                                    e.target.value as Milestone["status"],
                                  )
                                }
                              >
                                {Object.entries(stageStatus).map(
                                  ([key, label]) => (
                                    <option key={key} value={key}>
                                      {label[ix]}
                                    </option>
                                  ),
                                )}
                              </select>
                            ) : (
                              <span
                                className={
                                  state !== "planned"
                                    ? styles.activeLabel
                                    : styles.plannedLabel
                                }
                              >
                                {stageStatus[state][ix]}
                              </span>
                            )}
                          </div>
                          <p>{stage[ix + 2]}</p>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </section>
            </div>
            {editing && canEdit && (
              <form
                className={`${styles.panel} ${styles.form}`}
                onSubmit={saveContact}
              >
                <h2>{t("联系记录", "Contact record")}</h2>
                <label>
                  {t("联系人或部门", "Name or department")}
                  <input
                    required
                    maxLength={120}
                    value={editing.name}
                    onChange={(e) =>
                      setEditing({ ...editing, name: e.target.value })
                    }
                  />
                </label>
                <label>
                  {t("机构", "Organization")}
                  <input
                    required
                    maxLength={120}
                    value={editing.organization}
                    onChange={(e) =>
                      setEditing({ ...editing, organization: e.target.value })
                    }
                  />
                </label>
                <label>
                  {t("类别", "Category")}
                  <select
                    value={editing.group}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        group: e.target.value as Contact["group"],
                      })
                    }
                  >
                    {contactGroups.map((g) => (
                      <option key={g} value={g}>
                        {groupLabels[g][ix]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("状态", "Status")}
                  <select
                    value={editing.status}
                    onChange={(e) =>
                      setEditing({
                        ...editing,
                        status: e.target.value as Contact["status"],
                      })
                    }
                  >
                    {contactStatuses.map((s) => (
                      <option key={s} value={s}>
                        {statusLabels[s][ix]}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t("备注", "Notes")}
                  <textarea
                    maxLength={500}
                    value={editing.note}
                    onChange={(e) =>
                      setEditing({ ...editing, note: e.target.value })
                    }
                  />
                </label>
                <div className={styles.actions}>
                  <button
                    className={styles.action}
                    disabled={saving}
                    type="submit"
                  >
                    {t("保存", "Save")}
                  </button>
                  <button
                    className={styles.action}
                    type="button"
                    onClick={() => setEditing(null)}
                  >
                    {t("取消", "Cancel")}
                  </button>
                </div>
              </form>
            )}
            <footer className={styles.footer}>
              {t("最近记录更新", "Last record update")}:{" "}
              {new Date(snapshot.asOf).toLocaleString(en ? "en-GB" : "zh-CN", {
                timeZone: "Asia/Shanghai",
              })}{" "}
              (UTC+8) ·{" "}
              {t(
                "人工维护，非实时邮箱同步",
                "Manually maintained; not live email sync",
              )}
            </footer>
          </>
        ) : (
          <section className={styles.panel}>
            <h2>
              {error === "forbidden"
                ? t("当前账号不是项目成员", "Not a project member")
                : t("暂时无法读取看板", "Board unavailable")}
            </h2>
            <p>
              {t(
                "如需访问，请联系项目负责人。",
                "Contact the project lead for access.",
              )}
            </p>
            <button className={styles.action} onClick={() => void refresh()}>
              {t("重试", "Retry")}
            </button>
          </section>
        )}
        {error === "save" && (
          <p role="alert" className={styles.panel}>
            {t("保存失败，请重试。", "Save failed. Try again.")}
          </p>
        )}
      </div>
    </div>
  );
}
