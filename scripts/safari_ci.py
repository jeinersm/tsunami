"""Start Safari attempts in separate workflows and report what the tests found."""

import json
import os
import subprocess
import time


def api(path, payload=None):
    command = [
        "gh", "api", "-H", "X-GitHub-Api-Version: 2026-03-10",
        f"repos/{os.environ['GITHUB_REPOSITORY']}/actions/{path}",
    ]
    if payload is not None:
        command.extend(["--method", "POST", "--input", "-"])
    # GitHub can return a run ID before it is readable. Retry reads, never a dispatch that may have already worked.
    attempts = 6 if payload is None else 1
    for attempt in range(attempts):
        try:
            response = subprocess.run(
                command, input=json.dumps(payload) if payload is not None else None,
                text=True, stdout=subprocess.PIPE, check=True, timeout=60,
            )
            return json.loads(response.stdout)
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired):
            if attempt == attempts - 1:
                raise
            time.sleep(5)


def result(jobs):
    steps = {step["name"]: step["conclusion"] for job in jobs for step in job["steps"]}
    tests = steps.get("Run Safari journeys")
    if tests == "failure":
        return "test failure"
    if steps.get("Safari journeys passed") == "success":
        return "passed"
    if tests == "success" and steps.get("Safari journeys passed") == "skipped":
        return "unavailable"  # The slow runner reported that the simulator stopped answering.
    # When GitHub never assigns a Mac, it marks the run failed. Only the job says it was canceled, and it has no steps.
    if not steps and any(job["conclusion"] in ("cancelled", "timed_out") for job in jobs):
        return "unavailable"
    return "setup or runner failure"


def run_mac(mac):
    commit = os.environ["GITHUB_SHA"]
    dispatch = api("workflows/safari-on-a-mac.yml/dispatches", {
        "ref": os.environ["GITHUB_REF_NAME"],
        "inputs": {"mac": mac, "commit": commit},
        "return_run_details": True,
    })
    print(f"{mac}: {dispatch['html_url']}", flush=True)
    path = f"runs/{dispatch['workflow_run_id']}"
    while True:
        run = api(path)
        if run["head_sha"] != commit:
            return "superseded"
        if run["status"] == "completed":
            outcome = result(api(f"{path}/jobs")["jobs"])
            print(f"{mac}: {outcome}", flush=True)
            return outcome
        time.sleep(20)


def check_safari(apple_first=False):
    outcome = "unavailable" if apple_first else run_mac("intel")
    if outcome not in ("passed", "test failure", "superseded"):
        outcome = run_mac("apple")
    if outcome == "passed":
        print("Every journey passed in iPhone Safari.")
        return 0
    if outcome == "superseded":
        print("::notice::Not tested. The branch advanced before the Mac attempt started.")
        return 0
    if outcome == "unavailable":
        print("::notice::Not tested. No Mac completed the iPhone Safari tests.")
        return 0
    print(f"::error::iPhone Safari reported a {outcome}. See the Mac attempt above.")
    return 1


if __name__ == "__main__":
    raise SystemExit(check_safari(os.environ.get("APPLE_FIRST") == "true"))
