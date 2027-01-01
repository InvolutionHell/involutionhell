"""离线模拟构建中断、容器身份和挂载清理，不启动任何外部进程。"""

import io
import os
import signal
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, call, patch

import deploy
from github_gate import ReleaseBlocked

OLD, SHA, CID = "a" * 40, "b" * 40, "c" * 64
IMAGE = "sha256:" + "d" * 64


class BuildTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.work = Path(directory.name)
        self.mock(deploy, "PUBLIC_SENTRY", new=self.work / "sentry-public.dsn")
        read = Path.read_text
        self.mock(Path, "read_text", autospec=True, side_effect=lambda path:
                  "MemAvailable: 20000000 kB" if path == Path("/proc/meminfo") else read(path))
        self.mock(deploy.shutil, "disk_usage", return_value=Mock(free=20 * 1024 ** 3))
        self.mock(subprocess, "run")
        self.mock(subprocess, "check_output", return_value=SHA)
        self.mock(subprocess, "Popen", side_effect=self.launch)
        self.mock(signal, "SIGKILL", new=9, create=True)
        self.term = self.mock(signal, "signal", return_value=signal.SIG_DFL)
        self.group = self.mock(deploy.os, "killpg", create=True, side_effect=self.killpg)
        self.docker = self.mock(deploy, "docker", side_effect=self.command)
        self.stderr = self.mock(deploy.sys, "stderr", new=io.StringIO())
        self.rows = []
        self.outcome = 0
        self.pending = False
        self.recorded = CID

    def mock(self, obj, name, **options):
        mock = patch.object(obj, name, **options)
        self.addCleanup(mock.stop)
        return mock.start()

    def launch(self, args, *, cwd, start_new_session, env):
        self.build_env = env
        self.root = cwd
        self.assertTrue(start_new_session)
        self.assertRegex(cwd.name, "^ih-build-" + SHA[:12] + "-[a-f0-9]{32}$")
        self.assertEqual(args, ["bash", deploy.HERE / "build.sh", SHA, cwd.name])
        (cwd / "image.id").write_text(IMAGE)
        if self.pending:
            (cwd / "launching").touch()
        if self.recorded:
            (cwd / "build.cid").write_text(self.recorded)
        self.process = Mock(pid=1234, args=args, returncode=None)

        def wait(*, timeout):
            if timeout == 2700:
                if self.outcome == "term":
                    self.term.call_args.args[1](signal.SIGTERM, None)
                if isinstance(self.outcome, BaseException):
                    raise self.outcome
                self.process.returncode = self.outcome
            else:
                self.assertEqual(timeout, 5)
                self.process.returncode = -9
            return self.process.returncode

        self.process.wait.side_effect = wait
        return self.process

    def killpg(self, pid, sig):
        self.assertEqual(pid, self.process.pid)
        if sig == 0:
            raise ProcessLookupError

    def command(self, *args, timeout=60):
        self.assertTrue(self.root.is_dir())
        if args[:2] == ("image", "inspect"):
            return SHA
        self.assertIn(call(1234, 0), self.group.call_args_list)
        if args[0] == "rm":
            self.assertEqual(args, ("rm", "-f", CID))
        else:
            self.assertEqual(args[:2], ("container", "ls"))
            self.assertIn("label=io.involutionhell.build=" + self.root.name, args)
            self.assertIn("--no-trunc", args)
        self.assertLessEqual(timeout, 20)
        row = self.rows.pop(0)
        if isinstance(row, Exception):
            raise row
        return row.format(job=self.root.name)

    def test_missing_sentry_file_ignores_inherited_settings(self):
        self.rows = [""]
        with patch.dict(os.environ, {"SENTRY_AUTH_TOKEN": "private-test",
                                    "SENTRY_DSN": "private-test",
                                    "NEXT_PUBLIC_SENTRY_DSN": "unexpected-test",
                                    "IH_VERIFIED_SENTRY_DSN": "unexpected-test"}):
            self.assertEqual(deploy.build(self.work, OLD, SHA), IMAGE)
        self.assertEqual(self.build_env["IH_VERIFIED_SENTRY_DSN"], "")
        self.assertNotIn("SENTRY_AUTH_TOKEN", self.build_env)
        self.assertNotIn("SENTRY_DSN", self.build_env)
        self.assertNotIn("NEXT_PUBLIC_SENTRY_DSN", self.build_env)

    def test_configured_sentry_is_forwarded_only_to_builder(self):
        self.rows = [""]
        dsn = "https://" + "a" * 32 + "@o42.ingest.example.invalid/123"
        deploy.PUBLIC_SENTRY.write_bytes((dsn + "\r\n").encode())
        value = deploy.public_sentry_dsn()
        self.assertEqual(deploy.build(self.work, OLD, SHA, public_dsn=value), IMAGE)
        self.assertEqual(self.build_env["IH_VERIFIED_SENTRY_DSN"], dsn)
        self.assertNotIn(dsn, repr(self.process.args))
        self.assertNotIn(dsn, repr(subprocess.run.call_args_list))
        self.assertNotIn(dsn, repr(self.docker.call_args_list))
        self.assertNotIn(dsn, self.stderr.getvalue())

    def test_public_sentry_allows_self_hosted_path_without_credentials(self):
        dsn = "https://" + "b" * 32 + "@alerts.example.invalid:8443/sentry/42/"
        deploy.PUBLIC_SENTRY.write_bytes(dsn.encode())
        self.assertEqual(deploy.public_sentry_dsn(), dsn[:-1])

    def test_invalid_sentry_stops_before_clone_without_printing_input(self):
        key = "c" * 32
        good = f"https://{key}@alerts.invalid/42"
        for value in ("", "private-test", good.replace("https:", "http:"),
                      good.replace("@", ":private-test@"), good + "?token=private-test",
                      good + "#private-test", good + "\nNEXT_PUBLIC_SITE_URL=other",
                      good.replace("/42", ":65536/42"), good.replace("/42", "/not-a-project"),
                      good.replace("alerts.", "alerts.."), good + "\x00", good * 30):
            with self.subTest(length=len(value)), self.assertRaises(ReleaseBlocked) as error:
                deploy.PUBLIC_SENTRY.write_bytes(value.encode())
                deploy.public_sentry_dsn()
            self.assertNotIn("private-test", str(error.exception) + self.stderr.getvalue())
            self.assertNotIn(key, str(error.exception) + self.stderr.getvalue())
        subprocess.run.assert_not_called()
        subprocess.Popen.assert_not_called()

    def test_non_file_sentry_config_is_rejected(self):
        deploy.PUBLIC_SENTRY.mkdir()
        with self.assertRaises(ReleaseBlocked):
            deploy.public_sentry_dsn()

    @unittest.skipUnless(hasattr(os, "O_NOFOLLOW"), "只在支持禁止跟随链接的平台执行")
    def test_sentry_symlink_does_not_reuse_another_file(self):
        deploy.PUBLIC_SENTRY.symlink_to(self.work / "unrelated")
        with self.assertRaises(ReleaseBlocked):
            deploy.public_sentry_dsn()

    def test_timeout_removes_only_this_job_before_cleanup_and_retry_uses_new_name(self):
        self.outcome = subprocess.TimeoutExpired("build.sh", 2700)
        self.pending = True
        self.rows = [CID + " {job}", CID, ""]
        with self.assertRaises(subprocess.TimeoutExpired):
            deploy.build(self.work, OLD, SHA)
        previous = self.root
        self.assertFalse(previous.exists())
        self.assertFalse(self.rows)
        self.assertEqual(self.group.call_args_list, [call(1234, 9), call(1234, 0)])
        self.assertEqual(self.process.wait.call_args_list, [call(timeout=2700), call(timeout=5)])
        self.outcome, self.pending, self.rows = 0, False, [""]
        self.assertEqual(deploy.build(self.work, OLD, SHA), IMAGE)
        self.assertNotEqual(self.root, previous)
        self.assertFalse(self.root.exists())

    def test_interrupt_during_packaging_reaps_pipeline_without_removing_any_container(self):
        for outcome, error in [("term", ReleaseBlocked), (KeyboardInterrupt(), KeyboardInterrupt)]:
            with self.subTest(error=error):
                self.outcome, self.rows = outcome, [""]
                with self.assertRaises(error):
                    deploy.build(self.work, OLD, SHA)
                self.assertFalse(self.root.exists())
                self.group.assert_any_call(1234, 9)
                self.term.assert_called_with(signal.SIGTERM, signal.SIG_DFL)
        self.assertFalse(any(c.args[0] == "rm" for c in self.docker.call_args_list))

    def test_unconfirmed_removal_keeps_mounts_and_original_failure(self):
        self.outcome = subprocess.TimeoutExpired("build.sh", 2700)
        self.rows = [CID + " {job}", subprocess.TimeoutExpired("rm", 20), CID + " {job}"]
        with self.assertRaises(subprocess.TimeoutExpired) as caught:
            deploy.build(self.work, OLD, SHA)
        self.assertIs(caught.exception, self.outcome)
        self.assertTrue(self.root.is_dir())
        self.assertIn(self.root.name, self.stderr.getvalue())

    def test_auto_remove_race_requires_fresh_confirmation(self):
        self.rows = [CID + " {job}", subprocess.CalledProcessError(1, "rm"), ""]
        self.assertEqual(deploy.build(self.work, OLD, SHA), IMAGE)
        self.assertFalse(self.rows)
        self.assertFalse(self.root.exists())

    def test_ambiguous_or_foreign_identity_never_allows_removal_or_release(self):
        for row in [CID + " " + deploy.LIVE, "e" * 64 + " {job}", CID[:12] + " {job}",
                    CID + " {job}\n" + CID + " other"]:
            with self.subTest(row=row):
                self.rows = [row]
                with self.assertRaises(ReleaseBlocked):
                    deploy.build(self.work, OLD, SHA)
                self.assertTrue(self.root.is_dir())
        self.assertFalse(any(c.args[0] == "rm" for c in self.docker.call_args_list))

    def test_unknown_creation_or_lingering_client_retains_directory(self):
        self.pending, self.recorded, self.rows = True, "", [""]
        with self.assertRaises(ReleaseBlocked):
            deploy.build(self.work, OLD, SHA)
        self.assertTrue(self.root.exists())
        self.pending, self.rows = False, [""]
        self.group.side_effect = None
        with patch.object(deploy.time, "monotonic", side_effect=[0, 6]):
            with self.assertRaises(ReleaseBlocked):
                deploy.build(self.work, OLD, SHA)
        self.assertTrue(self.root.exists())
