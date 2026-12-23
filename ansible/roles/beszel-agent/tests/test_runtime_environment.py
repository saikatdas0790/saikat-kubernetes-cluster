import base64
import json
import re
import unittest
from pathlib import Path

import yaml
from jinja2 import Environment, StrictUndefined


class AgentReleaseTests(unittest.TestCase):
    def test_renovate_can_discover_and_update_the_download_and_version_stamp(self):
        role_directory = Path(__file__).resolve().parents[1]
        defaults_source = (role_directory / "defaults" / "main.yml").read_text()
        renovate_configuration = json.loads(
            (role_directory.parents[2] / "renovate.json").read_text()
        )
        matches = [
            match
            for manager in renovate_configuration["customManagers"]
            if manager.get("datasourceTemplate") == "github-releases"
            and any(
                re.search(pattern[1:-1], "ansible/roles/beszel-agent/defaults/main.yml")
                for pattern in manager["managerFilePatterns"]
            )
            for pattern in manager["matchStrings"]
            for match in re.finditer(pattern.replace("(?<", "(?P<"), defaults_source)
        ]
        self.assertEqual(len(matches), 1)
        release = matches[0]
        self.assertEqual(release["depName"], "henrygd/beszel")
        self.assertNotEqual(release["currentValue"], "v0.20.0")

        next_tag = "v99.1.2"
        updated_defaults = yaml.safe_load(
            defaults_source[:release.start("currentValue")]
            + next_tag
            + defaults_source[release.end("currentValue"):]
        )
        tasks = yaml.safe_load((role_directory / "tasks" / "main.yml").read_text())
        download = next(
            task["ansible.builtin.unarchive"]["src"]
            for task in tasks if "ansible.builtin.unarchive" in task
        )
        stamp = next(
            task["ansible.builtin.copy"]["content"]
            for task in tasks if "ansible.builtin.copy" in task
        )
        environment = Environment(undefined=StrictUndefined, keep_trailing_newline=True)
        version = environment.from_string(updated_defaults["beszel_agent_version"]).render(updated_defaults)
        self.assertEqual(environment.from_string(stamp).render(beszel_agent_version=version), "99.1.2\n")

        for architecture, asset_architecture in (("x86_64", "amd64"), ("aarch64", "arm64")):
            with self.subTest(architecture=architecture):
                asset = environment.from_string(updated_defaults["beszel_agent_asset"]).render(
                    ansible_facts={"architecture": architecture}
                )
                address = environment.from_string(download).render(
                    beszel_agent_release_url=updated_defaults["beszel_agent_release_url"],
                    beszel_agent_asset=asset,
                )
                self.assertEqual(
                    address,
                    f"https://github.com/henrygd/beszel/releases/download/{next_tag}/beszel-agent_linux_{asset_architecture}.tar.gz",
                )

    def test_binary_only_upgrade_notifies_restart_before_process_verification(self):
        role_directory = Path(__file__).resolve().parents[1]
        tasks = yaml.safe_load((role_directory / "tasks" / "main.yml").read_text())
        stamp = next(task for task in tasks if "ansible.builtin.copy" in task)
        handlers = yaml.safe_load((role_directory / "handlers" / "main.yml").read_text())
        restart = next(handler for handler in handlers if handler["name"] == stamp.get("notify"))
        self.assertEqual(restart["ansible.builtin.systemd_service"]["state"], "restarted")
        flush_index = next(
            index for index, task in enumerate(tasks)
            if task.get("ansible.builtin.meta") == "flush_handlers"
        )
        verification_index = next(
            index for index, task in enumerate(tasks)
            if task["name"] == "Confirm the agent is running"
        )
        self.assertLess(tasks.index(stamp), flush_index)
        self.assertLess(flush_index, verification_index)


class RuntimeEnvironmentTests(unittest.TestCase):
    @classmethod
    def setUpClass(test_class):
        manifest = Path(__file__).resolve().parents[1] / "tasks" / "main.yml"
        tasks = yaml.safe_load(manifest.read_text())
        expression = next(
            task
            for task in tasks
            if task["name"] == "Verify the running agent uses the declared hub URL"
        )["ansible.builtin.assert"]["that"][0]
        environment = Environment()
        environment.filters["b64decode"] = lambda value: base64.b64decode(
            value
        ).decode()
        test_class.template = environment.from_string("{{ " + expression + " }}")

    def test_accepts_declared_hub_environment_variable(self):
        result = self.template.render(
            beszel_hub_url="https://beszel.saikat.dev",
            beszel_agent_runtime_environment={
                "content": base64.b64encode(
                    b"TOKEN=fixture\x00HUB_URL=https://beszel.saikat.dev\x00"
                ).decode()
            },
        )
        self.assertEqual(result, "True")

    def test_rejects_old_hub_and_token_substring(self):
        for contents in (
            b"TOKEN=fixture\x00HUB_URL=https://beszel.old.example.invalid\x00",
            b"TOKEN=HUB_URL=https://beszel.saikat.dev\x00",
        ):
            with self.subTest(contents=contents):
                result = self.template.render(
                    beszel_hub_url="https://beszel.saikat.dev",
                    beszel_agent_runtime_environment={
                        "content": base64.b64encode(contents).decode()
                    },
                )
                self.assertEqual(result, "False")


if __name__ == "__main__":
    unittest.main()
