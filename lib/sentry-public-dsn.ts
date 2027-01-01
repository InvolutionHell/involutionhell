// 单独保留轻量的公开地址校验，未开启监控时无需加载 SDK。
export function publicSentryDsn(raw: string | undefined) {
  const value = raw?.trim();
  if (!value || value.includes("?") || value.includes("#")) return;
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      !url.username ||
      url.password ||
      !/\/\d+\/?$/.test(url.pathname)
    )
      return;
    // SDK 按最后一个斜杠切分项目编号。只去掉末尾的分隔符，保留自托管前缀。
    return url.href.replace(/\/$/, "");
  } catch {
    // 无效地址只禁用监控，不输出配置值。
  }
}
