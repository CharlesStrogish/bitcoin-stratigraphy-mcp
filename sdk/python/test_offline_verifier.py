# Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
# Dual-licensed under AGPLv3 and Commercial terms.
"""Offline parity tests for PB-4 Python verifier (covenant, PB-2 chain, PB-3 mandate)."""

from __future__ import annotations

import base64
import copy
import hashlib
import unittest

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives.serialization import Encoding, PublicFormat

from bitcoin_stratigraphy_enterprise import (
    canonicalize_rfc8785,
    verify_causal_chain,
    verify_covenant_pin,
    verify_mandate_witness,
)


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def _make_jwks(priv: Ed25519PrivateKey, kid: str = "test-kid-1") -> dict:
    raw_pub = priv.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
    return {
        "keys": [
            {
                "kty": "OKP",
                "crv": "Ed25519",
                "use": "sig",
                "alg": "EdDSA",
                "kid": kid,
                "x": _b64url(raw_pub),
            }
        ]
    }


def _sign_jws(priv: Ed25519PrivateKey, payload: dict, kid: str = "test-kid-1") -> dict:
    prot = _b64url(canonicalize_rfc8785({"alg": "EdDSA", "typ": "JOSE", "kid": kid}))
    body = _b64url(canonicalize_rfc8785(payload))
    sig = _b64url(priv.sign(f"{prot}.{body}".encode("ascii")))
    return {"protected": prot, "signature": sig}


def _attach_causal_yield(
    core: dict,
    priv: Ed25519PrivateKey,
    *,
    route: str,
    gross_fee: int,
    parent_hash: str | None,
    depth: int,
    eligible: bool = True,
    kid: str = "test-kid-1",
) -> dict:
    receipt_hash = hashlib.sha256(canonicalize_rfc8785(core)).hexdigest()
    link_sha = hashlib.sha256(
        canonicalize_rfc8785(
            {
                "chain_depth": depth,
                "parent_receipt_hash": parent_hash,
                "receipt_hash": receipt_hash,
                "route": route,
            }
        )
    ).hexdigest()
    unsigned_causal = {
        "schema_version": "bs.causal.v1",
        "route": route,
        "receipt_hash": receipt_hash,
        "parent_receipt_hash": parent_hash,
        "chain_depth": depth,
        "chain_link_sha256": link_sha,
        "issued_at": "2026-12-16T00:00:00.000Z",
        "jwks_uri": "https://bitcoinstratigraphy.com/.well-known/jwks.json",
    }
    causal_bytes = canonicalize_rfc8785(unsigned_causal)
    causal = {
        **unsigned_causal,
        "signature": {
            "alg": "EdDSA",
            "kid": kid,
            "canonicalization": "RFC8785",
            "payload_sha256": hashlib.sha256(causal_bytes).hexdigest(),
            "sig_base64url": _b64url(priv.sign(causal_bytes)),
        },
    }
    accrued = (gross_fee * 2100) // 10000 if eligible else 0
    unsigned_yield = {
        "schema_version": "bs.yield.v1",
        "route": route,
        "receipt_hash": receipt_hash,
        "settlement_rail": "aws_billing_x402" if eligible else "dormant",
        "gross_fee_micro_usd": gross_fee,
        "gross_fee_usd": f"{gross_fee / 1_000_000:.6f}",
        "yield_floor_bps": 2100,
        "covenant_sha256": "a" * 64,
        "eligible": eligible,
        "ineligible_reason": None if eligible else "unsettled_or_dormant_mode",
        "accrued_yield_micro_usd": accrued,
        "accrued_yield_usd": f"{accrued / 1_000_000:.6f}",
        "beneficiary_ref_sha256": "b" * 64 if eligible else None,
        "ledger_note": "Cryptographic ledger allocation record; not guaranteed income or automatic payout.",
        "issued_at": "2026-12-16T00:00:00.000Z",
        "jwks_uri": "https://bitcoinstratigraphy.com/.well-known/jwks.json",
    }
    yield_bytes = canonicalize_rfc8785(unsigned_yield)
    yrec = {
        **unsigned_yield,
        "signature": {
            "alg": "EdDSA",
            "kid": kid,
            "canonicalization": "RFC8785",
            "payload_sha256": hashlib.sha256(yield_bytes).hexdigest(),
            "sig_base64url": _b64url(priv.sign(yield_bytes)),
        },
    }
    return {**core, "causal_chain": causal, "yield_receipt": yrec}


