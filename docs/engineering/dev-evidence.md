# Exact-revision evidence for dev PRs

This is a read-only assessment. It does not merge, publish a required
status, deploy or authorize production. A green adapter test alone proves
nothing about a PR. Use the readiness artifact for the current base and head.

## One-time trust boundary

The protected `dev` branch must already contain the approved 1.6.0 pin,
the two exact workflow authorizations, and this reviewed producer. The
manifest and lock in a proposed change cannot grant it authority. Earlier
PRs, including the upgrade and the initial installation, need the shared
process maintainer's bootstrap path. Do not backdate a run or copy evidence
across commits. If integrating the two changes, preserve both workflow lists
and regenerate the lock with the selected runtime. Keep the pinned validation
workflows and required checks in place.

The first push runs adapter tests only. A maintainer can rerun that push
while it is the current protected dev tip. This works without a default
branch release. Use the GitHub-hosted Linux runner. There is no PR code in the
review job, no deployment token, and no approval based on a green test run.
Only request validation after inspecting the proposed commands and target
scripts. The separate test account limits writes to runner files. This is
still execution of repository code on an ephemeral machine. Never supply
production credentials. Network access follows runner policy.

## Request validation

1. Update the same-repository, non-draft PR from current dev. Get both
   40-character SHAs from the PR API and the **Dev review evidence** push
   run ID at that base. Select a qualified fresh human reviewer distinct
   from the PR author, implementers and owner. Verify the reviewer's
   numeric GitHub account ID. The owner explicitly delegates the applicable
   specialist reviews to that person in this request. The workflow rejects
   linked commit authors and committers and PRs beyond the 250-commit API
   limit. The owner must check for unlinked accounts, co-authors, prior
   involvement and competence before nominating anyone.
2. As the repository owner, post one original comment on issue #733.
   Replace every placeholder. Use the next attempt number, normally 2.
   Use raw text with a space before the JSON, without a Markdown fence.

```text
/assure RUN_ID:2 {"pr":123,"issue":122,"base":"BASE_SHA","head":"HEAD_SHA","reviewer":"LOGIN","reviewer_id":123456,"signals":{"user_journey":true,"validation_or_error":true,"new_user_journey":true},"rationale":"Describe the changed behavior and applicable risks"}
```

Supply all applicable true semantic characteristics from the pinned profile,
including privacy/security and layout triggers. Use an empty object for
no further signals. Explain the actual impact. Never put secrets, customer
information or private logs in public comments. The protected workflow
compares the full Git diff, evaluates the selected obligations and refuses
target changes to its authorization sources.

3. **Re-run all jobs** of the dev push. The validation job uploads the
   objective artifact and prints the bundle digest, test evidence ID and
   required predicates in the step summary. Download and examine the
   classification, commands, categories, verdicts, timings and log digests.
   Readiness deliberately stops before reading decisions. This leaves
   one opportunity to submit the reviewed bundle for verification.

## Record review and acceptance

Each signer posts a new comment on the target PR starting with
`/verdict BUNDLE_SHA256 ` followed by one JSON object. Each key appears
exactly once across the comments. Use the exact predicate keys from
`obligations.json`. Never edit comments. A retry with changed evidence
requires new comments for the new bundle.

The appointed reviewer records only decisions actually reached after
reading the issue, complete diff and evidence. For each specialist decision
include a verdict and a specific reason covering the checks performed,
findings, limitations and risk. The shared contract accepts `approved` for
architecture, `sufficient` for sufficiency, and `pass` for QA and UX.
A failing verdict blocks readiness. Include UX whenever required. Dependency
and release predicates require separate trusted CI producers.

Use this structure for the independent portion. Replace placeholders and
set each boolean from actual review. Disclose findings, residual risks and
unverified areas. A fresh reviewer who changed the implementation cannot
approve that revision.

```json
{
  "independent-review/v2": {
    "verdict": "REVIEW_OUTCOME",
    "reason": "SPECIFIC_REVIEW_SUMMARY",
    "freshContext": true,
    "basis": {
      "issue": {"reference":"OWNER/REPOSITORY#ISSUE","acceptanceCriteriaReviewed":true},
      "fullDiff": {"base":"BASE_SHA","head":"HEAD_SHA","inspected":true},
      "context": {"applicableContextReviewed":true,"paths":["APPLICABLE_REPOSITORY_PATHS"]},
      "validation": {"examined":true,"evidenceIds":["TEST_ID"]},
      "counterexamples": {"searched":true,"scenarios":["SCENARIO_ACTUALLY_CHECKED"]},
      "unverifiedAreas": [],
      "editedChange": false
    },
    "findings": [],
    "residualRisk": []
  }
}
```

Each finding needs severity and blocking status. Each residual risk needs
severity and description. After all reviews, if human approval is required,
only the owner can explicitly approve the reviewed bundle on the PR:

```text
/verdict BUNDLE_SHA256 {"human-approval/v1":{"verdict":"approved","reason":"EXACT_SCOPE_AND_ACCEPTANCE_REASON"}}
```

## Verify and recover

After review, use **Re-run failed jobs** once to check readiness with the original validation
job outputs. The separate verifier checks the request again, recomputes
obligations, hashes every log, matches the protected run, job and original
attempt, authenticates decisions via the GitHub API and calls the shared
readiness verifier. Keep the original objective and review artifacts
together. They expire in 30 days or sooner if repository limits apply.
Use a new request and full validation after expiration, a conflicting decision,
or a changed head. A changed base needs its own current dev push run.
GitHub limits re-runs to 30 days. If no eligible run exists, hold integration.

Always compare the live base, head, process and review verdict before merging.
A previous green run is stale after changes. Branch protection and owner
controls remain authoritative. Revert the workflow, helper and authorization
changes together via reviewed dev PR to disable collection.
