import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { cardSize, type DocCard } from "@/lib/doc-card";

const fonts = [
  {
    name: "Geist",
    data: readFileSync(
      join(
        process.cwd(),
        "node_modules/next/dist/compiled/@vercel/og/Geist-Regular.ttf",
      ),
    ),
  },
  {
    name: "Droid",
    data: readFileSync(
      join(process.cwd(), "app/fonts/DroidSansFallback-subset.ttf"),
    ),
  },
];
const logo = readFileSync(
  join(process.cwd(), "public/logo/logoInDark.svg"),
).toString("base64");

export function renderDocCard({ locale, title, slugs, credit }: DocCard) {
  const breadcrumb = [
    "Docs",
    ...slugs.slice(0, -1).map(decodeURIComponent),
  ].join("  /  ");
  const length = title.replace(/[^ -~]/g, "xx").length;
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          width: "100%",
          height: "100%",
          background: "#18161b",
          color: "#fff8ef",
          padding: "56px 72px",
          fontFamily: "Geist, Droid",
          borderTop: "12px solid #ff7552",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", fontSize: 36 }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`data:image/svg+xml;base64,${logo}`}
            width={92}
            height={52}
            alt=""
          />
          <span style={{ marginLeft: 20 }}>Involution Hell</span>
          <span style={{ marginLeft: "auto", fontSize: 26, color: "#ff967a" }}>
            {locale.toUpperCase()}
          </span>
        </div>
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "center",
            flex: 1,
          }}
        >
          <div style={{ fontSize: 28, color: "#ff967a", marginBottom: 24 }}>
            {breadcrumb}
          </div>
          <div
            style={{
              fontSize: length > 72 ? 46 : length > 46 ? 56 : 72,
              lineHeight: 1.2,
              lineClamp: 4,
              wordBreak: "break-word",
            }}
          >
            {title}
          </div>
        </div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            borderTop: "2px solid #484247",
            paddingTop: 24,
            fontSize: 26,
            color: "#cdc6c2",
          }}
        >
          <span>involutionhell.com</span>
          {credit && <span>{credit}</span>}
        </div>
      </div>
    ),
    { ...cardSize, fonts },
  );
}
