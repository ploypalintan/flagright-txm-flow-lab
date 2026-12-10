import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

from flagright_mock import server
from flagright_mock.engine import Engine


def call(base, method, path, body=None, key="test-key"):
    data = json.dumps(body).encode() if body is not None else None
    req = urllib.request.Request(base + path, data=data, method=method)
    req.add_header("Content-Type", "application/json")
    if key:
        req.add_header("x-api-key", key)
    try:
        with urllib.request.urlopen(req) as resp:
            return resp.status, json.loads(resp.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read())


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        server.ENGINE = Engine()
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        cls.base = f"http://127.0.0.1:{cls.srv.server_address[1]}"
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()

    def test_requires_api_key(self):
        status, _ = call(self.base, "GET", "/management/alerts", key=None)
        self.assertEqual(status, 401)

    def test_full_flow(self):
        self.assertEqual(call(self.base, "POST", "/consumer/users", {"userId": "a", "name": "A"})[0], 200)
        self.assertEqual(call(self.base, "POST", "/business/users", {"userId": "b", "name": "B Ltd"})[0], 200)
        status, body = call(self.base, "POST", "/transactions", {
            "transactionId": "t1", "type": "TRANSFER", "timestamp": 1_700_000_000_000,
            "originUserId": "a", "destinationUserId": "b",
            "originAmountDetails": {"transactionAmount": 25_000, "transactionCurrency": "SGD"},
        })
        self.assertEqual((status, body["status"]), (200, "FLAG"))
        status, alerts = call(self.base, "GET", "/management/alerts")
        self.assertEqual((status, len(alerts)), (200, 1))
        status, closed = call(self.base, "PATCH", f"/management/alerts/{body['alertId']}", {"outcome": "TRUE_POSITIVE"})
        self.assertEqual((status, closed["status"]), (200, "CLOSED"))

    def test_unknown_route_404(self):
        self.assertEqual(call(self.base, "GET", "/nope")[0], 404)


if __name__ == "__main__":
    unittest.main()
