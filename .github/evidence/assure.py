"""Protected dev push adapter. Only the base copy of this file may produce evidence."""
from contextlib import contextmanager
import hashlib
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import subprocess
import sys
import tempfile

ENV = os.environ
ROOT = Path(__file__).resolve().parents[2]
WORKFLOW = ".github/workflows/dev-evidence.yml"
QUEUE = 733


def require(condition, message):
    if not condition:
        raise ValueError(message)


def git(*args):
    return subprocess.check_output(["git", *args], cwd=ROOT, text=True).strip()


def api(path):
    # Keep tokens out of command arguments and limit API calls to this repository.
    return json.loads(subprocess.check_output(
        ["gh", "api", "repos/" + ENV["GITHUB_REPOSITORY"] + "/" + path], text=True
    ))


def pages(path):
    page = 1
    while True:
        batch = api(f"{path}?per_page=100&page={page}")
        yield from batch
        if len(batch) < 100:
            break
        page += 1


def comments(number):
    return pages(f"issues/{number}/comments")


def check_authorship(req, pr):
    # GitHub caps this endpoint at 250 commits. Do not accept a partial list.
    require(0 < pr["commits"] <= 250, "Cannot establish the complete PR contributor list")
    commits = list(pages(f"pulls/{req['pr']}/commits"))
    require(len(commits) == pr["commits"] and commits[-1]["sha"] == req["head"],
            "Incomplete or stale PR commit list")
    for commit in commits:
        for role in ("author", "committer"):
            account = commit.get(role)
            require(not account or account["id"] != req["reviewer_id"],
                    "A contributor to this diff cannot review it")


def write(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, sort_keys=True, indent=2) + "\n", encoding="utf-8")


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def unique_fields(pairs):
    result = dict(pairs)
    require(len(result) == len(pairs), "Duplicate JSON fields")
    return result


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def bundle_id(directory):
    files = {}
    for path in sorted(directory.iterdir()):
        require(path.is_file() and not path.is_symlink(), "Only regular evidence files are allowed")
        files[path.name] = digest(path)
    return hashlib.sha256(json.dumps(files, sort_keys=True).encode()).hexdigest()


def verify_transport(attempt):
    artifact = ENV["VALIDATION_ARTIFACT"]
    require(artifact.isdecimal() and attempt.isdecimal(), "Missing validation job outputs")
    require(int(ENV["GITHUB_RUN_ATTEMPT"]) == int(attempt) + 1,
            "Only one decision attempt is allowed. Request new validation after a failed join")
    item = api("actions/artifacts/" + artifact)
    run = item["workflow_run"]
    require(not item["expired"] and str(item["id"]) == artifact
            and item["name"] == f"validation-{ENV['GITHUB_RUN_ID']}-{attempt}"
            and str(run["id"]) == ENV["GITHUB_RUN_ID"] and run["head_branch"] == "dev"
            and str(run["repository_id"]) == str(run["head_repository_id"]) == ENV["GITHUB_REPOSITORY_ID"]
            and run["head_sha"] == ENV["GITHUB_SHA"], "Wrong, expired or stale validation artifact")
    return item


def protected_source():
    repo = ENV["GITHUB_REPOSITORY"]
    base = ENV["GITHUB_SHA"]
    require(ENV["GITHUB_EVENT_NAME"] == "push" and ENV["GITHUB_REF"] == "refs/heads/dev"
            and ENV["GITHUB_REF_PROTECTED"] == "true"
            and ENV["GITHUB_WORKFLOW_REF"] == f"{repo}/{WORKFLOW}@refs/heads/dev"
            and ENV["GITHUB_WORKFLOW_SHA"] == base == git("rev-parse", "HEAD"),
            "Use the protected dev push definition at its original revision")
    return base


def install():
    lock = read(ROOT / ".engineering/process.lock")
    pin = lock["revision"]
    require(re.fullmatch("[0-9a-f]{40}", pin) and lock["version"] == "1.6.0",
            "Approve the 1.6.0 pin on dev before using this adapter")
    subprocess.run([sys.executable, "-m", "pip", "install",
                    "git+https://github.com/suyog19/software-engineering-process@" + pin],
                   check=True)


