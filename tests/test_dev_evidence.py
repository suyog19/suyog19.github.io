"""Contract tests use local fixtures only. No live approvals or credentials."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import subprocess
import unittest
from unittest.mock import patch


spec = importlib.util.spec_from_file_location(
    "assure", Path(__file__).resolve().parents[1] / ".github/evidence/assure.py"
)
assure = importlib.util.module_from_spec(spec)
spec.loader.exec_module(assure)


def comment(login, user_id, body):
    return {"id": 100, "user": {"login": login, "id": user_id, "type": "User"},
            "body": body, "created_at": "T1", "updated_at": "T1", "html_url": "https://example.invalid/1"}


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        self.base = "a" * 40
        self.head = "b" * 40
        self.repo = "owner/site"
        self.request = {"pr": 7, "issue": 5, "base": self.base, "head": self.head, "signals": {},
                        "reviewer": "reader", "reviewer_id": 9, "rationale": "Review the exact diff"}
        self.pr = {"state": "open", "draft": False, "user": {"id": 2, "login": "author"},
                   "base": {"repo": {"full_name": self.repo}, "ref": "dev", "sha": self.base},
                   "head": {"repo": {"full_name": self.repo}, "sha": self.head}}
        env = {"GITHUB_REPOSITORY": self.repo, "GITHUB_REPOSITORY_OWNER": "owner",
               "GITHUB_SHA": self.base, "GITHUB_WORKFLOW_SHA": self.base, "GITHUB_EVENT_NAME": "push",
               "GITHUB_REF": "refs/heads/dev", "GITHUB_REF_PROTECTED": "true", "GITHUB_RUN_ID": "10",
               "GITHUB_WORKFLOW_REF": self.repo + "/" + assure.WORKFLOW + "@refs/heads/dev"}
        self.enterContext(patch.dict(assure.ENV, env))
        self.enterContext(patch.object(assure, "api", return_value=self.pr))
        self.pr["commits"] = 1
        self.commits = [{"sha": self.head, "author": self.pr["user"], "committer": None}]
        self.enterContext(patch.object(assure, "pages", return_value=self.commits))

    def test_reviewer_cannot_be_a_contributor_or_use_a_partial_commit_list(self):
        assure.check_authorship(self.request, self.pr)
        for field in ("author", "committer"):
            with patch.dict(self.commits[0], {field: {"id": 9}}), self.assertRaises(ValueError):
                assure.check_authorship(self.request, self.pr)
        for count in (0, 2, 251):
            with patch.dict(self.pr, commits=count), self.assertRaises(ValueError):
                assure.check_authorship(self.request, self.pr)

    def test_only_protected_definition(self):
        with patch.object(assure, "git", return_value=self.base):
            self.assertEqual(assure.protected_source(), self.base)
            for field, value in (("GITHUB_REF_PROTECTED", "false"), ("GITHUB_EVENT_NAME", "pull_request"),
                                 ("GITHUB_WORKFLOW_SHA", self.head), ("GITHUB_WORKFLOW_REF", "other")):
                with self.subTest(field=field), patch.dict(assure.ENV, {field: value}):
                    with self.assertRaises(ValueError):
                        assure.protected_source()

    def test_target_drift_fork_and_wrong_branch(self):
        self.assertEqual(assure.check_target(self.request), self.pr)
        for obj, changes in [(self.pr["head"], {"sha": "c" * 40}),
                             (self.pr["base"], {"sha": "c" * 40}),
                             (self.pr["head"]["repo"], {"full_name": "fork/site"}),
                             (self.pr["base"], {"ref": "main"}),
                             (self.pr, {"draft": True}), (self.pr, {"state": "closed"})]:
            with self.subTest(changes=changes), patch.dict(obj, changes):
                with self.assertRaises(ValueError):
                    assure.check_target(self.request)

    def test_owner_must_bind_a_different_reviewer_to_one_attempt(self):
        message = "/assure 10:2 " + json.dumps(self.request)
        owner = comment("owner", 1, message)
        with patch.object(assure, "comments", return_value=[owner]):
            self.assertEqual(assure.request_for("2")["head"], self.head)
            with self.assertRaises(ValueError):
                assure.request_for("3")
        for items in ([owner, owner], [dict(owner, updated_at="T2")], [comment("other", 3, message)],
                      [comment("owner", 1, message.replace('"reader"', '"author"'))]):
            with patch.object(assure, "comments", return_value=items), self.assertRaises(ValueError):
                assure.request_for("2")

    def test_only_explicit_distinct_bundle_bound_verdicts(self):
        self.request["owner_id"] = 1
        key = "human-approval/v1"
        review = "independent-review/v2"
        approval = comment("owner", 1, '/verdict abc {"human-approval/v1":{"verdict":"approved","reason":"scope"}}')
        approval.update(created_at="T2", updated_at="T2")
        verdict = comment("reader", 9, '/verdict abc {"independent-review/v2":{"verdict":"pass","reason":"checked"}}')
        with patch.object(assure, "comments", return_value=[approval, verdict]):
            self.assertEqual(set(assure.decisions(self.request, "abc", {key, review})), {key, review})
            with self.assertRaises(ValueError):
                assure.decisions(self.request, "stale", {key, review})
        for items in ([approval], [verdict], [approval, verdict, verdict],
                      [dict(approval, created_at="T0", updated_at="T0"), verdict],
                      [approval, dict(verdict, updated_at="T3")],
                      [approval, comment("reader", 10, verdict["body"])],
                      [approval, comment("owner", 1, verdict["body"])],
                      [verdict, comment("reader", 9, approval["body"])]):
            with patch.object(assure, "comments", return_value=items), self.assertRaises(ValueError):
                assure.decisions(self.request, "abc", {key, review})

    def test_log_mutation_or_substitution_invalidates_binding_before_review(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            log = root / "validation-0-focused.log"
            log.write_bytes(b"passed\n")
            fingerprint = assure.bundle_id(root)
            log.write_bytes(b"altered\n")
            with self.assertRaisesRegex(ValueError, "digest mismatch"):
                assure.check_bundle(root, fingerprint, "2")
            log.unlink()
            with self.assertRaisesRegex(ValueError, "digest mismatch"):
                assure.check_bundle(root, fingerprint, "2")

    def test_changed_manifest_cannot_supply_validation_plan(self):
        with patch.object(assure, "git", side_effect=[self.base, ".engineering/process.yaml"]):
            with self.assertRaisesRegex(ValueError, "bootstrap"):
                assure.plan(Path("unused"), self.request)

    def test_cannot_select_a_shell_or_modify_the_execution_plan(self):
        with patch.object(assure, "ROOT", Path("trusted")), patch.object(assure, "git", return_value=self.head), \
                patch.object(assure.subprocess, "run"), patch.object(assure.tempfile, "TemporaryDirectory") as temp:
            temp.return_value.__enter__.return_value = "fixture"
            with patch.object(Path, "chmod"), self.assertRaisesRegex(ValueError, "executable"):
                with assure.validation_source(self.head, [{"command": "/bin/sh evidence.sh"}]):
                    self.fail("PR command must never run")

    def test_workflow_identity_binds_original_producer_and_attempt(self):
        original = assure.workflow_metadata("validation", "2")
        self.assertNotEqual(original, assure.workflow_metadata("readiness", "2"))
        self.assertNotEqual(original, assure.workflow_metadata("validation", "3"))
        self.assertEqual(original["workflow_path"], assure.WORKFLOW)

    def test_artifact_must_belong_to_protected_run_and_original_attempt(self):
        item = {"id": 44, "expired": False, "name": "validation-10-2",
                "workflow_run": {"id": 10, "head_branch": "dev", "repository_id": 11,
                                 "head_repository_id": 11, "head_sha": self.base}}
        with patch.dict(assure.ENV, VALIDATION_ARTIFACT="44", GITHUB_REPOSITORY_ID="11", GITHUB_RUN_ATTEMPT="3"), \
                patch.object(assure, "api", return_value=item):
            self.assertEqual(assure.verify_transport("2"), item)
            with patch.dict(assure.ENV, GITHUB_RUN_ATTEMPT="4"), self.assertRaises(ValueError):
                assure.verify_transport("2")
            with self.assertRaises(ValueError):
                assure.verify_transport("3")
            for value, change in [(item, {"expired": True}), (item, {"id": 45}),
                                  (item["workflow_run"], {"head_repository_id": 12}),
                                  (item["workflow_run"], {"head_sha": self.head}),
                                  (item["workflow_run"], {"id": 25})]:
                with patch.dict(value, change), self.assertRaises(ValueError):
                    assure.verify_transport("2")

    def test_ambiguous_json_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            assure.unique_fields([("verdict", "fail"), ("verdict", "pass")])

    def test_pr_cannot_satisfy_its_own_review(self):
        with patch.object(assure, "comments", return_value=[]):
            with self.assertRaisesRegex(ValueError, "Awaiting"):
                assure.decisions(self.request, "bundle", {"independent-review/v2"})

    @unittest.skipUnless(os.environ.get("CHECK_RUNNER_IDENTITY") == "1", "Hosted Ubuntu runner only")
    def test_hosted_test_account_cannot_write_controller_or_output(self):
        with tempfile.TemporaryDirectory(dir="/tmp") as temp:
            control = Path(temp) / "controller"
            control.write_text("trusted")
            head = assure.git("rev-parse", "HEAD")
            with patch.dict(assure.ENV, {"GITHUB_OUTPUT": str(control), "GH_TOKEN": "sentinel"}):
                with assure.validation_source(head, [{"command": "python"}, {"command": "node"}]) as source:
                    for runtime, option, code in [
                        ("python", "-c", "import os; print(os.getuid(), os.getenv('GH_TOKEN'), os.getenv('GITHUB_OUTPUT'))"),
                        ("node", "-e", "console.log(process.getuid(),process.env.GH_TOKEN,process.env.GITHUB_OUTPUT)"),
                    ]:
                        output = subprocess.check_output([runtime, option, code], cwd=source, text=True)
                        self.assertEqual(output.split()[0], "65534")
                        self.assertNotIn("sentinel", output)
                        self.assertNotIn(str(control), output)
                    probe = "from pathlib import Path; import sys; Path(sys.argv[1]).write_text('bad')"
                    scratch = source.parent / "scratch" / "probe"
                    subprocess.run(["python", "-c", probe, str(scratch)], cwd=source, check=True)
                    self.assertEqual(scratch.read_text(), "bad")
                    tracked = source / "tests/test_dev_evidence.py"
                    original = tracked.read_bytes()
                    for path in [control, source.parent / "python", source / ".git/HEAD",
                                 tracked, source / "new-file"]:
                        with self.assertRaises(subprocess.CalledProcessError):
                            subprocess.run(["python", "-c", probe, str(path)], cwd=source,
                                           check=True, capture_output=True)
                    self.assertEqual(control.read_text(), "trusted")
                    self.assertEqual(tracked.read_bytes(), original)
                    self.assertEqual((source / ".git/HEAD").read_text().strip(), head)


if __name__ == "__main__":
    unittest.main()
