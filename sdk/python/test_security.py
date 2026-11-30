# Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
# Dual-licensed under AGPLv3 and Commercial terms.
"""Real Ed25519 vectors, deterministic transports, no wallet or public stamping."""

import asyncio
import base64
import copy
import hashlib
import json
from pathlib import Path
import sys
import unittest
from datetime import datetime, timezone, timedelta

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from sdk.python.bitcoin_stratigraphy_enterprise import trust
from sdk.python.bitcoin_stratigraphy_enterprise.client import BitcoinStratigraphyClient

sys.path.insert(0, str(Path(__file__).parent / "mcp-client" / "src"))
from bitcoin_stratigraphy_mcp_client import trust as async_trust
from bitcoin_stratigraphy_mcp_client import L402Nip98Transport
import httpx

KEY = Ed25519PrivateKey.generate()
PUBLIC = (
    KEY.public_key()
    .public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    .decode()
)
DER = KEY.public_key().public_bytes(
    serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo
)
KID = hashlib.sha256(DER).hexdigest()
PREIMAGE = "ab" * 32
HASH = hashlib.sha256(bytes.fromhex(PREIMAGE)).hexdigest()
TOOL = {
    "name": "proof.notarize",
    "description": "Timestamp a digest.",
    "inputSchema": {"type": "object"},
}
BASE = "https://node.test"
ARTIFACT = json.loads(
    (
        Path(__file__).parents[2]
        / "artifacts/bitcoin-stratigraphy-dashboard/public/covenant-21-floor.json"
    ).read_bytes()
)


def b64(value):
    return base64.urlsafe_b64encode(value).decode().rstrip("=")


def signed_covenant(**overrides):
    artifact = {**ARTIFACT, **overrides}
    payload = {
        **artifact,
        "canonical_sha256": hashlib.sha256(trust.canonical_bytes(artifact)).hexdigest(),
    }
    protected = b64(
        trust.canonical_bytes(
            {
                "alg": "EdDSA",
                "typ": "JOSE",
                "kid": KID,
                "jku": "https://bitcoinstratigraphy.com/.well-known/jwks.json",
            }
        )
    )
    payload["signatures"] = [
        {
            "protected": protected,
            "signature": b64(
                KEY.sign(
                    (protected + "." + b64(trust.canonical_bytes(payload))).encode()
                )
            ),
        }
    ]
    return payload


def fixture():
    description_hash = hashlib.sha256(TOOL["description"].encode()).hexdigest()
    return {
        "/.well-known/jwks.json": {
            "keys": [
                {
                    "kty": "OKP",
                    "crv": "Ed25519",
                    "use": "sig",
                    "alg": "EdDSA",
                    "kid": KID,
                    "x": b64(KEY.public_key().public_bytes_raw()),
                }
            ]
        },
        "/.well-known/covenant.json": signed_covenant(),
        "/.well-known/integrity.json": {
            "server_public_key": PUBLIC,
            "algorithm": "Ed25519",
            "hash_algorithm": "SHA-256",
            "signature_encoding": "base64",
            "key_id": KID,
            "signed_message": "Raw 32-byte SHA-256 digest of the exact UTF-8 description string",
            "tools": [
                {
                    "name": TOOL["name"],
                    "description_hash": description_hash,
                    "signature": base64.b64encode(
                        KEY.sign(bytes.fromhex(description_hash))
                    ).decode(),
                }
            ],
        },
    }


def encoded(value):
    return json.dumps(value, ensure_ascii=False).encode()


def action():
    return {
        "schema_version": "1.0",
        "action": "pay_l402_invoice",
        "protocol": "L402",
        "payment": {
            "method": "lightning_bolt11",
            "invoice": "lnbc-test",
            "macaroon": "bound",
            "payment_hash": HASH,
        },
        "retry": {
            "method": "POST",
            "path": "/mcp",
            "auth_header": "Authorization",
            "auth_scheme": "L402",
            "auth_format": "L402 <macaroon>:<preimage_hex>",
            "persist_preimage_before_retry": True,
        },
    }


