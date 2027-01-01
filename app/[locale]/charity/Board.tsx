"use client";
// 在加载进度校验规则之前关闭浏览器中的动态编译。
import "@/lib/client-validation";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAccountForm } from "@/lib/account-form";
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
  const { status, form } = useAccountForm();
  // 用户或会话标记变化时，连同上次加载的私有数据和待保存的草稿一起卸载。
  return (
    <BoardView
      key={form?.key ?? status}
      locale={locale}
      form={form}
      status={status}
    />
  );
}

type BoardUpdate =
  | Omit<Contact, "updatedAt">
  | { milestone: Omit<Milestone, "updatedAt"> };

function BoardView({
  locale,
  status,
  form,
}: { locale: string } & Pick<
  ReturnType<typeof useAccountForm>,
  "status" | "form"
>) {
  const en = locale === "en";
  const ix = en ? 1 : 0;
  const t = (zh: string, english: string) => (en ? english : zh);
  const [loaded, setLoaded] = useState<{
    snapshot: Snapshot;
    canEdit: boolean;
  } | null>(null);
  const snapshot = loaded?.snapshot;
  const canEdit = loaded?.canEdit === true;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(!!form);
  const [filter, setFilter] = useState<"all" | Contact["status"]>("all");
  const [editing, setEditing] = useState<Contact | null>(null);
  const request = useCallback(
    async (change?: BoardUpdate, signal?: AbortSignal) => {
      if (!form?.isCurrent() || signal?.aborted) return;
      setBusy(true);
      setError("");
      try {
        const result = await form.request("/api/charity-board", {
          cache: "no-store",
          credentials: "same-origin",
          signal,
          ...(change && {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(change),
          }),
        });
        if (!result || signal?.aborted || !form.isCurrent()) return;
        if (!result.ok) {
          // 仅输入错误和容量限制可以保留编辑中的草稿。会话桥因换号返回的 409 没有正文。
          if (
            change &&
            result.body &&
            [400, 409, 413].includes(result.status)
          ) {
            setError("save");
            return;
          }
          setLoaded(null);
          setEditing(null);
          if (result.status === 401 || result.status === 409)
            setError("session");
          else setError(result.status === 403 ? "forbidden" : "unavailable");
          return;
        }
        const canEdit = result.body?.canEdit === true;
        setLoaded({
          snapshot: snapshotSchema.parse(result.body?.snapshot),
          canEdit,
        });
        if (!canEdit || (change && "id" in change)) setEditing(null);
      } catch {
        if (signal?.aborted || !form.isCurrent()) return;
        if (change) {
          setError("save");
        } else {
          setLoaded(null);
          setEditing(null);
          setError("unavailable");
        }
      } finally {
        if (!signal?.aborted && form.isCurrent()) setBusy(false);
      }
    },
    [form],
  );
  useEffect(() => {
    if (!form) return;
    const controller = new AbortController();
    void Promise.resolve().then(() => request(undefined, controller.signal));
    return () => controller.abort();
  }, [form, request]);
  function saveContact(e: React.FormEvent) {
    e.preventDefault();
    if (!editing || !canEdit || busy) return;
    const { id, name, organization, group, status, note } = editing;
    void request({ id, name, organization, group, status, note });
  }
  function saveMilestone(id: Milestone["id"], status: Milestone["status"]) {
    if (!canEdit || busy) return;
    void request({ milestone: { id, status } });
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
        ) : status === "loading" || (busy && !snapshot) ? (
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
                    disabled={busy}
                    onClick={() => void request()}
                  >
                    {t("刷新", "Refresh")}
                  </button>
                  {canEdit && (
                    <button
                      className={styles.action}
                      disabled={busy}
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
                              disabled={busy}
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
                                disabled={busy}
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
                    disabled={busy}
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
                    disabled={busy}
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
                    disabled={busy}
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
                    disabled={busy}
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
                    disabled={busy}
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
                    disabled={busy}
                    type="submit"
                  >
                    {t("保存", "Save")}
                  </button>
                  <button
                    className={styles.action}
                    disabled={busy}
                    type="button"
                    onClick={() => {
                      setEditing(null);
                      setError("");
                    }}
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
        ) : error === "session" ? (
          <section className={styles.panel}>
            <h2>
              {t(
                "登录已过期或账号已切换",
                "Session expired or account changed",
              )}
            </h2>
            <button
              className={styles.action}
              onClick={() => window.location.reload()}
            >
              {t("刷新页面并重新验证", "Reload and verify your session")}
            </button>
          </section>
        ) : (
          <section className={styles.panel}>
            <h2>
              {error === "forbidden"
                ? t("当前账号没有操作权限", "Access denied for this account")
                : t(
                    "看板暂未开放或服务不可用",
                    "Board not open yet or temporarily unavailable",
                  )}
            </h2>
            <p>
              {t(
                "如需访问，请联系项目负责人。",
                "Contact the project lead for access.",
              )}
            </p>
            <button className={styles.action} onClick={() => void request()}>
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
