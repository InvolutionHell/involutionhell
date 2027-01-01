"""既有容器偏离受支持的模板时，发布程序必须停止。"""

import json
import unittest
from unittest.mock import patch

import deploy
import smoke
from github_gate import ReleaseBlocked


class RuntimeTests(unittest.TestCase):
    def setUp(self):
        self.identifier = "1" * 64
        self.sha = "a" * 40
        self.image = {"User": "node", "Labels": {deploy.LABEL: self.sha}, "Env": ["PORT=3000"]}
        self.live = {
            "Id": self.identifier, "Image": "sha256:" + "c" * 64, "Mounts": [],
            "Config": dict(self.image), "RestartCount": 0, "State": {"Running": True},
            "HostConfig": {
                "Privileged": False, "NetworkMode": "bridge", "CapDrop": ["ALL"],
                "SecurityOpt": ["no-new-privileges"],
                "PortBindings": {"3000/tcp": [{"HostIp": "127.0.0.1", "HostPort": "3100"}]},
            },
        }

    def read(self):
        fixture = [json.dumps([self.live]), json.dumps([{"Config": self.image}])]
        with patch.object(deploy, "docker", side_effect=fixture):
            return deploy.inspect(self.identifier, 3100)

    def test_matching_template(self):
        self.assertEqual(self.read(), (self.sha, True, 0))

    def test_missing_or_null_labels_and_security_options_block_release(self):
        for section, field in [("Config", "Labels"), ("HostConfig", "SecurityOpt")]:
            for missing in (True, False):
                with self.subTest(field=field, missing=missing):
                    updated = dict(self.live[section], **{field: None})
                    if missing:
                        del updated[field]
                    with patch.dict(self.live, {section: updated}), self.assertRaises(ReleaseBlocked):
                        self.read()

    def test_extra_settings_are_not_dropped(self):
        for key, value in [("Env", ["CUSTOM=example"]), ("Cmd", ["example"])]:
            with self.subTest(key):
                self.live["Config"] = dict(self.image, **{key: value})
                with self.assertRaises(ReleaseBlocked):
                    self.read()

    def test_host_permissions_are_not_expanded(self):
        host = self.live["HostConfig"]
        for key, value in [("Privileged", True), ("NetworkMode", "host"),
                           ("CapDrop", []), ("SecurityOpt", []), ("PortBindings", {})]:
            with self.subTest(key):
                self.live["HostConfig"] = dict(host, **{key: value})
                with self.assertRaises(ReleaseBlocked):
                    self.read()

    def test_mounts_are_not_lost(self):
        self.live["Mounts"] = [{"Type": "volume"}]
        with self.assertRaises(ReleaseBlocked):
            self.read()

    def test_smoke_rejects_other_destinations_before_network_access(self):
        with patch("smoke.HTTPConnection") as network:
            for target in ["http://127.0.0.1:65536", "http://localhost:3000", "https://example.org"]:
                with self.assertRaises(ReleaseBlocked):
                    smoke.request(target, "/")
            network.assert_not_called()