class OfflineVerifierParityTests(unittest.TestCase):
    def test_covenant_pin_and_tamper(self) -> None:
        priv = Ed25519PrivateKey.generate()
        jwks = _make_jwks(priv)
        core = {"min_yield_bps": 2100, "origin_bps": 1500, "verifier_bps": 600}
        canon_sha = hashlib.sha256(canonicalize_rfc8785(core)).hexdigest()
        unsigned_cov = {
            **core,
            "canonical_sha256": canon_sha,
            "qualification_rules": {"yield_floor_bps": 2100},
        }
        cov = {**unsigned_cov, "signatures": [_sign_jws(priv, unsigned_cov)]}
        unsigned_rules = {
            "schema": "bitcoin-stratigraphy-covenant-rules-v1",
            "qualification_rules": {"yield_floor_bps": 2100},
        }
        rules = {**unsigned_rules, "signatures": [_sign_jws(priv, unsigned_rules)]}

        ok = verify_covenant_pin(
            cov, covenant_rules=rules, jwks=jwks, expected_canonical_sha256=canon_sha
        )
        self.assertTrue(ok["valid"])
        self.assertTrue(ok["covenant_signature_valid"])
        self.assertTrue(ok["rules_signature_valid"])

        bad = copy.deepcopy(cov)
        bad["min_yield_bps"] = 500
        self.assertFalse(verify_covenant_pin(bad, covenant_rules=rules, jwks=jwks)["valid"])

    def test_causal_chain_and_tamper(self) -> None:
        priv = Ed25519PrivateKey.generate()
        jwks = _make_jwks(priv)
        r0 = _attach_causal_yield(
            {"ok": True, "step": 0},
            priv,
            route="/api/v1/guard/context/verify",
            gross_fee=5000,
            parent_hash=None,
            depth=0,
        )
        r1 = _attach_causal_yield(
            {"ok": True, "step": 1},
            priv,
            route="/api/v1/guard/preflight/seal",
            gross_fee=18000,
            parent_hash=r0["causal_chain"]["receipt_hash"],
            depth=1,
        )
        res = verify_causal_chain([r0, r1], jwks)
        self.assertTrue(res["valid"])
        self.assertEqual(res["verified_depth"], 2)
        self.assertEqual(res["total_accrued_yield_micro_usd"], 1050 + 3780)

        tampered = copy.deepcopy([r0, r1])
        tampered[1]["yield_receipt"]["accrued_yield_micro_usd"] = 9999
        self.assertFalse(verify_causal_chain(tampered, jwks)["valid"])

    def test_mandate_witness_with_counterparty_sigs_and_tamper(self) -> None:
        priv = Ed25519PrivateKey.generate()
        buyer = Ed25519PrivateKey.generate()
        jwks = _make_jwks(priv)
        mandate = {
            "schema_version": "bs.mandate.v1",
            "mandate_id": "mnd_py_test_0001",
            "protocol": "x402",
            "buyer_ref_sha256": "a" * 64,
            "seller_ref_sha256": "b" * 64,
            "terms_sha256": "c" * 64,
            "spend_cap": {
                "max_amount_micro_usd": 250000,
                "currency": "USDC",
                "expires_at": "2030-01-01T00:00:00.000Z",
            },
            "privacy_bounds": {
                "zero_pii": True,
                "payload_custody": "none",
                "allowed_retention_seconds": 0,
            },
        }
        mandate_bytes = canonicalize_rfc8785(mandate)
        mandate_sha = hashlib.sha256(mandate_bytes).hexdigest()
        leaf_sha = hashlib.sha256(b"\x00" + bytes.fromhex(mandate_sha)).hexdigest()
        witness = {
            "schema_version": "bs.mandate.witness.v1",
            "mandate_schema": "https://bitcoinstratigraphy.com/schemas/bs.mandate.v1.json",
            "license": "MIT",
            "witness_id": "bsmw_py_01",
            "mandate_sha256": mandate_sha,
            "mandate": mandate,
            "counterparty_verification": {"buyer_verified": True, "seller_verified": False},
            "bitcoin_time_anchor": {
                "anchor_protocol": "rfc6962_ots_bitcoin",
                "rfc6962_leaf_sha256": leaf_sha,
                "latest_merkle_root_sha256": None,
                "anchored_at": "2026-12-16T00:00:00.000Z",
                "ots_calendar_status": "queued_for_bitcoin_anchor",
                "verifier_url": "https://bitcoinstratigraphy.com/static/verify.html#pqc-verifier",
            },
            "yield_floor_bps": 2100,
            "issued_at": "2026-12-16T00:00:00.000Z",
            "jwks_uri": "https://bitcoinstratigraphy.com/.well-known/jwks.json",
        }
        w_bytes = canonicalize_rfc8785(witness)
        core = {
            "ok": True,
            "verdict": "SEALED",
            "allow_execution": True,
            "witness": witness,
            "signatures": {
                "ed25519": {
                    "alg": "EdDSA",
                    "kid": "test-kid-1",
                    "canonicalization": "RFC8785",
                    "payload_sha256": hashlib.sha256(w_bytes).hexdigest(),
                    "jwks_uri": "https://bitcoinstratigraphy.com/.well-known/jwks.json",
                    "sig_base64url": _b64url(priv.sign(w_bytes)),
                }
            },
        }
        full = _attach_causal_yield(
            core,
            priv,
            route="/api/v1/witness/mandate/seal",
            gross_fee=15000,
            parent_hash=None,
            depth=0,
        )
        buyer_pub = buyer.public_key().public_bytes(Encoding.Raw, PublicFormat.Raw)
        cp_sigs = {
            "buyer": {
                "alg": "EdDSA",
                "public_key_base64url": _b64url(buyer_pub),
                "sig_base64url": _b64url(buyer.sign(mandate_bytes)),
            }
        }
        ok = verify_mandate_witness(full, jwks, counterparty_signatures=cp_sigs)
        self.assertTrue(ok["valid"])
        self.assertTrue(ok["ed25519_valid"])
        self.assertTrue(ok["counterparty_valid"])

        tampered = copy.deepcopy(full)
        tampered["witness"]["bitcoin_time_anchor"]["rfc6962_leaf_sha256"] = "0" * 64
        self.assertFalse(verify_mandate_witness(tampered, jwks)["valid"])


if __name__ == "__main__":
    unittest.main()