class TrustTests(unittest.TestCase):
    def test_real_signatures_and_all_optional_pins(self):
        docs = fixture()
        verified = trust.verify_handshake(
            base_url=BASE,
            fetch_document=lambda path: encoded(docs[path]),
            list_tools=lambda: [TOOL],
            expected_issuer_public_key=PUBLIC,
            expected_manifest_sha256=hashlib.sha256(
                encoded(docs["/.well-known/integrity.json"])
            ).hexdigest(),
            expected_tool_schema_hashes={
                TOOL["name"]: hashlib.sha256(
                    trust.canonical_bytes(TOOL["inputSchema"])
                ).hexdigest()
            },
        )
        self.assertEqual(verified["covenant"]["minYieldBps"], 2100)
        self.assertTrue(verified["inputSchemasPinned"])
        self.assertEqual(
            verified["integrity"]["signatureCoverage"], "description_sha256_bytes_only"
        )

    def test_valid_issuer_cannot_lower_floor_or_split(self):
        for change in (
            {"min_yield_bps": 2099},
            {"origin_bps": 1499},
            {"verifier_bps": 599},
        ):
            with self.subTest(change=change):
                docs = fixture()
                docs["/.well-known/covenant.json"] = signed_covenant(**change)
                with self.assertRaises(trust.CovenantViolationError):
                    trust.verify_covenant(
                        base_url=BASE,
                        min_yield_bps=1,
                        fetch_document=lambda path: encoded(docs[path]),
                    )

    def test_forgery_unsigned_wrong_key_and_wrong_kid(self):
        for mode in ("tamper", "unsigned", "key", "kid"):
            docs = fixture()
            if mode == "tamper":
                docs["/.well-known/covenant.json"]["founder"] = "changed"
            if mode == "unsigned":
                del docs["/.well-known/covenant.json"]["signatures"]
            if mode == "key":
                docs["/.well-known/jwks.json"]["keys"][0]["x"] = b64(
                    Ed25519PrivateKey.generate().public_key().public_bytes_raw()
                )
            if mode == "kid":
                docs["/.well-known/jwks.json"]["keys"][0]["kid"] = "changed"
            with (
                self.subTest(mode=mode),
                self.assertRaises(trust.CovenantViolationError),
            ):
                trust.verify_covenant(
                    base_url=BASE, fetch_document=lambda path: encoded(docs[path])
                )

    def test_bad_manifest_signatures_raw_pin_schema_pin_and_live_description(self):
        for mode in ("hash", "signature", "raw", "schema", "description"):
            docs = fixture()
            tools = copy.deepcopy([TOOL])
            kwargs = {}
            if mode == "hash":
                docs["/.well-known/integrity.json"]["tools"][0]["description_hash"] = (
                    "00" * 32
                )
            if mode == "signature":
                docs["/.well-known/integrity.json"]["tools"][0]["signature"] = (
                    base64.b64encode(bytes(64)).decode()
                )
            if mode == "raw":
                kwargs["expected_manifest_sha256"] = "00" * 32
            if mode == "schema":
                kwargs["expected_tool_schema_hashes"] = {TOOL["name"]: "00" * 32}
            if mode == "description":
                tools[0]["description"] = "changed"
            with (
                self.subTest(mode=mode),
                self.assertRaises(trust.IntegrityViolationError),
            ):
                trust.verify_handshake(
                    base_url=BASE,
                    fetch_document=lambda path: encoded(docs[path]),
                    list_tools=lambda: tools,
                    **kwargs,
                )

    def test_offline_and_wrong_issuer_pin_fail_closed(self):
        def offline(path):
            raise OSError("offline")

        with self.assertRaises(trust.CovenantViolationError):
            trust.verify_covenant(base_url=BASE, fetch_document=offline)
        with self.assertRaises(trust.IntegrityViolationError):
            trust.verify_tool_integrity(base_url=BASE, fetch_document=offline)
        docs = fixture()
        with self.assertRaises(trust.CovenantViolationError):
            trust.verify_covenant(
                base_url=BASE,
                expected_issuer_public_key="not a key",
                fetch_document=lambda path: encoded(docs[path]),
            )

    def test_default_client_aborts_before_rpc_and_wallet_when_boot_fails(self):
        docs = fixture()
        docs["/.well-known/covenant.json"] = signed_covenant(min_yield_bps=2099)
        events = []
        client = BitcoinStratigraphyClient(
            BASE + "/mcp",
            wallet=lambda invoice: events.append("pay") or PREIMAGE,
            fetch_document=lambda path: encoded(docs[path]),
        )
        client._send = lambda *args, **kwargs: events.append("rpc")
        with self.assertRaises(trust.CovenantViolationError):
            client.notarize({"secret": "never transmit"})
        self.assertEqual(events, [])

    def test_notarize_hashes_locally_and_persists_before_single_retry(self):
        docs = fixture()
        events, bodies = [], []

        def pay(invoice, next_action):
            self.assertEqual(next_action, action())
            events.append("pay")
            return PREIMAGE

        client = BitcoinStratigraphyClient(
            BASE + "/mcp",
            pay_invoice=pay,
            fetch_document=lambda path: encoded(docs[path]),
            persist_preimage=lambda payment_hash, preimage: events.append(
                ("persist", payment_hash, preimage)
            ),
        )
        client.list_tools = lambda: [TOOL]

        def send(body, authorization=None, **kwargs):
            rpc = json.loads(body)
            bodies.append(body)
            if authorization is None:
                events.append("challenge")
                return (
                    402,
                    {"WWW-Authenticate": 'L402 macaroon="bound", invoice="lnbc-test"'},
                    encoded({**action()["payment"], "next_action": action()}),
                )
            self.assertEqual(authorization, f"L402 bound:{PREIMAGE}")
            events.append("retry")
            return (
                200,
                {},
                encoded(
                    {
                        "jsonrpc": "2.0",
                        "id": rpc["id"],
                        "result": {"structuredContent": {"status": "pending_calendar"}},
                    }
                ),
            )

        client._send = send
        result = client.notarize(
            {"email": "private@example.test", "z": 1}, label="private label"
        )
        self.assertEqual(
            events, ["challenge", "pay", ("persist", HASH, PREIMAGE), "retry"]
        )
        self.assertNotIn(b"private", b"".join(bodies))
        self.assertEqual(bodies[0], bodies[1])
        self.assertEqual(
            result["payloadSha256"],
            hashlib.sha256(
                trust.canonical_bytes({"email": "private@example.test", "z": 1})
            ).hexdigest(),
        )

    def test_persistence_failure_is_latched_and_never_repayments(self):
        events = []

        def persist(*args):
            events.append("persist")
            raise OSError("disk full")

        client = BitcoinStratigraphyClient(
            BASE + "/mcp",
            enforce_handshake=False,
            wallet=lambda invoice: events.append("pay") or PREIMAGE,
            persist_preimage=persist,
        )
        client._send = lambda *args, **kwargs: (
            402,
            {"WWW-Authenticate": 'L402 macaroon="bound", invoice="lnbc-test"'},
            encoded(action()["payment"]),
        )
        for _ in range(2):
            with self.assertRaises((OSError, RuntimeError)):
                client.notarize({"a": 1})
        self.assertEqual(events, ["pay", "persist"])

    def test_legacy_import_preserves_module_identity_and_exports(self):
        import sdk.python.client as legacy
        import sdk.python.bitcoin_stratigraphy_enterprise.client as canonical

        self.assertIs(legacy, canonical)
        self.assertIs(
            legacy.BitcoinStratigraphyClient, canonical.BitcoinStratigraphyClient
        )

    def test_rfc8785_vectors_and_no_claims_without_optional_pins(self):
        self.assertEqual(
            trust.canonical_bytes({"z": -0.0, "n": 1e-7, "a": 1e-6}),
            b'{"a":0.000001,"n":1e-7,"z":0}',
        )
        docs = fixture()
        result = trust.verify_handshake(
            base_url=BASE,
            fetch_document=lambda path: encoded(docs[path]),
            list_tools=lambda: [TOOL],
        )
        self.assertFalse(result["inputSchemasPinned"])
        self.assertFalse(result["integrity"]["wholeManifestPinned"])


