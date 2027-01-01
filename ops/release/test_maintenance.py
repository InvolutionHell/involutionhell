"""用合成的 logind 响应验证维护期间的发布判定，不安排实际重启。"""

import json
import subprocess
import unittest
from unittest.mock import patch

import deploy
from github_gate import ReleaseBlocked

NOW = 1_800_000_000_000_000
HOUR = 3_600_000_000


def response(mode="", when=2**64 - 1, preparing=False):
    return "\n".join((
        json.dumps({"type": "(st)", "data": [mode, when]}),
        json.dumps({"type": "b", "data": preparing}),
    ))


class MaintenanceTests(unittest.TestCase):
    def setUp(self):
        clock = patch.object(deploy.time, "time_ns", return_value=NOW * 1000)
        self.addCleanup(clock.stop)
        clock.start()
        command = patch.object(deploy.subprocess, "check_output", return_value=response())
        self.addCleanup(command.stop)
        self.read = command.start()

    def test_idle_read_is_bounded_and_does_not_change_schedule(self):
        deploy.check_window()
        self.read.assert_called_once()
        args, kwargs = self.read.call_args
        self.assertEqual(args[0][-2:], ["ScheduledShutdown", "PreparingForShutdown"])
        self.assertIn("get-property", args[0])
        self.assertLessEqual(kwargs["timeout"], 10)

    def test_outside_window(self):
        self.read.return_value = response("reboot", NOW + HOUR + 1)
        deploy.check_window()

    def test_preparing_or_imminent_shutdown_blocks(self):
        for state in (response(preparing=True), response("reboot", NOW + HOUR),
                      response("poweroff", NOW + 1), response("halt", NOW - 1),
                      response("reboot"), response("reboot", 0)):
            with self.subTest(state=state), self.assertRaises(ReleaseBlocked):
                self.read.return_value = state
                deploy.check_window()

    def test_corrupt_or_partial_response_cannot_signal_idle(self):
        for state in ("", "{}", "null\nnull", "bad", response() + "\n{}",
                      response().replace("(st)", "s"), response().replace('"b"', '"i"'),
                      response(when=NOW + 10 * HOUR), response(when=True),
                      response(when=-1), response(when="0"), response(mode=1),
                      response(when=2**64), response(preparing=0), response(preparing="false")):
            with self.subTest(state=state), self.assertRaises(ReleaseBlocked):
                self.read.return_value = state
                deploy.check_window()

    def test_unavailable_logind_blocks(self):
        for failure in (FileNotFoundError(), subprocess.TimeoutExpired("busctl", 5),
                        subprocess.CalledProcessError(1, "busctl")):
            with self.subTest(failure=failure), self.assertRaises(ReleaseBlocked):
                self.read.side_effect = failure
                deploy.check_window()
