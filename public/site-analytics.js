// 只在公开页面初始化统计，避免在账号入口和成员看板加载外部脚本。
// 此脚本在页面空闲后运行，因此以执行时的地址为准。
(() => {
  const { pathname, search, hash } = window.location;
  if (/^\/(?:zh\/|en\/)?(?:login|sso|settings|admin|charity)(?:\/|$)/i.test(pathname))
    return;
  for (const values of [search, hash.slice(1)]) {
    for (const name of new URLSearchParams(values).keys()) {
      if (
        /^(?:code|state|token|satoken|access_token|id_token|refresh_token|api_key)$/i.test(
          name,
        )
      )
        return;
    }
  }
  if (document.getElementById("ih-ga")) return;

  function addScript(id, src, data = {}) {
    const script = document.createElement("script");
    script.id = id;
    script.async = true;
    script.referrerPolicy = "no-referrer";
    Object.assign(script.dataset, data);
    script.src = src;
    document.head.appendChild(script);
  }

  // 先排队广告限制，再初始化统计。保留原有分析配置，不代替用户授予权限。
  const stream = "G-ED4GVN8YVW";
  window.dataLayer = window.dataLayer || [];
  window.gtag = function () {
    window.dataLayer.push(arguments);
  };
  window.gtag("consent", "default", {
    ad_storage: "denied",
    ad_user_data: "denied",
    ad_personalization: "denied",
  });
  window.gtag("set", "allow_google_signals", false);
  window.gtag("set", "allow_ad_personalization_signals", false);
  window.gtag("js", new Date());
  window.gtag("config", stream);
  addScript("ih-ga", "https://www.googletagmanager.com/gtag/js?id=" + stream);
  addScript("ih-umami", "https://umami.involutionhell.com/script.js", {
    websiteId: "f3aeb896-50b7-4a5d-b37c-270550678c63",
    excludeSearch: "true",
    excludeHash: "true",
  });
})();
