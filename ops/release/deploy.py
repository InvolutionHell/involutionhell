"""固定站点的拉取式发布。主机只执行已经独立安装的控制器。"""

import argparse
import json
import os
import re
import secrets
import shutil
import signal
import stat
import subprocess
import sys
import time
from pathlib import Path

from github_gate import REPO, ReleaseBlocked, authorize, current_head, require, valid_sha
from smoke import SITE, smoke

HERE = Path(__file__).resolve().parent
STATE = Path("/var/lib/ih-release")
PUBLIC_SENTRY = Path("/etc/ih-release/sentry-public.dsn")
LIVE = "involutionhell-frontend"
LABEL = "org.opencontainers.image.revision"
PORT = 3100

# 与 ih-release.service 的 60 分钟总超时一致。logind 使用 Unix 时间戳，单位为微秒。
RELEASE_WINDOW_US = 60 * 60 * 1_000_000
USEC_INFINITY = (1 << 64) - 1


def check_window():
    """仅查询系统关机计划，既不推迟维护，也不依赖机器的本地时区。"""
    try:
        output = subprocess.check_output([
            "busctl", "--system", "--json=short", "--timeout=5s", "get-property",
            "org.freedesktop.login1", "/org/freedesktop/login1",
            "org.freedesktop.login1.Manager", "ScheduledShutdown", "PreparingForShutdown",
        ], text=True, timeout=8, stderr=subprocess.PIPE)
        scheduled, preparing = (json.loads(line) for line in output.splitlines())
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        raise ReleaseBlocked("无法确认主机维护计划，保留在线版本") from exc

    reason = "主机维护状态异常，保留在线版本"
    require(isinstance(scheduled, dict) and scheduled.get("type") == "(st)"
            and isinstance(preparing, dict) and preparing.get("type") == "b"
            and type(preparing.get("data")) is bool, reason)
    require(not preparing["data"], "主机正在准备关机，暂缓发布")
    plan = scheduled.get("data")
    require(isinstance(plan, list) and len(plan) == 2, reason)
    mode, when = plan
    require(isinstance(mode, str) and type(when) is int and 0 <= when <= USEC_INFINITY, reason)
    if not mode:
        require(when in (0, USEC_INFINITY), reason)
        return
    # 有模式但没有确定时间时，不能把无穷大当作还有充足时间。
    require(when != USEC_INFINITY and when > time.time_ns() // 1000 + RELEASE_WINDOW_US,
            "主机即将维护或维护时间未确定，暂缓发布")


def docker(*args, timeout=60):
    return subprocess.check_output(["docker", *args], text=True, timeout=timeout).strip()


def valid_id(value):
    return isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value) is not None


def identity(name):
    value = docker("container", "ls", "-aq", "--no-trunc", "--filter", f"name=^/{name}$")
    require(not value or valid_id(value), "容器名称不唯一")
    return value


def inspect(container, port=None):
    require(valid_id(container), "缺少容器标识")
    data = json.loads(docker("container", "inspect", container))[0]
    sha = (data["Config"].get("Labels") or {}).get(LABEL)
    require(data["Id"] == container and valid_sha(sha), "容器版本标识不完整")
    if port is not None:
        # 若运维已额外注入变量、命令、挂载或网络，新模板不能无声丢弃这些设置。
        image = json.loads(docker("image", "inspect", data["Image"]))[0]["Config"]
        require(all(data["Config"].get(key) == image.get(key) for key in
                    ("Env", "Entrypoint", "Cmd", "WorkingDir", "Healthcheck", "User")),
                "容器额外配置需要单独迁移")
        require(
            data["HostConfig"]["PortBindings"] == {
                "3000/tcp": [{"HostIp": "127.0.0.1", "HostPort": str(port)}]
            }
            and not data["Mounts"] and data["Config"]["User"] == "node"
            and data["HostConfig"]["NetworkMode"] in ("bridge", "default")
            and not data["HostConfig"]["Privileged"]
            and data["HostConfig"]["CapDrop"] == ["ALL"]
            and "no-new-privileges" in (data["HostConfig"].get("SecurityOpt") or ()),
            "现有容器配置与发布目标不符",
        )
    return sha, data["State"]["Running"], data["RestartCount"]


