"""Local mock server (standard library only).

Mimics the *shape* of a few endpoints described in Flagright's public API docs
so the integration order can be practised without credentials:

    POST /consumer/users
    POST /business/users
    POST /transactions              (verify a transaction)
    GET  /management/alerts         (mock-only convenience)
    PATCH /management/alerts/{id}   (mock-only: close an alert)

Run:  python -m flagright_mock.server   (default http://127.0.0.1:8080)
Any non-empty x-api-key header is accepted. No real keys are ever needed.
"""
from __future__ import annotations

import json
import os
import re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from .engine import ApiError, Engine

ENGINE = Engine()


class Handler(BaseHTTPRequestHandler):
    server_version = "FlagrightMock/0.1"

    # -- helpers -------------------------------------------------------
    def _send(self, status: int, body: dict | list) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _json_body(self) -> dict:
        length = int(self.headers.get("Content-Length") or 0)
        try:
            body = json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            raise ApiError(400, "body must be valid JSON")
        if not isinstance(body, dict):
            raise ApiError(400, "body must be a JSON object")
        return body

    def _authed(self) -> None:
        if not self.headers.get("x-api-key"):
            raise ApiError(401, "missing x-api-key header (any non-empty value works in this mock)")

    def _route(self, method: str) -> None:
        try:
            self._authed()
            path = self.path.split("?")[0].rstrip("/")
            if method == "POST" and path == "/consumer/users":
                return self._send(200, ENGINE.create_user("CONSUMER", self._json_body()))
            if method == "POST" and path == "/business/users":
                return self._send(200, ENGINE.create_user("BUSINESS", self._json_body()))
            if method == "POST" and path == "/transactions":
                return self._send(200, ENGINE.verify_transaction(self._json_body()))
            if method == "GET" and path == "/management/alerts":
                return self._send(200, ENGINE.list_alerts())
            m = re.fullmatch(r"/management/alerts/([\w-]+)", path)
            if method == "PATCH" and m:
                outcome = self._json_body().get("outcome", "")
                return self._send(200, ENGINE.close_alert(m.group(1), outcome))
            raise ApiError(404, f"no such route: {method} {path}")
        except ApiError as e:
            self._send(e.status, {"error": e.message})

    def do_GET(self): self._route("GET")
    def do_POST(self): self._route("POST")
    def do_PATCH(self): self._route("PATCH")

    def log_message(self, fmt, *args):  # quieter console
        print(f"{self.command} {self.path} -> {args[1] if len(args) > 1 else ''}")


def main() -> None:
    port = int(os.environ.get("PORT", "8080"))
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"Mock transaction-monitoring API on http://127.0.0.1:{port}  (Ctrl+C to stop)")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nstopped")


if __name__ == "__main__":
    main()