def check_target(request):
    number = request["pr"]
    require(type(number) is int and number > 0, "Invalid PR number")
    pr = api(f"pulls/{number}")
    repo = ENV["GITHUB_REPOSITORY"]
    require(pr["state"] == "open" and not pr["draft"] and pr["base"]["ref"] == "dev"
            and pr["base"]["repo"]["full_name"] == pr["head"]["repo"]["full_name"] == repo,
            "Only open, same-repository PRs into dev are supported")
    require(request["base"] == pr["base"]["sha"] == ENV["GITHUB_SHA"]
            and request["head"] == pr["head"]["sha"] != request["base"]
            and re.fullmatch("[0-9a-f]{40}", request["head"]),
            "Stale base or head. Start over at the latest dev push")
    return pr


def request_for(attempt):
    marker = f"/assure {ENV['GITHUB_RUN_ID']}:{attempt} "
    matches = [item for item in comments(QUEUE)
               if item["user"]["login"] == ENV["GITHUB_REPOSITORY_OWNER"]
               and item["body"].startswith(marker)]
    require(len(matches) == 1, f"Expected one owner request on #{QUEUE} starting with {marker}")
    item = matches[0]
    require(item["created_at"] == item["updated_at"] and item["user"]["type"] == "User",
            "Expected an original owner request")
    req = json.loads(item["body"][len(marker):], object_pairs_hook=unique_fields)
    require(isinstance(req["signals"], dict) and all(v is True for v in req["signals"].values())
            and isinstance(req["rationale"], str) and req["rationale"].strip()
            and type(req["issue"]) is int and req["issue"] > 0
            and re.fullmatch(r"[a-zA-Z0-9-]{1,39}", req["reviewer"]), "Invalid request")
    require(type(req["pr"]) is int and req["pr"] > 0, "Invalid PR number")
    req["request_url"] = item["html_url"]
    req["run"] = ENV["GITHUB_RUN_ID"]
    req["attempt"] = str(attempt)
    pr = check_target(req)
    excluded_ids = {pr["user"]["id"], item["user"]["id"]}
    excluded_logins = {pr["user"]["login"].lower(), ENV["GITHUB_REPOSITORY_OWNER"].lower()}
    require(type(req["reviewer_id"]) is int and req["reviewer_id"] > 0
            and req["reviewer_id"] not in excluded_ids and req["reviewer"].lower() not in excluded_logins,
            "Select a fresh reviewer distinct from the implementer and owner")
    check_authorship(req, pr)
    req["owner_id"] = item["user"]["id"]
    req["request_id"] = item["id"]
    return req


def process(*args):
    subprocess.run([sys.executable, "-m", "engineering_process.cli", *args],
                   check=True, cwd=ROOT, stdout=subprocess.DEVNULL)


def plan(folder, req):
    base, head = req["base"], req["head"]
    require(git("merge-base", base, head) == base, "Update the PR from current dev")
    # Keep the accepted manifest, workflow and validation plan authoritative.
    require(not git("diff", "--name-only", base, head, "--", ".engineering/process.yaml",
                    ".engineering/process.lock", WORKFLOW, ".github/evidence"),
            "Process authorization changes require separate bootstrap review")
    pin = read(ROOT / ".engineering/process.lock")["revision"]
    process("validate", "--runtime-revision", pin)
    accepted = read_manifest()["repository"]
    for key in ("trusted_ci_workflows", "authorized_review_workflows"):
        require(WORKFLOW in accepted.get(key, []), "Workflow not yet approved for " + key)
    write(folder / "request.json", req)
    write(folder / "signals.json", req["signals"])
    process("evaluate", "--base", base, "--head", head, "--semantic", str(folder / "signals.json"),
            "--rationale", req["rationale"], "--output", str(folder / "obligations.json"))
    rules = read(folder / "obligations.json")
    require(rules["process"] == read_manifest()["process"], "Stale process revision")
    unsupported = set(rules["required_evidence"]) & {"dependency-validation/v1", "deployment-release/v1"}
    require(not unsupported, f"Additional trusted CI producer required: {sorted(unsupported)}")
    require(not rules["classification"]["protected_ambiguity"], "Resolve protected ambiguity")