def create(image, port=None):
    require(re.fullmatch(r"sha256:[0-9a-f]{64}", image), "镜像标识无效")
    policy = ["--restart", "unless-stopped"] if port else []
    result = docker(
        "create", *policy, "--init", "--cap-drop", "ALL", "--security-opt", "no-new-privileges",
        "--pids-limit", "180", "--memory=2g", "--memory-swap=2g", "--cpus=1.5",
        "--log-driver", "json-file", "--log-opt", "max-size=10m", "--log-opt", "max-file=3",
        "-p", f"127.0.0.1:{port or ''}:3000", image,
    )
    require(valid_id(result), "未生成候选容器")
    return result


def stop_clients(process):
    # Bash、tar、docker run/build 同组。组长退出不等于整条管道已经停止访问挂载目录。
    if process.returncode is None or process.returncode < 0:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass
        process.wait(timeout=5)
    deadline = time.monotonic() + 5
    while True:
        try:
            os.killpg(process.pid, 0)
        except ProcessLookupError:
            return
        require(time.monotonic() < deadline, "构建进程组尚未退出")
        time.sleep(0.1)


def remove_builder(root):
    # 只查询本次随机作业的标签，核对名称和完整 ID，绝不按名称或版本号强删。
    def lookup():
        return docker("container", "ls", "-a", "--no-trunc", "--filter",
                      f"label=io.involutionhell.build={root.name}", "--format",
                      "{{.ID}} {{.Names}}", timeout=10)

    cid = root / "build.cid"
    recorded = cid.read_text().strip() if cid.exists() else ""
    found = lookup()
    if not found:
        require(not (root / "launching").exists() or valid_id(recorded),
                "构建启动中断，尚无法确认容器是否已创建")
        return
    identifier, _, name = found.partition(" ")
    require(valid_id(identifier) and name == root.name and recorded in ("", identifier),
            "构建容器身份不一致")
    try:
        docker("rm", "-f", identifier, timeout=20)
    except subprocess.SubprocessError:
        # --rm 也可能已抢先删除，必须重新查询才能确认。
        pass
    require(not lookup(), "构建容器尚未移除")


def interrupt_build(signum, frame):
    raise ReleaseBlocked("构建收到终止信号，保留在线版本")


def public_sentry_dsn():
    """仅接受管理员单独放置的公开项目地址，配置内容不进入日志。"""
    try:
        # 按字节核对长度，禁止 Windows 自动把文件末尾的 CRLF 缩短为 LF。
        flags = (os.O_RDONLY | getattr(os, "O_BINARY", 0) |
                 getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0))
        fd = os.open(PUBLIC_SENTRY, flags)
    except FileNotFoundError:
        return ""
    except OSError:
        raise ReleaseBlocked("无法打开 Sentry 公开地址文件，保留在线版本") from None
    try:
        info = os.fstat(fd)
        require(stat.S_ISREG(info.st_mode) and 0 < info.st_size <= 1024,
                "Sentry 公开地址文件无效，保留在线版本")
        raw = os.read(fd, 1025)
        require(len(raw) == info.st_size, "Sentry 公开地址文件读取不完整")
    finally:
        os.close(fd)
    # 使用明确的公开密钥格式，拒绝口令、令牌、查询串、片段及额外的配置行。
    match = re.fullmatch(
        rb"https://[0-9a-fA-F]{32}@"
        rb"(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+[A-Za-z]{2,63}"
        rb"(?::([1-9][0-9]{0,4}))?(?:/[A-Za-z0-9_-]+)*/[1-9][0-9]*/?(?:\r?\n)?", raw,
    )
    require(match and (not match[1] or int(match[1]) <= 65535),
            "Sentry 公开地址格式无效，保留在线版本")
    # SDK 从最后一个路径段取项目编号，末尾的斜杠会让它把编号读成空字符串。
    return raw.rstrip(b"\r\n/").decode("ascii")


