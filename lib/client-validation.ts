import { config } from "zod/v4/core";

// 须早于首个校验器初始化。关闭浏览器的动态编译，避免能力探测触发 CSP。
// 只在用到校验器的客户端入口引入，避免全站下载校验库。
if (typeof window !== "undefined") config({ jitless: true });
