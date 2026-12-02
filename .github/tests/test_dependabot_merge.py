import json
import os
import pathlib
import subprocess
import unittest

import yaml


WORKFLOWS = pathlib.Path(__file__).resolve().parents[1] / "workflows"
BASE = "a" * 40
HEAD = "b" * 40
MERGE = "c" * 40


class DependabotMergeTests(unittest.TestCase):
    def test_validation_run_names_keep_pull_request_number_after_yaml_parsing(self):
        for workflow in ("dependabot-recovery.yml", "infrastructure-releases.yml", "website-checks.yml"):
            with self.subTest(workflow=workflow):
                document = yaml.safe_load((WORKFLOWS / workflow).read_text())
                run_name = document["run-name"]
                self.assertIn("PR #{0} at {1} against {2}", run_name)
                self.assertTrue(run_name.endswith("}}"))

    def run_step(self, workflow, job, responses, **environment):
        document = yaml.safe_load((WORKFLOWS / workflow).read_text())
        script = document["jobs"][job]["steps"][0]["run"]
        mock = r'''
gh() {
  case "$*" in
    *dependabot-recovery.yml/dispatches*) printf 'Dispatched %s\n' "$*" ;;
    *dependabot-recovery.yml/runs*) printf '%s\n' "$RECOVERY_RUNS" ;;
    *'/runs'*head_sha=*) printf '%s\n' '{"workflow_runs":[]}' ;;
    *infrastructure-releases.yml/runs*) printf '%s\n' "$INFRASTRUCTURE_RUNS" ;;
    *website-checks.yml/runs*) printf '%s\n' "$WEBSITE_RUNS" ;;
    *branches/main*) printf '%s\n' "$CURRENT_BASE" ;;
    *pulls/171/merge*) printf '%s\n' '{"merged":true}' ;;
    *pulls/171*) printf '%s\n' "$PULL_REQUEST_RESPONSE" ;;
    *pulls*--paginate*) printf '171\t%s\n' "$TESTED_HEAD_SHA" ;;
    *pulls*) printf '%s\n' "$PULL_REQUEST_LIST" ;;
    *) printf 'Unexpected API call: %s\n' "$*" >&2; return 1 ;;
  esac
}
'''
        result = subprocess.run(
            ["bash", "-c", mock + script],
            env={
                **os.environ,
                "GITHUB_STEP_SUMMARY": os.devnull,
                "GH_REPO": "example/repo",
                "CURRENT_BASE": BASE,
                "TESTED_HEAD_SHA": HEAD,
                "TESTED_BRANCH": "dependabot/npm/example",
                "PULL_REQUEST_LIST": json.dumps([{
                    "number": 171, "user": {"login": "dependabot[bot]"},
                    "draft": False, "head": {"repo": {"full_name": "example/repo"}, "sha": HEAD},
                }]),
                **responses,
                **environment,
            },
            capture_output=True,
            text=True,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        return result.stdout

    def test_recovery_dispatches_again_when_main_advances(self):
        runs = json.dumps({"workflow_runs": [{
            "event": "workflow_dispatch",
            "display_title": f"Retry PR #171 at {HEAD} against {BASE}",
            "conclusion": "failure",
        }]})
        for current_base in (BASE, "d" * 40):
            with self.subTest(current_base=current_base):
                output = self.run_step(
                    "dependabot-recovery.yml", "dispatch", {"RECOVERY_RUNS": runs},
                    CURRENT_BASE=current_base,
                )
                self.assertEqual("Dispatched " in output, current_base != BASE)

    def test_native_merge_uses_unfiltered_runs_and_trigger_time_base(self):
        for tested_base in (BASE, "d" * 40):
            with self.subTest(tested_base=tested_base):
                runs = json.dumps({"workflow_runs": [{
                    "id": 1,
                    "event": "pull_request",
                    "head_sha": HEAD,
                    "display_title": f"PR #171 at {HEAD} against {tested_base}",
                    "conclusion": "success",
                    "pull_requests": [{"number": 171, "base": {"sha": BASE}}],
                }]})
                output = self.run_step(
                    "dependabot-auto-merge.yml", "merge",
                    {"INFRASTRUCTURE_RUNS": runs, "WEBSITE_RUNS": runs},
                )
                self.assertEqual("Squash-merged #171" in output, tested_base == BASE)

    def test_recovery_rejects_changed_merge_candidate_or_base(self):
        for live_commit, live_base, should_merge in (
            (MERGE, BASE, True),
            ("e" * 40, BASE, False),
            (MERGE, "d" * 40, False),
        ):
            with self.subTest(live_commit=live_commit, live_base=live_base):
                output = self.run_step(
                    "dependabot-recovery.yml", "merge",
                    {"PULL_REQUEST_RESPONSE": json.dumps({
                        "state": "open", "draft": False, "mergeable": True,
                        "base": {"ref": "main"}, "head": {"sha": HEAD},
                        "merge_commit_sha": live_commit,
                    })},
                    CURRENT_BASE=live_base,
                    PULL_REQUEST="171", TESTED_HEAD=HEAD, TESTED_BASE=BASE,
                    TESTED_MERGE_COMMIT=MERGE,
                )
                self.assertEqual("Squash-merged #171" in output, should_merge)