@contextmanager
def validation_source(head, commands):
    """The runner owns the plan, attestation, Actions outputs and logs.

    Only the two fixed command entry points run as the unprivileged test
    account. Do not expose the controller checkout, Git config or runner
    environment to child commands as writable inputs.
    """
    # Files created by nobody may only be removable by the hosted VM cleanup.
    runtimes = {"python": sys.executable, "node": shutil.which("node")}
    for item in commands:
        require(shlex.split(item["command"])[0] in runtimes, "Unapproved validation executable")
    with tempfile.TemporaryDirectory(dir="/tmp", prefix="site-checks-", ignore_cleanup_errors=True) as tmp:
        stage = Path(tmp)
        stage.chmod(0o755)
        target = stage / "source"
        subprocess.run(["git", "clone", "--quiet", "--no-hardlinks", "--no-checkout",
                        str(ROOT), str(target)], check=True)
        subprocess.run(["git", "checkout", "--quiet", "--detach", head], cwd=target, check=True)
        require(git("-C", str(target), "rev-parse", "HEAD") == head, "Wrong test checkout")
        # Keep the checkout and Git metadata immutable to the test account.
        subprocess.run(["chmod", "-R", "go-w", str(target)], check=True)
        scratch = stage / "scratch"
        scratch.mkdir()
        subprocess.run(["sudo", "-n", "chown", "nobody", str(scratch)], check=True)
        for name, executable in runtimes.items():
            require(executable and os.path.isabs(executable), "Missing " + name)
            launcher = stage / name
            launcher.write_text(
                "#!/bin/sh\nexec /usr/bin/sudo -n -u nobody -- /usr/bin/env -i "
                f"HOME={scratch} TMPDIR={scratch} PYTHONDONTWRITEBYTECODE=1 PATH=/usr/bin:/bin LANG=C.UTF-8 {shlex.quote(executable)} \"$@\"\n"
            )
            launcher.chmod(0o755)
        original = ENV["PATH"]
        try:
            ENV["PATH"] = str(stage)
            yield target
        finally:
            ENV["PATH"] = original


