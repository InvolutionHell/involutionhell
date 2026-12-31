"""固定站点的拉取式发布。主机只执行已经独立安装的控制器。"""

import argparse
import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path

from github_gate import REPO, authorize, current_head, require, valid_sha
from smoke import SITE, smoke

HERE = Path(__file__).resolve().parent
STATE = Path("/var/lib/ih-release")
LIVE = "involutionhell-frontend"
LABEL = "org.opencontainers.image.revision"
PORT = 3100


def docker(*args):
    return subprocess.check_output(["docker", *args], text=True, timeout=60).strip()


def valid_id(value):
    return isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value) is not None


def identity(name):
    value = docker("container", "ls", "-aq", "--no-trunc", "--filter", f"name=^/{name}$")
    require(not value or valid_id(value), "容器名称不唯一")
    return value


def inspect(container, port=None):
    require(valid_id(container), "缺少容器标识")
    data = json.loads(docker("container", "inspect", container))[0]
    sha = data["Config"]["Labels"][LABEL]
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
            and "no-new-privileges" in data["HostConfig"]["SecurityOpt"],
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


def build(work, old_sha, sha):
    memory = next(line for line in Path("/proc/meminfo").read_text().splitlines()
                  if line.startswith("MemAvailable:"))
    require(int(memory.split()[1]) >= 10 * 1024 ** 2, "内存不足，保留在线版本")
    require(shutil.disk_usage(work).free >= 12 * 1024 ** 3, "磁盘不足，保留在线版本")
    with tempfile.TemporaryDirectory(dir=work, prefix="build-") as folder:
        root = Path(folder)
        source = root / "source"
        git = ["git", "-c", "credential.helper=", "-c", "http.followRedirects=false",
               "-c", "core.hooksPath=/dev/null"]
        env = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": folder,
               "GIT_TERMINAL_PROMPT": "0", "GIT_CONFIG_NOSYSTEM": "1"}
        subprocess.run(
            [*git, "clone", "--quiet", "--no-tags", "--single-branch", "--branch", "main",
             f"https://github.com/{REPO}.git", source], check=True, timeout=480, env=env,
        )
        actual = subprocess.check_output([*git, "rev-parse", "HEAD"], cwd=source, text=True, env=env)
        require(actual.strip() == sha, "下载过程中主线已更新")
        subprocess.run([*git, "merge-base", "--is-ancestor", old_sha, sha],
                       cwd=source, check=True, timeout=30, env=env)
        subprocess.run(["bash", HERE / "build.sh", sha], cwd=root, check=True, timeout=2700)
        image = (root / "image.id").read_text().strip()
        require(re.fullmatch(r"sha256:[0-9a-f]{64}", image), "构建产物标识不正确")
        fmt = '{{index .Config.Labels "' + LABEL + '"}}'
        require(docker("image", "inspect", "-f", fmt, image) == sha, "镜像标签不匹配")
        return image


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

    def switch(self, old, previous, image, sha):
        require(identity(self.name) == old and inspect(old, self.port)[:2] == (previous, True),
                "切换前原容器已变化")
        new = create(image, self.port)
        try:
            require(inspect(new, self.port) == (sha, False, 0), "要切换的容器版本异常")
            # 冷构建期间可能出现合并、撤销批准、检查重跑或规则变动。
            authorize(sha)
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
        number = authorize(sha)
        print(f"PR #{number} 满足发布条件 {sha}", flush=True)
        if action == "check":
            return
        try:
            image = build(self.path.parent, version, sha)
            preview(image, sha)
        except Exception:
            self.record(failed=sha)
            raise
        self.verify(old, version)
        self.switch(old, version, image, sha)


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
