"""Pull one V8 job at a time over HTTP. This process has no D1 credentials."""
import argparse
import json
import os
import ssl
import subprocess
import sys
import time
from contextlib import redirect_stderr, redirect_stdout
from copy import deepcopy
from datetime import datetime, timedelta
from http.client import IncompleteRead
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


def access_token(executable, url, previous=None):
    def run(action):
        try:
            return subprocess.run([executable, "access", action, "--app=" + url] if action == "token"
                                  else [executable, "access", action, url],
                                  stdout=subprocess.PIPE if action == "token" else subprocess.DEVNULL,
                                  stderr=subprocess.DEVNULL, timeout=180 if action == "login" else 30)
        except FileNotFoundError:
            sys.exit("Khong tim thay cloudflared.exe trong PATH hoac thu muc solver.")
        except subprocess.TimeoutExpired:
            sys.exit("Het thoi gian cho Cloudflare Access. Hay chay lai Solver.")

    for attempt in range(2):
        if attempt:
            print("Can xac thuc lai. Hay dang nhap Cloudflare Access tren trinh duyet.", flush=True)
            if run("login").returncode:
                break
        result = run("token")
        token = result.stdout.decode("ascii").strip()
        if not result.returncode and token.count(".") == 2 and not any(c.isspace() for c in token) and token != previous:
            return token
    sys.exit("Khong lay duoc phien Access moi. Kiem tra dang nhap va ket noi.")


def reconnect(action, label, enabled=True):
    delays = (5, 10, 30, 60)
    attempts = 0
    while True:
        try:
            value = action()
        except (OSError, IncompleteRead, json.JSONDecodeError) as exc:
            reason = getattr(exc, "reason", exc)
            if not enabled or isinstance(reason, ssl.SSLCertVerificationError):
                raise
            error = type(reason).__name__
            if isinstance(exc, HTTPError):
                if exc.code not in (408, 429, 500, 502, 503, 504, 520, 521, 522, 523, 524):
                    raise
                error = f"HTTP {exc.code}"
                exc.close()
            delay = delays[min(attempts, len(delays) - 1)]
            attempts += 1
            print(f"{time.strftime('%H:%M:%S')} {label} - {error}. Thu lai sau {delay}s.", flush=True)
            time.sleep(delay)
        else:
            if attempts:
                print("Da ket noi lai.", flush=True)
            return value


class Client:
    def __init__(self, url, cloudflared=None):
        parts = urlsplit(url)
        if parts.scheme != "https" and not (parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost", "::1")):
            raise ValueError("HTTPS required outside loopback")
        if parts.username or parts.password or parts.path not in ("", "/") or parts.query or parts.fragment:
            raise ValueError("Expected site origin")
        self.url = url.rstrip("/")
        self.opener = build_opener(NoRedirect)
        self.cloudflared = cloudflared
        self.token = access_token(cloudflared, self.url) if cloudflared else os.environ["AUTOSHIFT_ACCESS_JWT"]
        self.headers = {"User-Agent": "AutoShift-Solver/10",
                        "Cookie": "CF_Authorization=" + self.token,
                        "Origin": self.url, "Content-Type": "application/json"}
        self.headers["X-CSRF-Token"] = self.call("/auth/me")["csrf"]

    def call(self, path, body=None):
        # A disconnect during Access renewal can leave the new cookie without CSRF.
        if path != "/auth/me" and "X-CSRF-Token" not in self.headers:
            self.headers["X-CSRF-Token"] = self.call("/auth/me")["csrf"]
        try:
            return self.request(path, body)
        except HTTPError as exc:
            # Only retry explicit authentication failures, never a denied role or uncertain write.
            if not self.cloudflared or exc.code not in (302, 303, 307, 401):
                raise
            exc.close()
        self.token = access_token(self.cloudflared, self.url, self.token)
        self.headers["Cookie"] = "CF_Authorization=" + self.token
        self.headers.pop("X-CSRF-Token", None)
        session = self.request("/auth/me")
        self.headers["X-CSRF-Token"] = session["csrf"]
        return session if path == "/auth/me" else self.request(path, body)

    def request(self, path, body=None):
        data = json.dumps(body, allow_nan=False).encode() if body is not None else None
        request = Request(self.url + "/api" + path, data=data, headers=self.headers)
        with self.opener.open(request, timeout=90) as response:
            return json.load(response)

    def once(self, retry=True):
        job = reconnect(lambda: self.call("/solver/claim", {})["job"],
                        "Nhan viec (neu web bi ket Running, kiem tra lai tac vu)", retry)
        if not job:
            return False
        path = "/solver/" + str(job["id"])
        def running():
            active = self.call(path + "/heartbeat", {})["running"]
            if not isinstance(active, bool):
                raise ValueError("Invalid heartbeat")
            return active

        def deliver():
            # A lost response may mean finish already committed. Never resubmit a closed job.
            if not running():
                return False
            self.call(path + "/finish", result)
            return True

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
                        if not reconnect(running, f"Job {job['id']} dang tinh", retry):
                            return True
                result = json.loads(out) if proc.returncode == 0 else {"failure": "solver"}
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait()
        if reconnect(deliver, f"Job {job['id']} giu ket qua trong RAM", retry):
            print("Job", job["id"], result.get("failure", "completed"), flush=True)
        else:
            print("Job", job["id"], "da dong. Kiem tra trang thai tren web.", flush=True)
        return True


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--url")
    parser.add_argument("--cloudflared", help="Use cloudflared for interactive Access login and renewal")
    parser.add_argument("--once", action="store_true")
    parser.add_argument("--check", action="store_true", help="Verify Solver access without claiming work")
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
    retry = not (args.check or args.once)
    client = reconnect(lambda: Client(args.url, args.cloudflared), "Khoi tao Solver", retry)
    if args.check or args.cloudflared:
        # Heartbeat only reads job status and uses the same auth gates as claim.
        result = reconnect(lambda: client.call("/solver/1/heartbeat", {"probe": True}), "Kiem tra Solver", retry)
        if not isinstance(result.get("running"), bool):
            sys.exit("Unexpected heartbeat response.")
        if args.check:
            print("Solver access OK. No job claimed.")
            return
        print("Da ket noi. Dang cho tac vu Solver. Nhan Ctrl+C de dung.", flush=True)
    while True:
        try:
            client.once(retry)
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
        # Never log Access redirects, cookies or server response bodies.
        path = urlsplit(exc.geturl()).path
        hint = ""
        if exc.code in (301, 302, 303, 307, 308, 401):
            hint = "Check Access session and app audience."
        elif exc.code == 403:
            body = exc.read(4096)
            if b"error code: 1010" in body:
                hint = "Cloudflare 1010: request rejected before Worker."
            elif exc.headers.get_content_type() == "application/json":
                hint = "Check active D1 account." if path == "/api/auth/me" else "Check admin role, SOLVER_EMAIL, Origin and CSRF."
            else:
                hint = "Check Cloudflare Access and edge rules."
        sys.exit(f"Solver API HTTP {exc.code} {path} {hint}".strip())
    except (KeyError, OSError, ValueError, IncompleteRead) as exc:
        sys.exit(f"Solver {type(exc).__name__}. Check solver URL, Access session and connectivity.")
