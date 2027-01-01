"use client";

import { SpeedInsights } from "@vercel/speed-insights/next";
import Script from "next/script";
import { useState } from "react";
import { sanitizeSpeedVital } from "@/lib/telemetry-privacy";

export function SiteAnalytics({ vercel }: { vercel: boolean }) {
  const [enabled, setEnabled] = useState(false);
  return (
    <>
      <Script
        src="/site-analytics.js"
        strategy="lazyOnload"
        onReady={() => {
          // 初始化脚本只在公开入口插入统计节点。自托管站点没有性能采集端点。
          if (vercel && document.getElementById("ih-ga")) setEnabled(true);
        }}
      />
      {enabled && (
        <SpeedInsights
          beforeSend={(event) =>
            sanitizeSpeedVital(event, window.location.origin)
          }
        />
      )}
    </>
  );
}
