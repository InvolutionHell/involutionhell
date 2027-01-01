"""只读取 GitHub 公共数据。发布所需的任一证据缺失时保留当前版本。"""

import json
import re
from urllib.parse import urlencode
from urllib.request import HTTPRedirectHandler, Request, build_opener

REPO = "InvolutionHell/involutionhell"
REPO_ID = 1054932976
ACTIONS_APP = 15368
BRANCH = "main"
REQUIRED = {
    476017845: (".github/workflows/p0-ci.yml", "P0 CI", "P0 CI"),
    188451739: (".github/workflows/deploy.yml", "Build Check", "build"),
}


class ReleaseBlocked(RuntimeError):
    """缺少发布依据，不能切换。"""


def require(condition, message):
    if not condition:
        raise ReleaseBlocked(message)


def valid_sha(value):
    return isinstance(value, str) and re.fullmatch("[a-f0-9]{40}", value) is not None


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise ReleaseBlocked("仓库或接口已重定向，请重新核实发布来源")


def github(path):
    request = Request(
        f"https://api.github.com/repos/{REPO}/{path}",
        headers={
            "User-Agent": "involutionhell-release",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        },
    )
    with build_opener(NoRedirect).open(request, timeout=20) as response:
        require(response.status == 200, "GitHub 未返回成功状态")
        require('rel="next"' not in response.headers.get("Link", ""), "GitHub 返回多页，需重新核验")
        return json.load(response)


def current_head(get=github):
    commit = get("commits/" + BRANCH)
    sha = commit.get("sha")
    require(valid_sha(sha), "无法确认主线提交")
    require(commit["commit"]["verification"]["verified"] is True, "提交签名未通过 GitHub 验证")
    return sha


def check_rules(rules):
    checks = [r["parameters"] for r in rules if r["type"] == "required_status_checks"]
    review = [r["parameters"] for r in rules if r["type"] == "pull_request"]
    require(
        any(
            c["strict_required_status_checks_policy"] is True
            and any(
                entry.get("integration_id") == ACTIONS_APP and entry.get("context") == "P0 CI"
                for entry in c["required_status_checks"]
            )
            for c in checks
        ),
        "主线已不再强制要求受信的 P0 CI",
    )
    require(
        any(
            p["required_approving_review_count"] >= 1
            and p["dismiss_stale_reviews_on_push"] is True
            and p["require_last_push_approval"] is True
            and p["required_review_thread_resolution"] is True
            for p in review
        ),
        "主线审批规则不完整",
    )
    require(any(r["type"] == "non_fast_forward" for r in rules), "主线允许强推")


def check_approval(get, sha):
    matches = [
        p for p in get(f"commits/{sha}/pulls?per_page=100")
        if p.get("merged_at") and p.get("merge_commit_sha") == sha
        and p["base"]["ref"] == BRANCH and p["base"]["repo"]["id"] == REPO_ID
    ]
    require(len(matches) == 1, "主线提交缺少唯一的已合并 PR")
    pr = matches[0]
    number = pr["number"]
    require(isinstance(number, int) and number > 0, "PR 编号无效")
    head = pr["head"]["sha"]
    require(valid_sha(head), "PR 头提交无效")
    # GitHub 按提交时间顺序返回。评论不取消已有审批，撤销或要求修改会使旧批准失效。
    decisions = {}
    for item in get(f"pulls/{number}/reviews?per_page=100"):
        user = item.get("user") or {}
        reviewer = user.get("id")
        if not reviewer or user.get("type") != "User" or reviewer == pr["user"]["id"]:
            continue
        if item["state"] in ("APPROVED", "CHANGES_REQUESTED", "DISMISSED"):
            decisions[reviewer] = item["state"] == "APPROVED" and item["commit_id"] == head
    require(any(decisions.values()), "PR 最新提交尚无独立批准")
    return number


def check_ci(get, sha):
    query = urlencode({"branch": BRANCH, "event": "push", "head_sha": sha, "per_page": 100})
    runs = get(f"actions/runs?{query}")["workflow_runs"]
    checks = get(f"commits/{sha}/check-runs?per_page=100")["check_runs"]
    completed = set()
    for job in checks:
        if (job.get("app") or {}).get("id") != ACTIONS_APP or job.get("head_sha") != sha:
            continue
        require(
            job.get("status") == "completed" and job.get("conclusion") in ("success", "skipped", "neutral"),
            "仍有进行中或失败的 GitHub Actions 检查",
        )
        suite = (job.get("check_suite") or {}).get("id")
        if job.get("conclusion") == "success" and type(suite) is int and suite > 0:
            # 同一 SHA 可能触发多个工作流，不能借用别的运行里同名的检查。
            completed.add((suite, job["name"]))
    for identifier, (path, name, job) in REQUIRED.items():
        candidates = [r for r in runs if r.get("workflow_id") == identifier]
        require(candidates, f"找不到 {name} 的主线运行")
        run = max(candidates, key=lambda r: (r["run_number"], r["run_attempt"]))
        require(
            run["repository"]["id"] == REPO_ID and run["head_repository"]["id"] == REPO_ID
            and run["head_sha"] == sha and run["head_branch"] == BRANCH and run["event"] == "push"
            and run["path"] == path and run["name"] == name and run["status"] == "completed"
            and run["conclusion"] == "success" and type(run.get("check_suite_id")) is int
            and (run["check_suite_id"], job) in completed,
            f"{name} 缺少对应主线版本的成功记录",
        )


def authorize(sha, get=github):
    require(valid_sha(sha), "须提供完整的提交号")
    require(current_head(get) == sha, "主线已发生变化")
    check_rules(get("rules/branches/" + BRANCH))
    number = check_approval(get, sha)
    check_ci(get, sha)
    return number