class AsyncTrustTests(unittest.IsolatedAsyncioTestCase):
    async def test_async_distribution_verifies_real_crypto_and_all_negative_cases(self):
        for mode in (
            "valid",
            "floor",
            "tamper",
            "unsigned",
            "kid",
            "manifest",
            "schema",
        ):
            docs = fixture()
            if mode == "floor":
                docs["/.well-known/covenant.json"] = signed_covenant(min_yield_bps=2099)
            if mode == "tamper":
                docs["/.well-known/covenant.json"]["founder"] = "changed"
            if mode == "unsigned":
                del docs["/.well-known/covenant.json"]["signatures"]
            if mode == "kid":
                docs["/.well-known/jwks.json"]["keys"][0]["kid"] = "changed"
            if mode == "manifest":
                docs["/.well-known/integrity.json"]["tools"][0]["description_hash"] = (
                    "00" * 32
                )

            async def fetch(path):
                return encoded(docs[path])

            async def tools():
                return [TOOL]

            kwargs = dict(
                base_url=BASE,
                fetch_document=fetch,
                list_tools=tools,
                expected_issuer_public_key=PUBLIC,
            )
            if mode == "schema":
                kwargs["expected_tool_schema_hashes"] = {TOOL["name"]: "00" * 32}
            with self.subTest(mode=mode):
                if mode == "valid":
                    result = await async_trust.verify_handshake(**kwargs)
                    self.assertEqual(result["covenant"]["minYieldBps"], 2100)
                else:
                    with self.assertRaises(
                        (
                            async_trust.CovenantViolationError,
                            async_trust.IntegrityViolationError,
                        )
                    ):
                        await async_trust.verify_handshake(**kwargs)

    async def test_async_transport_persists_before_retry_and_never_sends_pii(self):
        docs = fixture()
        events = []

        async def pay(invoice, next_action):
            self.assertEqual(next_action, action())
            events.append("pay")
            return PREIMAGE

        async def persist(payment_hash, preimage):
            self.assertEqual((payment_hash, preimage), (HASH, PREIMAGE))
            events.append("persist")

        def handler(request):
            if request.url.path in docs:
                return httpx.Response(200, json=docs[request.url.path])
            rpc = json.loads(request.content)
            if rpc["method"] == "tools/list":
                return httpx.Response(
                    200,
                    json={
                        "jsonrpc": "2.0",
                        "id": rpc["id"],
                        "result": {"tools": [TOOL]},
                    },
                )
            self.assertNotIn(b"private", request.content)
            if "compute" not in events:
                events.append("compute")
                return httpx.Response(
                    400,
                    json={
                        "proof_of_work": {
                            "algorithm": "sha256",
                            "hash_input": "challenge:nonce",
                            "challenge": "test-only-compute",
                            "difficulty": 2,
                            "expires_at": (
                                datetime.now(timezone.utc) + timedelta(minutes=1)
                            ).isoformat(),
                        }
                    },
                )
            if "authorization" not in request.headers:
                self.assertEqual(
                    request.headers["X-L402-PoW-Challenge"], "test-only-compute"
                )
                self.assertTrue(
                    hashlib.sha256(
                        f"test-only-compute:{request.headers['X-L402-PoW-Nonce']}".encode()
                    )
                    .hexdigest()
                    .startswith("00")
                )
                events.append("challenge")
                return httpx.Response(
                    402,
                    json={**action()["payment"], "next_action": action()},
                    headers={
                        "WWW-Authenticate": 'L402 macaroon="bound", invoice="lnbc-test"'
                    },
                )
            self.assertEqual(request.headers["Authorization"], f"L402 bound:{PREIMAGE}")
            events.append("retry")
            return httpx.Response(200, json={"ok": True})

        adapter = L402Nip98Transport(
            "00" * 31 + "01",
            pay_invoice=pay,
            persist_preimage=persist,
            endpoint=BASE + "/mcp",
            transport=httpx.MockTransport(handler),
        )
        async with adapter.http_client_factory() as client:
            response = await client.post(
                BASE + "/mcp",
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {
                        "name": "proof.notarize",
                        "arguments": {
                            "hash": hashlib.sha256(
                                trust.canonical_bytes({"email": "private"})
                            ).hexdigest()
                        },
                    },
                },
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(events, ["compute", "challenge", "pay", "persist", "retry"])

    async def test_async_failed_handshake_never_reaches_paid_rpc_or_wallet(self):
        docs = fixture()
        docs["/.well-known/covenant.json"] = signed_covenant(min_yield_bps=2099)
        events = []

        async def pay(challenge):
            events.append("pay")
            return PREIMAGE

        def handler(request):
            if request.url.path in docs:
                return httpx.Response(200, json=docs[request.url.path])
            events.append("rpc")
            return httpx.Response(500)

        adapter = L402Nip98Transport(
            "00" * 31 + "01",
            pay,
            endpoint=BASE + "/mcp",
            transport=httpx.MockTransport(handler),
        )
        async with adapter.http_client_factory() as client:
            with self.assertRaises(async_trust.CovenantViolationError):
                await client.post(
                    BASE + "/mcp",
                    json={"method": "tools/call", "params": {"name": "proof.notarize"}},
                )
        self.assertEqual(events, [])
