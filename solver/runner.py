"""Pull one V8 job at a time over HTTP. This process has no D1 credentials."""
import argparse
import json
import os
import subprocess
import sys
import time
from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
from datetime import datetime, timedelta
from urllib.error import HTTPError
from urllib.parse import urlsplit
from urllib.request import Request, build_opener, HTTPRedirectHandler


class QuietLog:
    # The original callbacks may contain personal data. Only send fixed status codes.
    def append(self, value):
        pass

    def write(self, text):
        return len(text)

    def flush(self):
        pass


def solve(payload):
    if payload["workflow"] == "attendance":
        from attendance import balance
        return balance(payload["data"])
    from autoshift.rules import validate
    from autoshift.snapshots import restore_context, snapshot_from_data
    from autoshift.workflows.repair_inputs import code_start, LOCAL_TZ
    from adapter import roster, run_report, run_workflow

    if payload["workflow"] == "snapshot":
        data = payload["data"]
        if payload["verify"]:
            ctx, schedule = restore_context(data["context"]), roster(data["schedule"])
        else:
            ctx, schedule = snapshot_from_data(data, year=payload["year"])
        checked = validate(ctx, schedule)
        return {"validation": checked.to_dict()} if checked.valid else {"failure": "invalid"}
    original = restore_context(payload["context"])
    ctx = deepcopy(original)
    reference = roster(payload["reference"])
    workflow = payload["workflow"]
    req = payload["request"]
    for month in ctx.months.values():
        month.update(v0_id=None, v1_id=None, v2_id=None, v1_approved_at=None, v1_approved_by=None)
    ctx.reference, ctx.reference_versions = {}, {}
    params = dict(req["config"]["parameters"], order=req["config"]["order"])
    log = QuietLog()
    with redirect_stdout(log), redirect_stderr(log):
        result = run_workflow(workflow, ctx, reference, params, req["options"],
                              payload["personnel"], payload["changes"], payload["month"], log)
    output = result.get("schedule")
    if not output or not result.get("validation", {}).get("valid"):
        return {"failure": "no_schedule"}
    final = restore_context(result["context"]) if result.get("context") else ctx
    checked = validate(final, output)
    if not checked.valid or set(output) != set(original.days):
        return {"failure": "invalid"}
    before = original.to_dict()
    patch = {k: v for k, v in final.to_dict().items() if v != before[k]}
    report = run_report(result, req, reference, checked.to_dict())
    audit = dict(version=result.get("version"), workflow=workflow, generation=payload["generation"],
                 config=req["config"], options=req["options"],
                 baseline=result.get("ot_baseline_schedule"), entitlement=result.get("annual_ot_gate"),
                 seed=result.get("seed_selection", result.get("seed_report")), report=report)
    # Same cutoff as Service.protect_elapsed. Apply can happen later, without a solver online.
    cutoff = None
    for day, row in reference.items():
        for pid, code in row.items():
            if output[day].get(pid) == code:
                continue
            limit = datetime.fromisoformat(day).replace(tzinfo=LOCAL_TZ) + timedelta(days=1)
            if code not in ("OFF", "BKD"):
                limit = min(limit, code_start(day, code, original.months[day[:7]]["rules"]))
            cutoff = min(cutoff, limit) if cutoff else limit
    return dict(schedule=output, patch=patch, report=report, audit=audit,
                expires=cutoff.isoformat() if cutoff else None)


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


class Client:
    def __init__(self, url):
        parts = urlsplit(url)
        if parts.scheme != "https" and not (parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost", "::1")):
            raise ValueError("HTTPS required outside loopback")
        if parts.username or parts.password or parts.path not in ("", "/") or parts.query or parts.fragment:
            raise ValueError("Expected site origin")
        self.url = url.rstrip("/")
        self.opener = build_opener(NoRedirect)
        self.headers = {"Cookie": "CF_Authorization=" + os.environ["AUTOSHIFT_ACCESS_JWT"],
                        "Origin": self.url, "Content-Type": "application/json"}
        self.headers["X-CSRF-Token"] = self.call("/auth/me")["csrf"]

    def call(self, path, body=None):
        data = json.dumps(body, allow_nan=False).encode() if body is not None else None
        request = Request(self.url + "/api" + path, data=data, headers=self.headers)
        with self.opener.open(request, timeout=90) as response:
            return json.load(response)

    def once(self):
        job = self.call("/solver/claim", {})["job"]
        if not job:
            return False
        path = "/solver/" + str(job["id"])
        # Communicate drains both pipes while the parent polls for cancellation.
        with subprocess.Popen([sys.executable, "-B", __file__, "--compute"],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
            data = json.dumps(job).encode()
            try:
                while True:
                    try:
                        out, _ = proc.communicate(data, timeout=3)
                        break
                    except subprocess.TimeoutExpired:
                        data = None
                        if not self.call(path + "/heartbeat", {})["running"]:
                            return True
                result = json.loads(out) if proc.returncode == 0 else {"failure": "solver"}
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait()
        self.call(path + "/finish", result)
        print("Job", job["id"], result.get("failure", "completed"), flush=True)
        return True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url")
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--compute", action="store_true", help=argparse.SUPPRESS)
    args = parser.parse_args()
    if args.compute:
        from adapter import encode
        try:
            value = solve(json.load(sys.stdin.buffer))
            sys.stdout.buffer.write(encode(value).encode())
        except Exception:
            sys.stdout.buffer.write(b'{"failure":"solver"}')
        return
    if not args.url:
        parser.error("--url is required")
    client = Client(args.url)
    while True:
        try:
            client.once()
        except HTTPError as exc:
            if args.once or exc.code != 409:
                raise
            print("Job cancelled or stale. Waiting for the next job.", flush=True)
        if args.once:
            break
        time.sleep(3)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except HTTPError as exc:
        sys.exit("Solver API HTTP " + str(exc.code))
    except (KeyError, OSError, ValueError):
        sys.exit("Check solver URL, Access session and connectivity.")