def validate(folder, manifest):
    from engineering_process.evidence import evidence_id, make_attestation
    from engineering_process.evidence_generation import generate_test_result

    req = read(folder / "request.json")
    obligations = read(folder / "obligations.json")
    policy = obligations["process"]
    head = req["head"]
    classification = make_attestation(
        ENV["GITHUB_REPOSITORY"], head, "classification/v1", policy["version"],
        policy["revision"], "orchestrator", "pass", "github-actions", ENV["GITHUB_RUN_ID"],
        extra={"classification": obligations["classification"]})
    write(folder / "classification.json", classification)
    with validation_source(head, obligations["validation_commands"]) as target:
        result, _ = generate_test_result(target, manifest, obligations, head, folder)
    write(folder / "test-result.json", result)
    require(result["predicate"]["verdict"] == "pass", "Inspect validation logs")
    fingerprint = bundle_id(folder)
    with open(ENV["GITHUB_OUTPUT"], "a") as out:
        print("bundle=" + fingerprint, file=out)
        print("attempt=" + ENV["GITHUB_RUN_ATTEMPT"], file=out)
    with open(ENV["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as summary:
        print(f"PR #{req['pr']} from {req['base']} to {head}\n\n"
              f"Validation bundle: `{fingerprint}`\n\nTest ID: `{evidence_id(result)}`\n\n"
              + ", ".join(obligations["required_evidence"]), file=summary)


def check_bundle(folder, expected, attempt):
    require(bundle_id(folder) == expected, "Validation artifact digest mismatch")
    request = request_for(attempt)
    require(read(folder / "request.json") == request, "Request changed after validation")
    rules = read(folder / "obligations.json")
    classification = read(folder / "classification.json")
    tests = read(folder / "test-result.json")
    diff = rules["classification"]
    require(diff["base_revision"] == request["base"] and diff["target_revision"] == request["head"]
            and diff["input_trust"] == "trusted-git-diff"
            and classification["predicate"]["classification"] == diff,
            "Classification does not cover the requested diff")
    plan(folder.parent / "recomputed", request)
    require(rules == read(folder.parent / "recomputed/obligations.json"),
            "Validation plan differs from the protected base evaluation")
    require(rules["process"] == read_manifest()["process"], "Stale process revision")
    require(classification["predicateType"].endswith("/classification/v1")
            and tests["predicateType"].endswith("/test-result/v2"),
            "Unexpected objective evidence types")
    basis = tests["predicate"]["validation"]
    require(tests["predicate"]["verdict"] == "pass", "Objective checks failed")
    require(basis["workflow"] == workflow_metadata("validation", attempt),
            "Workflow, job, run or attempt mismatch")
    for run in basis["runs"]:
        log = run["log"]
        require(re.fullmatch(r"validation-[0-9]+-[a-z]+\.log", log["name"])
                and run["exitCode"] == 0 and digest(folder / log["name"]) == log["sha256"],
                "Failed run or missing or altered validation log")
    return request, rules, classification, tests


def workflow_metadata(job, attempt):
    return {"repository": ENV["GITHUB_REPOSITORY"], "workflow_path": WORKFLOW,
            "workflow_ref": ENV["GITHUB_REF"], "run_id": ENV["GITHUB_RUN_ID"],
            "run_attempt": str(attempt), "job": job, "event": "push", "ref_protected": True}


def provenance(sha, producer, capability, job, attempt):
    # Construct on the clean verifier from the protected run and authenticated
    # API responses. A file in the checkout cannot nominate its own producer.
    meta = workflow_metadata(job, attempt)
    return {
        "trust_level": "trusted" if producer == "trusted-ci" else "authenticated",
        "authorization": "verified", "repository": ENV["GITHUB_REPOSITORY"],
        "target_revision": sha, "producer_class": producer, "capability": capability,
        "platform": "github", "workflow_repository": meta["repository"], **meta,
    }


def decisions(request, fingerprint, required):
    prefix = f"/verdict {fingerprint} "
    reviewer, owner = request["reviewer"].lower(), ENV["GITHUB_REPOSITORY_OWNER"].lower()
    selected = {}
    for item in comments(request["pr"]):
        actor = item["user"]["login"].lower()
        if actor not in (reviewer, owner) or not item["body"].startswith(prefix):
            continue
        require(item["user"]["type"] == "User" and item["created_at"] == item["updated_at"],
                "Use original, unedited human verdicts")
        records = json.loads(item["body"][len(prefix):], object_pairs_hook=unique_fields)
        require(isinstance(records, dict) and records, "Empty verdict")
        for key, decision in records.items():
            expected = owner if key == "human-approval/v1" else reviewer
            user_id = request["owner_id"] if expected == owner else request["reviewer_id"]
            require(actor == expected and item["user"]["id"] == user_id
                    and key in required and key not in selected,
                    "Unauthorized, duplicate or unexpected decision: " + key)
            require(isinstance(decision.get("reason"), str) and decision["reason"].strip(),
                    "Each decision requires a rationale")
            selected[key] = (item, decision)
    missing = required - selected.keys()
    require(not missing, f"Awaiting explicit verdicts on PR #{request['pr']}: {sorted(missing)}")
    if "human-approval/v1" in selected:
        owner_time = selected["human-approval/v1"][0]["created_at"]
        require(all(item["created_at"] < owner_time for key, (item, _) in selected.items()
                    if key != "human-approval/v1"), "Owner approval must follow specialist review")
    return selected


def independent_review(manifest, req, actor, context, decision, test_id):
    from engineering_process.evidence_generation import generate_review

    basis = decision["basis"]
    require(decision["freshContext"] is True and basis["editedChange"] is False
            and basis["issue"]["reference"] == f"{ENV['GITHUB_REPOSITORY']}#{req['issue']}"
            and basis["fullDiff"]["base"] == req["base"] and basis["fullDiff"]["head"] == req["head"]
            and basis["validation"]["evidenceIds"] == [test_id]
            and basis["context"]["paths"] and basis["counterexamples"]["scenarios"]
            and not basis["unverifiedAreas"] and not any(f["blocking"] for f in decision["findings"]),
            "Review must establish issue, fresh read-only context, exact diff and test ID")
    review, _ = generate_review(manifest, req["head"], basis, decision["findings"],
                                decision["residualRisk"], actor, context,
                                "implementation:" + req["head"], "authorized-human")
    require(review["predicate"]["verdict"] == decision["verdict"], "Review verdict conflicts with findings")
    return review


def join(folder, manifest):
    from engineering_process.evidence import evidence_id, make_attestation, verify_readiness
    from engineering_process.io import load_json, load_yaml
    from engineering_process.paths import policy_root, schemas_root

    attempt = ENV["VALIDATION_ATTEMPT"]
    fingerprint = ENV["VALIDATION_DIGEST"]
    artifact = verify_transport(attempt)
    req, rules, classification, tests = check_bundle(folder, fingerprint, attempt)
    sha = req["head"]
    review_dir = folder.parent / "review"
    statements = [classification, tests]
    trust = {}
    for att in statements:
        trust[evidence_id(att)] = provenance(sha, "trusted-ci", att["predicate"]["capability"],
                                            "validation", attempt)
        trust[evidence_id(att)].update(artifact_id=artifact["id"], expires_at=artifact["expires_at"],
                                       bundle=fingerprint, workflow_sha=req["base"])
    trust[evidence_id(tests)]["artifact_digests"] = {
        run["log"]["name"]: digest(folder / run["log"]["name"])
        for run in tests["predicate"]["validation"]["runs"]
    }
    required = set(rules["required_evidence"]) - {"classification/v1", "test-result/v2"}
    predicates = load_yaml(policy_root() / "evidence/predicate-types.yaml")
    for key, (comment, decision) in decisions(req, fingerprint, required).items():
        actor = comment["user"]["login"]
        context = comment["html_url"]
        role = "product-owner" if key == "human-approval/v1" else "authorized-human"
        if key == "independent-review/v2":
            att = independent_review(manifest, req, actor, context, decision, evidence_id(tests))
        else:
            att = make_attestation(ENV["GITHUB_REPOSITORY"], sha, key, rules["process"]["version"],
                                   rules["process"]["revision"], predicates[key]["capability"],
                                   decision["verdict"], actor, context, extra={"reason": decision["reason"]})
        record = provenance(sha, role, att["predicate"]["capability"], "readiness", ENV["GITHUB_RUN_ATTEMPT"])
        record.update(actor_id=comment["user"]["id"], comment=context, reason=decision["reason"],
                      owner_request=req["request_url"], owner_id=req["owner_id"], bundle=fingerprint,
                      workflow_sha=req["base"], expires_at=artifact["expires_at"])
        trust[evidence_id(att)] = record
        statements.append(att)
    result = verify_readiness(rules, statements, load_json(schemas_root() / "evidence.schema.json"),
                              sha, trust, folder)
    require(result["ready"], "Readiness denied: " + json.dumps(result))
    check_target(req)
    for att in statements:
        write(review_dir / "statements" / (evidence_id(att) + ".json"), att)
    write(review_dir / "obligations.json", rules)
    write(review_dir / "request.json", req)
    write(review_dir / "trust-index.json", {"evidence": trust})
    write(review_dir / "readiness.json", {**result, "base": req["base"], "bundle": fingerprint,
                                         "artifact": ENV["VALIDATION_ARTIFACT"],
                                         "process": rules["process"]})
    print(json.dumps(result))


def read_manifest():
    from engineering_process.io import load_yaml
    return load_yaml(ROOT / ".engineering/process.yaml")


def main(command):
    protected_source()
    if command == "install":
        install()
        return
    manifest = read_manifest()
    require(manifest["repository"]["name"] == ENV["GITHUB_REPOSITORY"], "Wrong repository")
    folder = Path(ENV["RUNNER_TEMP"]) / "objective"
    if command == "plan":
        plan(folder, request_for(ENV["GITHUB_RUN_ATTEMPT"]))
    elif command == "validate":
        validate(folder, manifest)
    elif command == "join":
        join(folder, manifest)
    else:
        raise ValueError("Unknown evidence phase")


if __name__ == "__main__":
    main(sys.argv[1])
