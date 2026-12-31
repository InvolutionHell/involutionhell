"""用内存中的 GitHub 响应核对发布依据，不访问网络。"""

import io
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

import github_gate as gate


SHA = "a" * 40
HEAD = "b" * 40
OLD = "c" * 40
REPO = 1054932976
ACTIONS = 15368


def review(state="APPROVED", commit=HEAD, reviewer=22, kind="User"):
    return {
        "state": state,
        "commit_id": commit,
        "user": {"id": reviewer, "type": kind},
    }


class ReleaseGateTests(unittest.TestCase):
    def setUp(self):
        # 即使某个用例忘了注入 get，也不能误发真实请求。
        guard = patch.object(gate, "build_opener", side_effect=AssertionError("禁止联网"))
        guard.start()
        self.addCleanup(guard.stop)
        self.commit = {"sha": SHA, "commit": {"verification": {"verified": True}}}
        self.context = {"context": "P0 CI", "integration_id": ACTIONS}
        self.status_rule = {
            "strict_required_status_checks_policy": True,
            "required_status_checks": [self.context],
        }
        self.review_rule = {
            "required_approving_review_count": 1,
            "dismiss_stale_reviews_on_push": True,
            "require_last_push_approval": True,
            "required_review_thread_resolution": True,
        }
        self.rules = [
            {"type": "required_status_checks", "parameters": self.status_rule},
            {"type": "pull_request", "parameters": self.review_rule},
            {"type": "non_fast_forward"},
        ]
        self.pr = {
            "number": 42,
            "merged_at": "2026-12-30T10:00:00Z",
            "merge_commit_sha": SHA,
            "base": {"ref": "main", "repo": {"id": REPO}},
            "head": {"sha": HEAD},
            "user": {"id": 11},
        }
        self.pulls = [self.pr]
        self.reviews = [review()]
        self.runs = []
        self.checks = []
        for workflow, path, name, job, suite in [
            (476017845, "p0-ci.yml", "P0 CI", "P0 CI", 71),
            (188451739, "deploy.yml", "Build Check", "build", 72),
        ]:
            self.runs.append({
                "workflow_id": workflow, "path": ".github/workflows/" + path,
                "name": name, "run_number": 10, "run_attempt": 1,
                "repository": {"id": REPO}, "head_repository": {"id": REPO},
                "event": "push", "head_sha": SHA, "head_branch": "main",
                "status": "completed", "conclusion": "success",
                "check_suite_id": suite,
            })
            self.checks.append({
                "app": {"id": ACTIONS}, "head_sha": SHA, "name": job,
                "status": "completed", "conclusion": "success",
                "check_suite": {"id": suite},
            })

    def get(self, path):
        url = urlsplit(path)
        if url.path == "actions/runs":
            self.assertEqual(parse_qs(url.query), {
                "event": ["push"], "branch": ["main"],
                "head_sha": [SHA], "per_page": ["100"],
            })
            return {"workflow_runs": self.runs}
        return {
            "commits/main": self.commit,
            "rules/branches/main": self.rules,
            f"commits/{SHA}/pulls?per_page=100": self.pulls,
            "pulls/42/reviews?per_page=100": self.reviews,
            f"commits/{SHA}/check-runs?per_page=100": {"check_runs": self.checks},
        }[path]

    def blocked(self, sha=SHA):
        with self.assertRaises(gate.ReleaseBlocked):
            gate.authorize(sha, get=self.get)

    def reject_changes(self, target, **changes):
        for field, value in changes.items():
            with self.subTest(field=field, value=value), patch.dict(target, {field: value}):
                self.blocked()

    def test_authorize_uses_current_approval_and_ignores_comments(self):
        self.reviews = [review("CHANGES_REQUESTED", OLD), review(), review("COMMENTED")]
        self.assertEqual(gate.authorize(SHA, get=self.get), 42)

    def test_recheck_head_and_signature_before_switch(self):
        self.assertEqual(gate.authorize(SHA, get=self.get), 42)
        self.reject_changes(self.commit, sha=OLD)
        self.reject_changes(self.commit["commit"]["verification"], verified=False)
        for invalid in [None, SHA[:7], SHA + "\n", "z" * 40]:
            with self.subTest(sha=invalid):
                self.blocked(invalid)

    def test_rules_must_require_trusted_checks_and_reviews(self):
        self.reject_changes(self.context, context="build", integration_id=999)
        self.reject_changes(self.status_rule, strict_required_status_checks_policy=False)
        self.reject_changes(
            self.review_rule,
            required_approving_review_count=0,
            dismiss_stale_reviews_on_push=False,
            require_last_push_approval=False,
            required_review_thread_resolution=False,
        )
        self.rules.pop()
        self.blocked()

    def test_unique_merged_pull_request_in_expected_repository(self):
        self.reject_changes(self.pr, merged_at=None, merge_commit_sha=OLD, number=0)
        self.reject_changes(self.pr["base"], ref="feature", repo={"id": 999})
        self.reject_changes(self.pr["head"], sha=HEAD[:7])
        self.pulls.append(dict(self.pr, number=43))
        self.blocked()

    def test_approval_must_be_independent_and_for_latest_head(self):
        for decisions in [
            [], [review(commit=OLD)], [review(commit=SHA)],
            [review(reviewer=11)], [review(kind="Bot")], [dict(review(), user=None)],
            [review(), review("DISMISSED")],
            [review(), review("CHANGES_REQUESTED"), review("COMMENTED")],
        ]:
            with self.subTest(reviews=decisions):
                self.reviews = decisions
                self.blocked()

    def test_only_trusted_main_push_runs_qualify(self):
        for run in self.runs:
            with self.subTest(workflow=run["name"]):
                self.reject_changes(
                    run, repository={"id": 999}, head_repository={"id": 999},
                    head_branch="feature", head_sha=OLD, event="pull_request",
                    path=".github/workflows/other.yml", name="Other", workflow_id=999,
                    status="in_progress", conclusion="cancelled",
                )
                self.reject_changes(run, event="workflow_dispatch")

    def test_latest_run_and_attempt_win_regardless_of_api_order(self):
        for newer in [
            {"run_number": 11, "status": "queued", "conclusion": None},
            {"run_attempt": 2, "conclusion": "failure"},
        ]:
            for first in (True, False):
                with self.subTest(newer=newer, first=first):
                    # 旧运行成功，新的主线运行或重跑尚未通过。
                    latest = dict(self.runs[0], **newer)
                    self.runs.insert(0 if first else len(self.runs), latest)
                    self.blocked()
                    self.runs.remove(latest)

    def test_required_job_must_succeed_in_its_own_check_suite(self):
        for check in self.checks:
            with self.subTest(job=check["name"]):
                self.reject_changes(
                    check, app={"id": 999}, head_sha=OLD, name="unrelated",
                    status="in_progress", conclusion="skipped", check_suite={"id": 999},
                )
                self.reject_changes(check, conclusion="neutral")

    def test_other_check_on_same_sha_cannot_replace_skipped_main_job(self):
        # 同一提交的 PR 任务也可能由 GitHub Actions 执行且名称相同。
        self.checks.append(dict(self.checks[0], check_suite={"id": 999}))
        self.checks[0]["conclusion"] = "skipped"
        self.blocked()

    def test_invalid_suite_ids_never_match(self):
        for invalid in [None, 0, -1, "71", True]:
            with self.subTest(suite=invalid):
                self.runs[0]["check_suite_id"] = invalid
                self.checks[0]["check_suite"] = {"id": invalid}
                self.blocked()

    def test_other_github_actions_checks_cannot_be_failing_or_pending(self):
        for status, conclusion in [("queued", None), ("completed", "failure")]:
            with self.subTest(status=status):
                self.checks.append(dict(
                    self.checks[0], name="extra", status=status, conclusion=conclusion,
                ))
                self.blocked()
                self.checks.pop()


class GitHubResponseTests(unittest.TestCase):
    def test_incomplete_or_redirected_evidence_is_blocked(self):
        with self.assertRaises(gate.ReleaseBlocked):
            gate.NoRedirect().redirect_request()
        for status, link in [(200, '<https://example.invalid/>; rel="next"'), (503, "")]:
            with self.subTest(status=status), patch.object(gate, "build_opener") as opener:
                response = io.BytesIO(b"[]")
                response.status = status
                response.headers = {"Link": link}
                opener.return_value.open.return_value = response
                with self.assertRaises(gate.ReleaseBlocked):
                    gate.github("rules/branches/main")

    def test_reads_original_repository_without_credentials(self):
        with patch.object(gate, "build_opener") as opener:
            response = io.BytesIO(b"[]")
            response.status = 200
            response.headers = {}
            opener.return_value.open.return_value = response
            self.assertEqual(gate.github("rules/branches/main"), [])
            request = opener.return_value.open.call_args.args[0]
            self.assertEqual(
                request.full_url,
                "https://api.github.com/repos/InvolutionHell/involutionhell/rules/branches/main",
            )
            self.assertEqual(request.get_method(), "GET")
            self.assertFalse(request.has_header("Authorization"))
