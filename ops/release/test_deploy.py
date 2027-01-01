"""用内存容器和临时日志验证中断与回滚。测试不需要网络或 Docker 守护进程。"""

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import deploy as app
from github_gate import ReleaseBlocked

OLD, NEW, OTHER = ("1" * 64, "2" * 64, "3" * 64)
BEFORE, AFTER = ("a" * 40, "b" * 40)
TEST_SERVICE = "ih-unit"
TEST_PORT = 13996
PUBLIC = "https://example.invalid"
BACKUP = TEST_SERVICE + "-prev-" + NEW[:12]
TX = dict(old=OLD, previous=BEFORE, new=NEW, revision=AFTER)


class DeployTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / "state.json"
        self.names = {OLD: TEST_SERVICE, NEW: "candidate"}
        self.health = {OLD: (BEFORE, True, 0), NEW: (AFTER, False, 0)}
        self.calls = []
        self.patch("identity", side_effect=self.identity)
        self.patch("inspect", side_effect=lambda cid, port=None: self.health[cid])
        self.patch("docker", side_effect=self.docker)
        self.create = self.patch("create", return_value=NEW)
        self.head = self.patch("current_head", return_value=AFTER)
        self.gate = self.patch("authorize", return_value=5)
        self.smoke = self.patch("smoke")
        self.build = self.patch("build", return_value="image")
        self.preview = self.patch("preview")
        self.window = self.patch("check_window")
        self.public_dsn = self.patch("public_sentry_dsn", return_value="")
        self.controller = self.reload()

    def patch(self, name, **kwargs):
        mocked = patch.object(app, name, **kwargs)
        self.addCleanup(mocked.stop)
        return mocked.start()

    def reload(self):
        return app.Release(self.path, TEST_SERVICE, TEST_PORT, PUBLIC)

    def identity(self, name):
        return next((key for key, value in self.names.items() if value == name), "")

    def docker(self, action, *args):
        self.calls.append((action, args))
        if action == "rename":
            cid, name = args
            self.assertFalse(self.identity(name))
            self.names[cid] = name
        elif action in ("start", "stop"):
            cid = args[-1]
            version, _, restarts = self.health[cid]
            self.health[cid] = (version, action == "start", restarts)
        elif action == "rm":
            self.assertFalse(self.health[args[-1]][1])
            del self.names[args[-1]]
        else:
            self.fail("未知 Docker 操作")

    def original(self):
        self.assertEqual(self.identity(TEST_SERVICE), OLD)
        self.assertTrue(self.health[OLD][1])
        self.assertFalse(self.health[NEW][1])

    def test_broken_sentry_setting_does_not_pause_revision_or_block_recovery(self):
        self.public_dsn.side_effect = ReleaseBlocked("监控配置错误")
        for action in ("check", "run"):
            with self.assertRaisesRegex(ReleaseBlocked, "监控配置错误"):
                self.controller.operate(action)
        self.build.assert_not_called()
        self.assertFalse(self.path.exists())
        self.original()
        self.public_dsn.side_effect = None
        self.controller.operate("run")
        self.public_dsn.side_effect = AssertionError("恢复不应读取监控配置")
        self.reload().operate("rollback", AFTER)
        self.original()
        self.reload().record(pending=TX)
        self.reload().operate("run")
        self.original()

    def test_changed_sentry_setting_cancels_cutover_and_can_rebuild(self):
        dsn = "https://" + "a" * 32 + "@alerts.example.invalid/42"
        self.public_dsn.side_effect = [dsn, "", "", ""]
        with self.assertRaisesRegex(ReleaseBlocked, "监控配置已变化"):
            self.controller.operate("run")
        self.assertEqual(self.build.call_args.kwargs["public_dsn"], dsn)
        self.assertEqual(self.calls, [("rm", (NEW,))])
        self.assertFalse(self.path.exists())
        self.original()
        self.controller.operate("run")
        self.assertEqual(self.build.call_args.kwargs["public_dsn"], "")
        self.assertEqual(self.identity(TEST_SERVICE), NEW)
        self.assertNotIn(dsn, self.path.read_text())

    def test_maintenance_does_not_pause_a_valid_revision(self):
        self.window.side_effect = ReleaseBlocked("计划重启")
        for action in ("check", "run"):
            with self.assertRaisesRegex(ReleaseBlocked, "计划重启"):
                self.controller.operate(action)
        self.build.assert_not_called()
        self.assertFalse(self.path.exists())
        self.original()
        self.window.side_effect = None
        self.controller.operate("run")
        self.assertEqual(self.identity(TEST_SERVICE), NEW)

    def test_schedule_changed_during_build(self):
        self.window.side_effect = [None, ReleaseBlocked("计划重启")]
        with self.assertRaisesRegex(ReleaseBlocked, "计划重启"):
            self.controller.operate("run")
        self.assertEqual(self.gate.call_count, 2)
        self.assertEqual(self.calls, [("rm", (NEW,))])
        self.assertFalse(self.path.exists())
        self.original()

    def test_recovery_and_rollback_remain_available_during_maintenance(self):
        self.controller.operate("run")
        self.window.side_effect = AssertionError("恢复不应依赖维护时间查询")
        self.reload().operate("rollback", AFTER)
        self.original()
        self.reload().record(pending=TX)
        self.reload().operate("run")
        self.original()

    def test_maintenance_preserves_retry_marker(self):
        self.controller.record(failed=AFTER)
        self.window.side_effect = ReleaseBlocked("即将维护")
        with self.assertRaisesRegex(ReleaseBlocked, "即将维护"):
            self.controller.operate("retry", AFTER)
        self.assertEqual(self.reload().state, {"failed": AFTER})
        self.build.assert_not_called()
        self.original()

    def test_interrupted_build_pauses_until_explicit_retry(self):
        self.build.side_effect = KeyboardInterrupt()
        with self.assertRaises(KeyboardInterrupt):
            self.controller.operate("run")
        self.original()
        self.preview.assert_not_called()
        self.assertEqual(self.reload().state, {"failed": AFTER})
        with self.assertRaises(ReleaseBlocked):
            self.reload().operate("run")
        self.build.side_effect = None
        self.reload().operate("retry", AFTER)
        self.assertEqual(self.identity(TEST_SERVICE), NEW)

    def test_matching_version_does_not_rebuild(self):
        self.head.return_value = BEFORE
        self.controller.operate("check")
        self.assertEqual(self.smoke.call_count, 2)
        self.controller.operate("run")
        self.build.assert_not_called()
        self.gate.assert_not_called()
        self.assertFalse(self.calls)

    def test_check_never_switches(self):
        self.controller.operate("check")
        self.gate.assert_called_once_with(AFTER)
        self.build.assert_not_called()
        self.assertFalse(self.calls)

    def test_changed_head_cancels_before_cutover(self):
        self.gate.side_effect = [1, ReleaseBlocked("主线有更新")]
        with self.assertRaises(ReleaseBlocked):
            self.controller.operate("run")
        self.original()
        self.assertEqual(self.calls, [("rm", (NEW,))])

    def test_preflight_failure_pauses_only_that_revision(self):
        self.preview.side_effect = RuntimeError("预览失败")
        with self.assertRaises(RuntimeError):
            self.controller.operate("run")
        self.original()
        self.assertFalse(self.calls)
        for action, sha in [("run", None), ("retry", BEFORE)]:
            with self.assertRaises(ReleaseBlocked):
                self.reload().operate(action, sha)
        self.preview.side_effect = None
        self.reload().operate("retry", AFTER)
        self.assertEqual(self.identity(TEST_SERVICE), NEW)
        self.assertIsNone(self.reload().state["failed"])

    def test_rollback_uses_persisted_id_and_expected_revision(self):
        self.controller.operate("run")
        self.assertEqual(self.gate.call_count, 2)
        self.assertEqual(self.identity(BACKUP), OLD)
        self.assertEqual(self.identity(TEST_SERVICE), NEW)
        self.assertEqual(json.loads(self.path.read_text())["stable"], TX)
        with self.assertRaises(ReleaseBlocked):
            self.reload().operate("rollback", BEFORE)
        self.assertTrue(self.health[NEW][1])
        self.reload().operate("rollback", AFTER)
        self.original()
        self.assertIsNone(self.reload().state["stable"])
        self.assertEqual(self.reload().state["failed"], AFTER)

    def test_public_failure_restores_immediately(self):
        def failed(origin, revision):
            if origin == PUBLIC and revision == AFTER:
                raise RuntimeError("公网版本不一致")

        self.smoke.side_effect = failed
        with self.assertRaisesRegex(RuntimeError, "公网"):
            self.controller.operate("run")
        self.original()
        self.assertEqual(self.reload().state["failed"], AFTER)
        self.assertIsNone(self.reload().state["pending"])
        self.smoke.assert_called_with(PUBLIC, BEFORE)

    def test_restart_during_verification_rolls_back(self):
        def restarted(_origin, revision):
            if revision == AFTER:
                self.health[NEW] = (AFTER, True, 1)

        self.smoke.side_effect = restarted
        with self.assertRaises(ReleaseBlocked):
            self.controller.operate("run")
        self.original()

    def test_recover_after_interruption_at_each_step(self):
        for step in range(5):
            with self.subTest(step):
                self.names = {OLD: BACKUP if step >= 1 else TEST_SERVICE,
                              NEW: TEST_SERVICE if step >= 3 else "candidate"}
                self.health = {OLD: (BEFORE, step < 2, 0), NEW: (AFTER, step >= 4, 0)}
                self.controller.record(pending=TX)
                self.reload().operate("run")
                self.original()
                self.assertIsNone(self.reload().state["pending"])
        self.head.assert_not_called()

    def test_unknown_live_id_is_untouched(self):
        self.controller.record(pending=TX)
        self.names = {OLD: BACKUP, NEW: "candidate", OTHER: TEST_SERVICE}
        with self.assertRaises(ReleaseBlocked):
            self.reload().operate("run")
        self.assertFalse(self.calls)
        self.assertEqual(self.reload().state["pending"], TX)

    def test_incorrect_backup_revision_is_untouched(self):
        self.controller.record(pending=TX)
        self.names = {OLD: BACKUP, NEW: TEST_SERVICE}
        self.health[OLD] = ("c" * 40, False, 0)
        with self.assertRaises(ReleaseBlocked):
            self.reload().operate("run")
        self.assertFalse(self.calls)

    def test_interrupted_restoration_can_be_retried(self):
        self.controller.record(pending=TX)
        self.smoke.side_effect = RuntimeError("恢复验收暂不可用")
        with self.assertRaises(RuntimeError):
            self.reload().operate("run")
        self.assertEqual(self.reload().state["pending"], TX)
        self.smoke.side_effect = None
        self.reload().operate("run")
        self.assertIsNone(self.reload().state["pending"])
        self.original()