def build(work, old_sha, sha, *, public_dsn=""):
    memory = next(line for line in Path("/proc/meminfo").read_text().splitlines()
                  if line.startswith("MemAvailable:"))
    require(int(memory.split()[1]) >= 10 * 1024 ** 2, "内存不足，保留在线版本")
    require(shutil.disk_usage(work).free >= 12 * 1024 ** 3, "磁盘不足，保留在线版本")
    require(valid_sha(sha), "构建版本无效")
    root = work / f"ih-build-{sha[:12]}-{secrets.token_hex(16)}"
    # 无法确认释放挂载时必须保留目录，不能让 TemporaryDirectory 终结器二次清理。
    root.mkdir(mode=0o700)
    process = None
    launching = complete = False
    previous = signal.signal(signal.SIGTERM, interrupt_build)
    try:
        source = root / "source"
        git = ["git", "-c", "credential.helper=", "-c", "http.followRedirects=false",
               "-c", "core.hooksPath=/dev/null"]
        env = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": str(root),
               "GIT_TERMINAL_PROMPT": "0", "GIT_CONFIG_NOSYSTEM": "1"}
        subprocess.run(
            [*git, "clone", "--quiet", "--no-tags", "--single-branch", "--branch", "main",
             f"https://github.com/{REPO}.git", source], check=True, timeout=480, env=env,
        )
        actual = subprocess.check_output([*git, "rev-parse", "HEAD"], cwd=source, text=True, env=env)
        require(actual.strip() == sha, "下载过程中主线已更新")
        subprocess.run([*git, "merge-base", "--is-ancestor", old_sha, sha],
                       cwd=source, check=True, timeout=30, env=env)
        # Git 和构建容器均无需私有监控凭据。禁止沿用调用者的客户端地址。
        build_env = {k: v for k, v in os.environ.items()
                     if not k.startswith(("SENTRY_", "NEXT_PUBLIC_SENTRY_"))}
        build_env["IH_VERIFIED_SENTRY_DSN"] = public_dsn
        launching = True
        process = subprocess.Popen(["bash", HERE / "build.sh", sha, root.name],
                                   cwd=root, start_new_session=True, env=build_env)
        if process.wait(timeout=2700):
            raise subprocess.CalledProcessError(process.returncode, process.args)
        image = (root / "image.id").read_text().strip()
        require(re.fullmatch(r"sha256:[0-9a-f]{64}", image), "构建产物标识不正确")
        fmt = '{{index .Config.Labels "' + LABEL + '"}}'
        require(docker("image", "inspect", "-f", fmt, image) == sha, "镜像标签不匹配")
        complete = True
        return image
    finally:
        try:
            if launching:
                require(process is not None, "无法确认构建进程是否已启动")
                try:
                    stop_clients(process)
                finally:
                    remove_builder(root)
            shutil.rmtree(root)
        except BaseException as exc:
            print(f"构建清理未完成，保留目录供核查 {root} ({exc})", file=sys.stderr, flush=True)
            if complete:
                raise
        finally:
            signal.signal(signal.SIGTERM, previous)


def preview(image, sha):
    candidate = create(image)
    try:
        docker("start", candidate)
        binding = docker("port", candidate, "3000/tcp")
        require(re.fullmatch(r"127\.0\.0\.1:[1-9]\d{0,4}", binding), "预览端口不在回环地址")
        smoke("http://" + binding, sha)
        require(inspect(candidate) == (sha, True, 0), "候选容器运行异常")
    finally:
        docker("rm", "-f", candidate)


