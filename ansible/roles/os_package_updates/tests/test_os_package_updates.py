import unittest
from pathlib import Path

import yaml


class OsPackageUpdateTests(unittest.TestCase):
    @classmethod
    def setUpClass(test_class):
        role_directory = Path(__file__).resolve().parents[1]
        test_class.defaults = yaml.safe_load(
            (role_directory / "defaults" / "main.yml").read_text()
        )
        test_class.tasks = yaml.safe_load(
            (role_directory / "tasks" / "main.yml").read_text()
        )
        test_class.playbook = yaml.safe_load(
            (role_directory.parents[1] / "playbooks" / "operations" / "nodes"
             / "update-node-packages.yml").read_text()
        )

    def test_kubernetes_and_container_runtime_packages_are_held(self):
        self.assertEqual(
            set(self.defaults["os_package_updates_held_packages"]),
            {"containerd.io", "kubeadm", "kubectl", "kubelet"},
        )

    def test_apt_upgrade_refreshes_lists_and_does_not_remove_packages(self):
        apt_tasks = [
            task["ansible.builtin.apt"] for task in self.tasks
            if "ansible.builtin.apt" in task
        ]
        self.assertTrue(any(task.get("update_cache") for task in apt_tasks))
        upgrade = next(task for task in apt_tasks if task.get("upgrade") == "safe")
        self.assertFalse(upgrade["autoremove"])

    def test_playbook_is_serial_and_uses_conditional_reboot_role(self):
        play = self.playbook[0]
        self.assertEqual(play["serial"], 1)
        reboot_include = next(
            task["ansible.builtin.include_role"] for task in play["tasks"]
            if task.get("ansible.builtin.include_role", {}).get(
                "tasks_from"
            ) == "reboot-updated-node.yml"
        )
        self.assertEqual(reboot_include["name"], "base-system")
        self.assertFalse(any(
            "ansible.builtin.reboot" in task for task in self.tasks
        ))


if __name__ == "__main__":
    unittest.main()
