"""SDK-only, secret-free interoperability tests against freshly generated backend fixtures."""

import base64
import copy
import json
import subprocess
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from bitcoin_stratigraphy_enterprise import (
    GroundedSession,
    GroundingResponse,
    GroundingVerificationError,
    PaymentRequiredError,
    ground_session,
    pin_manifest,
    verify_context,
    verify_manifest,
    verify_signed_artifact_offline,
)

ROOT = Path(__file__).resolve().parents[1]
CHALLENGE = {"x402Version": 2, "accepts": [{"scheme": "exact", "network": "eip155:8453", "amount": "1000"}]}


def encoded(value):
    return base64.b64encode(json.dumps(value).encode()).decode()


class MockTransport:
    def __init__(self, fixture, overrides=None, pay=None):
        self.fixture = fixture
        self.overrides = overrides or {}
        self.pay = pay
        self.calls = []

    def __call__(self, method, url, *, headers, body, timeout):
        path = urlsplit(url).path
        self.calls.append({"method": method, "path": path, "headers": headers, "body": body, "timeout": timeout})
        if self.pay and method == "POST" and (
            self.pay == "reject" or sum(c["method"] == "POST" for c in self.calls) == 1
        ):
            return GroundingResponse(402, {"PAYMENT-REQUIRED": encoded(CHALLENGE)}, b"{}")
        f = self.fixture
        docs = {
            "/.well-known/jwks.json": f["jwks"],
            "/api/v1/grounding/daily": f["beacon"],
            "/.well-known/agent-skills.json": f["skill"],
            "/SKILL.md": f["rawSkillText"],
            "/api/v1/guard/manifest/pin": f["pin"],
            "/api/v1/guard/manifest/verify": f["verified"],
            "/api/v1/guard/context/verify": f["clean"],
            **self.overrides,
        }
        value = docs[path]  # Unexpected URLs always fail, including artifact-selected URLs.
        data = value.encode() if isinstance(value, str) else json.dumps(value).encode()
        return GroundingResponse(200, {"PAYMENT-RESPONSE": encoded({"success": True})} if self.pay else {}, data)


class GroundingTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.f = json.loads(subprocess.check_output(
            ["node", "tests/helpers/grounding-fixtures.mjs"], cwd=ROOT, timeout=60,
        ))

    def test_public_exports_and_full_session(self):
        t = MockTransport(self.f)
        session = ground_session(transport=t, verify_skill=True)
        self.assertIsInstance(session, GroundedSession)
        self.assertEqual(session.bitcoin_height, 123)
        self.assertEqual(session.beacon_date_utc, "2026-12-02")
        self.assertEqual(session.skill_manifest["payload_sha256"], self.f["skill"]["payload_sha256"])
        self.assertEqual(len(t.calls), 4)
        self.assertEqual(session.pin_manifest(self.f["pinInput"])["verdict"], "PINNED")
        self.assertEqual(session.verify_manifest(self.f["verifyInput"])["verdict"], "VERIFIED")
        self.assertEqual(session.verify_context(self.f["cleanInput"])["verdict"], "CLEAN")
        self.assertEqual(sum(c["path"] == "/.well-known/jwks.json" for c in t.calls), 1)

    def test_session_failure_cases(self):
        f = self.f
        overrides = [
            {"/api/v1/grounding/daily": {**f["beacon"], "beacon_date_utc": "2000-01-01"}},
            {"/.well-known/jwks.json": {"keys": []}},
            {"/api/v1/grounding/daily": f["degraded"]},
            {"/SKILL.md": f["rawSkillText"] + "x"},
            {"/api/v1/grounding/daily": f["crossProtocol"]},
            {"/api/v1/grounding/daily": f["badKid"]},
        ]
        for override in overrides:
            with self.subTest(paths=list(override)), self.assertRaises(GroundingVerificationError):
                ground_session(transport=MockTransport(f, override), verify_skill=True)

    def test_degraded_opt_in_and_jwks_snapshot(self):
        jwks = copy.deepcopy(self.f["jwks"])
        t = MockTransport(self.f, {"/api/v1/grounding/daily": self.f["degraded"]})
        session = ground_session(jwks=jwks, transport=t, allow_degraded_anchor=True)
        jwks["keys"][0]["x"] = "A" * 43
        session.jwks["keys"].clear()  # Public diagnostics cannot mutate private session trust.
        self.assertIsNone(session.bitcoin_height)
        self.assertEqual(session.verify_context(self.f["cleanInput"])["verdict"], "CLEAN")
        self.assertFalse(any("jwks" in c["path"] for c in t.calls))

    def test_offline_all_domains_and_jcs_interoperability(self):
        f = self.f
        for artifact in [f["beacon"], f["skill"], f["pin"]["receipt"], f["verified"]["receipt"],
                         f["clean"]["receipt"], f["unicode"]]:
            with self.subTest(kind=artifact.get("receipt_type", artifact.get("manifest_type"))):
                self.assertEqual(verify_signed_artifact_offline(artifact, f["jwks"])["payload_sha256"],
                                 artifact["payload_sha256"])
        verify_signed_artifact_offline(f["skill"], f["jwks"], f["rawSkillText"])
        verify_signed_artifact_offline(f["skill"], f["jwks"], f["rawSkillText"].encode())
        with self.assertRaises(GroundingVerificationError):
            verify_signed_artifact_offline(f["skill"], f["jwks"], f["rawSkillText"] + "x")

    def test_offline_rejects_unknown_missing_issuer_and_malformed_artifacts(self):
        f = self.f
        mutations = [
            {"receipt_type": "unknown"},
            {"manifest_type": "agent_skills_discovery_v1"},
            {"issuer_kid": None},
            {"signature_ed25519": f["pin"]["receipt"]["signature_ed25519"] + "="},
            {"allow_execution": False},
            {"payload_sha256": "00" * 32},
        ]
        for changes in mutations:
            with self.subTest(changes=list(changes)), self.assertRaises(GroundingVerificationError):
                verify_signed_artifact_offline({**f["pin"]["receipt"], **changes}, f["jwks"])
        with self.assertRaises(GroundingVerificationError):
            verify_signed_artifact_offline({"receipt_type": []}, f["jwks"])

    def test_jwks_requires_unique_public_ed25519_fingerprint(self):
        for mutation in ["wrong-x", "duplicate", "private", "wrong-alg"]:
            jwks = copy.deepcopy(self.f["jwks"])
            if mutation == "wrong-x":
                jwks["keys"][0]["x"] = "A" * 43
            elif mutation == "duplicate":
                jwks["keys"].append(copy.deepcopy(jwks["keys"][0]))
            elif mutation == "private":
                jwks["keys"][0]["d"] = "A" * 43
            else:
                jwks["keys"][0]["alg"] = "HS256"
            with self.subTest(mutation=mutation), self.assertRaises(GroundingVerificationError):
                verify_signed_artifact_offline(self.f["beacon"], jwks)

    def test_manifest_round_trip_and_blocked_policy(self):
        t = MockTransport(self.f)
        pin = pin_manifest(self.f["pinInput"], transport=t, jwks=self.f["jwks"])
        good = verify_manifest({**self.f["verifyInput"], "baseline_receipt": pin}, transport=t)
        self.assertEqual(good["verdict"], "VERIFIED")
        self.assertTrue(good["allow_execution"])
        t = MockTransport(self.f, {"/api/v1/guard/manifest/verify": self.f["changed"]})
        bad = verify_manifest(self.f["changedInput"], transport=t)
        self.assertEqual(bad["verdict"], "RUG_PULL_DETECTED")
        self.assertFalse(bad["allow_execution"])
        with self.assertRaises(GroundingVerificationError):
            verify_manifest(self.f["changedInput"], transport=t, raise_on_blocked=True)

    def test_context_detection_zero_echo_and_blocked_policy(self):
        self.assertTrue(verify_context(self.f["cleanInput"], transport=MockTransport(self.f))["allow_ingestion"])
        t = MockTransport(self.f, {"/api/v1/guard/context/verify": self.f["poison"]})
        receipt = verify_context(self.f["poisonInput"], transport=t)
        self.assertEqual(receipt["verdict"], "POISONING_DETECTED")
        self.assertFalse(receipt["allow_ingestion"])
        self.assertNotIn(self.f["poisonInput"]["items"][0]["content"], json.dumps(receipt))
        with self.assertRaises(GroundingVerificationError):
            verify_context(self.f["poisonInput"], transport=t, raise_on_blocked=True)

    def test_context_request_binding(self):
        with self.assertRaises(GroundingVerificationError):
            verify_context(self.f["poisonInput"], transport=MockTransport(self.f))

    def test_manifest_request_binding(self):
        for fn, body in [
            (pin_manifest, {**self.f["pinInput"], "tools": self.f["changedInput"]["observed_tools"]}),
            (verify_manifest, self.f["changedInput"]),
        ]:
            with self.subTest(fn=fn.__name__), self.assertRaises(GroundingVerificationError):
                fn(body, transport=MockTransport(self.f))

    def test_payment_does_not_trust_forged_receipt_or_receipt_jwks_url(self):
        forged = copy.deepcopy(self.f["clean"])
        forged["receipt"]["jwks_url"] = "https://attacker.invalid/jwks.json"
        t = MockTransport(self.f, {"/api/v1/guard/context/verify": forged}, pay="accept")
        with self.assertRaises(GroundingVerificationError):
            verify_context(self.f["cleanInput"], transport=t, payment_signer=lambda *args: "test-only")
        self.assertEqual(sum(c["method"] == "POST" for c in t.calls), 2)

    def _guards(self):
        return [
            (pin_manifest, self.f["pinInput"], "/api/v1/guard/manifest/pin", self.f["pin"]),
            (verify_manifest, self.f["verifyInput"], "/api/v1/guard/manifest/verify", self.f["verified"]),
            (verify_context, self.f["cleanInput"], "/api/v1/guard/context/verify", self.f["clean"]),
        ]

    def test_all_guards_reject_forged_and_cross_type_http_200(self):
        for fn, body, path, envelope in self._guards():
            forged = copy.deepcopy(envelope)
            forged["receipt"]["payload_sha256"] = "00" * 32
            for response in [forged, {"receipt": self.f["beacon"]}]:
                with self.subTest(fn=fn.__name__), self.assertRaises(GroundingVerificationError):
                    fn(body, transport=MockTransport(self.f, {path: response}))

    def test_all_guards_payment_without_signer(self):
        for fn, body, _, _ in self._guards():
            t = MockTransport(self.f, pay="accept")
            with self.subTest(fn=fn.__name__), self.assertRaises(PaymentRequiredError) as caught:
                fn(body, transport=t)
            self.assertEqual(caught.exception.challenge, CHALLENGE)
            self.assertEqual(sum(c["method"] == "POST" for c in t.calls), 1)
            self.assertFalse(hasattr(caught.exception, "receipt"))

    def test_all_guards_payment_once_and_unsigned_metadata(self):
        for fn, body, _, envelope in self._guards():
            signed = []

            def signer(challenge, raw_header, response):
                self.assertEqual(challenge, CHALLENGE)
                self.assertEqual(json.loads(base64.b64decode(raw_header)), CHALLENGE)
                self.assertEqual(response.status, 402)
                signed.append(True)
                return "test-signed-header"

            t = MockTransport(self.f, pay="accept")
            receipt = fn(body, transport=t, payment_signer=signer)
            self.assertEqual(len(signed), 1)
            posts = [c for c in t.calls if c["method"] == "POST"]
            self.assertEqual(len(posts), 2)
            self.assertEqual(posts[0]["body"], posts[1]["body"])
            self.assertEqual(posts[1]["headers"]["PAYMENT-SIGNATURE"], "test-signed-header")
            self.assertEqual(receipt.payment_response, {"success": True})
            self.assertEqual(verify_signed_artifact_offline(receipt, self.f["jwks"])["payload_sha256"],
                             envelope["receipt"]["payload_sha256"])

    def test_all_guards_rejected_retry_no_receipt(self):
        for fn, body, _, _ in self._guards():
            t = MockTransport(self.f, pay="reject")
            with self.subTest(fn=fn.__name__), self.assertRaises(PaymentRequiredError):
                fn(body, transport=t, payment_signer=lambda *args: "rejected")
            self.assertEqual(sum(c["method"] == "POST" for c in t.calls), 2)

    def test_transport_errors_are_fail_closed(self):
        def broken(*args, **kwargs):
            raise OSError("Synthetic connection failure")
        for action in [
            lambda: ground_session(transport=broken),
            lambda: verify_context(self.f["cleanInput"], transport=broken),
            lambda: ground_session(base_url="https://user:password@example.invalid"),
        ]:
            with self.assertRaises(GroundingVerificationError):
                action()

    def test_stdlib_http_and_redirect_policy(self):
        f = self.f

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                if self.path.startswith("/redirect"):
                    self.send_response(302)
                    self.send_header("Location", "/.well-known/jwks.json")
                    self.end_headers()
                    return
                self.send_response(200)
                self.end_headers()
                self.wfile.write(json.dumps(f["jwks"] if "jwks" in self.path else f["beacon"]).encode())

            def log_message(self, *args):
                pass

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            base_url = f"http://127.0.0.1:{server.server_port}"
            self.assertEqual(ground_session(base_url=base_url).bitcoin_height, 123)
            with self.assertRaises(GroundingVerificationError):
                ground_session(base_url=base_url + "/redirect")
        finally:
            server.shutdown()
            server.server_close()
            thread.join()