def save(path, data):
    # 先同步内容，再替换并同步目录，避免断电时只留下半份恢复记录。
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(data, f)
        f.flush()
        os.fsync(f.fileno())
    tmp.replace(path)
    # Windows 开发机只能运行离线测试。Linux 发布机仍要同步目录项。
    if os.name == "nt":
        return
    fd = os.open(path.parent, os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


class Release:
    def __init__(self, path, name=LIVE, port=PORT, public=SITE):
        self.path = path
        self.name = name
        self.port = port
        self.public = public
        self.origin = f"http://127.0.0.1:{port}"
        self.state = json.loads(path.read_text()) if path.exists() else {}

    def record(self, **fields):
        data = dict(self.state, **fields)
        save(self.path, data)
        self.state = data

    def verify(self, container, sha, fresh=False):
        smoke(self.origin, sha)
        if self.public:
            smoke(self.public, sha)
        version, running, restarts = inspect(container, self.port)
        require(identity(self.name) == container and version == sha and running, "在线容器发生变化")
        require(not fresh or restarts == 0, "新容器发生重启")

    def restore(self):
        tx = self.state["pending"]
        old, new = tx["old"], tx["new"]
        require(valid_id(old) and valid_id(new) and old != new, "回退标识无效")
        backup = self.name + "-prev-" + new[:12]
        live = identity(self.name)
        require(live in (old, new, ""), "检测到未登记的发布，停止自动操作")
        require(live == old or identity(backup) == old, "保留的旧容器已变化")
        require(inspect(old, self.port)[0] == tx["previous"], "原版本不匹配")
        if live == new:
            require(inspect(new, self.port)[0] == tx["revision"], "待回退版本不匹配")
            if inspect(new)[1]:
                docker("stop", "-t", "8", new)
            docker("rename", new, self.name + "-failed-" + new[:12])
        if live != old:
            docker("rename", old, self.name)
        if not inspect(old)[1]:
            docker("start", old)
        self.verify(old, tx["previous"])
        stable = self.state.get("stable")
        self.record(pending=None, failed=tx["revision"], stable=None if stable == tx else stable)
        print("已恢复先前版本", tx["previous"], flush=True)

    def switch(self, old, previous, image, sha, public_dsn):
        require(identity(self.name) == old and inspect(old, self.port)[:2] == (previous, True),
                "切换前原容器已变化")
        new = create(image, self.port)
        try:
            require(inspect(new, self.port) == (sha, False, 0), "要切换的容器版本异常")
            # 冷构建期间可能出现合并、撤销批准、检查重跑或规则变动。
            authorize(sha)
            # 构建期间可能新增关机计划。到此处仍可仅移除停机的候选容器。
            check_window()
            require(public_sentry_dsn() == public_dsn, "构建期间监控配置已变化，请重新构建")
            require(identity(self.name) == old, "发布期间原容器已变化")
            tx = dict(old=old, previous=previous, new=new, revision=sha)
            self.record(pending=tx)
        except BaseException:
            docker("rm", new)
            raise
        try:
            docker("rename", old, self.name + "-prev-" + new[:12])
            docker("stop", "-t", "8", old)
            docker("rename", new, self.name)
            docker("start", new)
            self.verify(new, sha, fresh=True)
            self.record(pending=None, failed=None, stable=tx)
        except BaseException:
            self.restore()
            raise
        print("新版本验收通过", sha, flush=True)

    def operate(self, action, expected=None):
        if self.state.get("pending"):
            require(action == "run", "上次发布中断，请先执行 run 恢复服务")
            self.restore()
            return
        old = identity(self.name)
        version, running, _ = inspect(old, self.port)
        require(running, "在线服务未运行")
        if action == "rollback":
            tx = self.state.get("stable")
            require(tx and tx["new"] == old and tx["revision"] == version == expected,
                    "回退请求与当前版本或记录不一致")
            self.record(pending=tx)
            self.restore()
            return

        # 配置错误不归咎于代码版本，也不影响手工回退与中断恢复。
        public_dsn = public_sentry_dsn()
        sha = current_head()
        if sha == version:
            if action == "check":
                self.verify(old, version)
            print("当前已是主线版本", sha, flush=True)
            return
        if action == "retry":
            require(sha == expected == self.state.get("failed"), "指定版本不在暂停列表")
        else:
            require(sha != self.state.get("failed"), "此版本已暂停，请检查发布记录")
        # 维护延期不是代码失败。不要写入失败版本，也不要阻止中断恢复和人工回退。
        check_window()
        number = authorize(sha)
        print(f"PR #{number} 满足发布条件 {sha}", flush=True)
        if action == "check":
            return
        try:
            image = build(self.path.parent, version, sha, public_dsn=public_dsn)
            preview(image, sha)
        except (Exception, KeyboardInterrupt):
            self.record(failed=sha)
            raise
        self.verify(old, version)
        self.switch(old, version, image, sha, public_dsn)


def main():
    import fcntl

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["check", "run", "retry", "rollback"])
    parser.add_argument("expected", nargs="?")
    args = parser.parse_args()
    if args.action in ("retry", "rollback"):
        require(valid_sha(args.expected), "需要指定完整版本号")
    else:
        require(args.expected is None, "检查和发布只跟踪公开主线")
    os.umask(0o077)
    require(os.getuid() != 0, "请使用专用非 root 用户")
    STATE.mkdir(mode=0o700, exist_ok=True)
    require(not STATE.is_symlink() and STATE.stat().st_uid == os.getuid()
            and STATE.stat().st_mode & 0o077 == 0, "状态目录权限不正确")
    with (STATE / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        Release(STATE / "state.json").operate(args.action, args.expected)


if __name__ == "__main__":
    main()
