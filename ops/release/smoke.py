"""验收受信回环地址和官网。既不读取用户 Cookie，也不跟随重定向。"""

import re
import subprocess
import time
from http.client import HTTPConnection, HTTPSConnection
from pathlib import Path

from github_gate import require, valid_sha

SITE = "https://involutionhell.com"
CHECK = Path(__file__).resolve().parents[2] / "scripts/verify-security-headers.mjs"
PAGES = ("/zh", "/en", "/zh/feed", "/en/docs", "/zh/editor", "/zh/sso/authorize", "/en/sso/authorize")


def request(origin, path, session=False):
    if origin == SITE:
        connection = HTTPSConnection("involutionhell.com", timeout=16)
    else:
        match = re.fullmatch(r"http://127\.0\.0\.1:([1-9]\d{0,4})", origin)
        require(match and int(match[1]) <= 65535, "验收地址无效")
        connection = HTTPConnection("127.0.0.1", int(match[1]), timeout=16)
    try:
        if session:
            connection.request(
                "POST", "/api/browser-session", b'{"action":"current","marker":null}',
                headers={
                    "Host": "involutionhell.com",
                    "Origin": SITE,
                    "Sec-Fetch-Site": "same-origin",
                    "x-ih-session": "1",
                    "Content-Type": "application/json",
                },
            )
        else:
            connection.request("GET", path)
        response = connection.getresponse()
        body = response.read(8 * 1024 * 1024 + 1)
        require(len(body) <= 8 * 1024 * 1024, "验收响应过大")
        return response.status, response.headers, body
    finally:
        connection.close()


def smoke(origin, sha):
    require(valid_sha(sha), "验收必须指定完整提交")
    # 启动时端口可能已接通但服务还在加载，仅就绪探测可重试。
    deadline = time.monotonic() + 35
    while True:
        try:
            if request(origin, "/site.webmanifest")[0] == 200:
                break
        except OSError:
            pass
        require(time.monotonic() < deadline, "站点未就绪")
        time.sleep(1)
    subprocess.run(["node", CHECK, origin], check=True, timeout=30,
                   env={"IH_EXPECTED_REVISION": sha, "PATH": "/usr/local/bin:/usr/bin:/bin"})
    for path in PAGES:
        status, headers, body = request(origin, path)
        require(status == 200 and headers["X-IH-Revision"] == sha, path + " 版本不匹配")
        require(headers.get_content_type() == "text/html" and b"<html" in body, path + " 页面异常")
        if path == "/zh":
            css = re.search(rb"/_next/static/[-_a-zA-Z0-9./]+\.css", body)
            require(css and b".." not in css[0], "页面缺少 CSS")
            code, meta, asset = request(origin, css[0].decode("ascii"))
            require(code == 200 and meta.get_content_type() == "text/css" and asset, "CSS 不可用")
    status, headers, _ = request(origin, "/api/browser-session", session=True)
    require(status == 401 and "Set-Cookie" not in headers, "匿名会话响应异常")
    require("no-store" in headers.get("Cache-Control", "").lower(), "会话响应可缓存")
    print(f"{origin} 已核对页面、静态资源、匿名会话及响应头 {sha}", flush=True)
