# Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
# Dual-licensed under AGPLv3 and Commercial terms.
"""Zero-network offline verifier for Bitcoin Stratigraphy artifacts (PB-4).

Verifies:
- Covenant & covenant-rules.json 2100 bps floor pins & detached Ed25519 JWS
- PB-2 causal receipt chains (bs.causal.v1) & 2100 bps yield receipts (bs.yield.v1)
- PB-3 neutral commerce witnesses (bs.mandate.v1 / bs.mandate.witness.v1),
  including RFC 6962 Bitcoin leaf commitments & optional buyer/seller Ed25519 sigs.

Performs ZERO network calls and requires ZERO API keys.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import sys
from typing import Any

import rfc8785
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

YIELD_FLOOR_BPS = 2100


def canonicalize_rfc8785(value: Any) -> bytes:
    """Return canonical RFC 8785 (JCS) UTF-8 bytes."""
    return rfc8785.dumps(value)


def sha256_hex(data: bytes | str) -> str:
    raw = data.encode("utf-8") if isinstance(data, str) else data
    return hashlib.sha256(raw).hexdigest()


def _b64url_decode(value: str) -> bytes:
    if not isinstance(value, str) or not value:
        raise ValueError("invalid_base64url")
    pad = "=" * ((4 - len(value) % 4) % 4)
    return base64.urlsafe_b64decode(value + pad)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def select_jwk_by_kid(jwks: dict[str, Any], kid: str | None = None) -> dict[str, Any]:
    """Resolve an Ed25519 OKP JWK from an RFC 9964 JWKS or single JWK dict."""
    if not isinstance(jwks, dict):
        raise ValueError("jwks_invalid")
    if isinstance(jwks.get("keys"), list):
        keys = jwks["keys"]
    elif jwks.get("kty") in ("OKP", "AKP"):
        keys = [jwks]
    else:
        raise ValueError("jwks_empty_or_invalid")
    if not keys:
        raise ValueError("jwks_empty_or_invalid")
    if kid:
        for entry in keys:
            if isinstance(entry, dict) and entry.get("kid") == kid:
                return entry
        raise ValueError(f"jwks_kid_not_found:{kid}")
    if len(keys) == 1:
        return keys[0]
    raise ValueError("jwks_kid_required_for_multi_key_set")


def verify_ed25519_raw(pub_32: bytes, message: bytes, sig_64: bytes) -> bool:
    if len(pub_32) != 32 or len(sig_64) != 64:
        return False
    try:
        key = Ed25519PublicKey.from_public_bytes(pub_32)
        key.verify(sig_64, message)
        return True
    except (ValueError, InvalidSignature):
        return False


def verify_ed25519_jwk(jwk: dict[str, Any], message: bytes, sig_b64url: str) -> bool:
    if (
        not isinstance(jwk, dict)
        or jwk.get("kty") != "OKP"
        or jwk.get("crv") != "Ed25519"
        or not isinstance(jwk.get("x"), str)
    ):
        return False
    try:
        pub_raw = _b64url_decode(jwk["x"])
        sig_raw = _b64url_decode(sig_b64url)
    except Exception:
        return False
    return verify_ed25519_raw(pub_raw, message, sig_raw)


def _verify_detached_jws(
    unsigned_payload: dict[str, Any],
    sig_entry: Any,
    jwks: dict[str, Any],
) -> bool:
    if not isinstance(sig_entry, dict):
        return False
    prot = sig_entry.get("protected")
    sig = sig_entry.get("signature")
    if not isinstance(prot, str) or not isinstance(sig, str):
        return False
    try:
        header = json.loads(_b64url_decode(prot).decode("utf-8"))
        if header.get("alg") != "EdDSA":
            return False
        jwk = select_jwk_by_kid(jwks, header.get("kid"))
        payload_b64 = _b64url_encode(canonicalize_rfc8785(unsigned_payload))
        signing_input = f"{prot}.{payload_b64}".encode("ascii")
        return verify_ed25519_jwk(jwk, signing_input, sig)
    except Exception:
        return False


def _verify_embedded_causal_and_yield(
    entry: dict[str, Any],
    jwks: dict[str, Any],
    expected_route: str | None = None,
) -> tuple[list[str], int]:
    errors: list[str] = []
    accrued = 0
    causal = entry.get("causal_chain")
    yrec = entry.get("yield_receipt")

    core = {k: v for k, v in entry.items() if k not in ("causal_chain", "yield_receipt")}
    expected_receipt_hash = sha256_hex(canonicalize_rfc8785(core))

    if not isinstance(causal, dict):
        errors.append("missing_causal_chain")
    else:
        if causal.get("schema_version") != "bs.causal.v1":
            errors.append("invalid_causal_schema_version")
        if causal.get("receipt_hash") != expected_receipt_hash:
            errors.append("causal_receipt_hash_mismatch")
        if expected_route and causal.get("route") != expected_route:
            errors.append("causal_route_mismatch")
        expected_link = sha256_hex(
            canonicalize_rfc8785(
                {
                    "chain_depth": causal.get("chain_depth"),
                    "parent_receipt_hash": causal.get("parent_receipt_hash"),
                    "receipt_hash": causal.get("receipt_hash"),
                    "route": causal.get("route"),
                }
            )
        )
        if causal.get("chain_link_sha256") != expected_link:
            errors.append("causal_chain_link_sha256_mismatch")
        sig = causal.get("signature")
        unsigned_causal = {k: v for k, v in causal.items() if k != "signature"}
        if not isinstance(sig, dict) or not isinstance(sig.get("sig_base64url"), str):
            errors.append("missing_causal_signature")
        else:
            try:
                jwk = select_jwk_by_kid(jwks, sig.get("kid"))
                if not verify_ed25519_jwk(
                    jwk, canonicalize_rfc8785(unsigned_causal), sig["sig_base64url"]
                ):
                    errors.append("invalid_causal_signature")
            except Exception:
                errors.append("invalid_causal_signature")

    if not isinstance(yrec, dict):
        errors.append("missing_yield_receipt")
    else:
        if yrec.get("schema_version") != "bs.yield.v1":
            errors.append("invalid_yield_schema_version")
        if isinstance(causal, dict) and yrec.get("receipt_hash") != causal.get("receipt_hash"):
            errors.append("yield_receipt_hash_mismatch")
        if yrec.get("yield_floor_bps") != YIELD_FLOOR_BPS:
            errors.append("invalid_yield_floor_bps")
        if expected_route and yrec.get("route") != expected_route:
            errors.append("yield_route_mismatch")
        gross = yrec.get("gross_fee_micro_usd")
        yield_val = yrec.get("accrued_yield_micro_usd")
        if not isinstance(gross, int) or isinstance(gross, bool) or gross < 0:
            errors.append("invalid_gross_fee_micro_usd")
        elif yrec.get("eligible") is True:
            expected_yield = (gross * YIELD_FLOOR_BPS) // 10000
            if yield_val != expected_yield:
                errors.append("yield_micro_usd_math_mismatch")
            else:
                accrued = yield_val
        elif yrec.get("eligible") is False:
            if yield_val != 0:
                errors.append("ineligible_yield_must_be_zero")
            if not isinstance(yrec.get("ineligible_reason"), str) or not yrec.get(
                "ineligible_reason"
            ):
                errors.append("ineligible_yield_missing_reason")
        else:
            errors.append("invalid_yield_eligible_flag")
        sig = yrec.get("signature")
        unsigned_yield = {k: v for k, v in yrec.items() if k != "signature"}
        if not isinstance(sig, dict) or not isinstance(sig.get("sig_base64url"), str):
            errors.append("missing_yield_signature")
        else:
            try:
                jwk = select_jwk_by_kid(jwks, sig.get("kid"))
                if not verify_ed25519_jwk(
                    jwk, canonicalize_rfc8785(unsigned_yield), sig["sig_base64url"]
                ):
                    errors.append("invalid_yield_signature")
            except Exception:
                errors.append("invalid_yield_signature")

    return errors, accrued


def verify_causal_chain(
    chain_entries: list[dict[str, Any]],
    jwks: dict[str, Any],
) -> dict[str, Any]:
    """Verify a PB-2 causal receipt chain and exact 2100 bps integer micro-USD yield."""
    errors: list[str] = []
    if not isinstance(chain_entries, list) or not chain_entries:
        return {
            "valid": False,
            "verified_depth": 0,
            "total_accrued_yield_micro_usd": 0,
            "errors": ["chain_empty"],
        }

    verified_depth = 0
    total_yield = 0
    prev_hash: str | None = None

    for idx, entry in enumerate(chain_entries):
        if not isinstance(entry, dict):
            errors.append(f"entry_{idx}_not_object")
            continue
        sub_errors, accrued = _verify_embedded_causal_and_yield(entry, jwks)
        for err in sub_errors:
            errors.append(f"entry_{idx}_{err}")
        cc = entry.get("causal_chain")
        if not isinstance(cc, dict):
            continue
        if cc.get("chain_depth") != idx:
            errors.append(f"entry_{idx}_chain_depth_mismatch")
        if idx == 0:
            if cc.get("parent_receipt_hash") is not None:
                errors.append("entry_0_genesis_parent_must_be_null")
        elif cc.get("parent_receipt_hash") != prev_hash:
            errors.append(f"entry_{idx}_parent_receipt_hash_mismatch")
        prev_hash = cc.get("receipt_hash") if isinstance(cc.get("receipt_hash"), str) else None
        if not sub_errors:
            verified_depth += 1
            total_yield += accrued

    return {
        "valid": len(errors) == 0 and verified_depth == len(chain_entries),
        "verified_depth": verified_depth,
        "total_accrued_yield_micro_usd": total_yield,
        "errors": errors,
    }


def verify_mandate_witness(
    witness_response: dict[str, Any],
    jwks: dict[str, Any],
    counterparty_signatures: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Verify a PB-3 bs.mandate.witness.v1 response offline."""
    errors: list[str] = []
    mandate_sha256 = ""
    rfc6962_leaf = ""
    ed25519_valid = False
    counterparty_valid = True

    if not isinstance(witness_response, dict):
        return {
            "valid": False,
            "mandate_sha256": "",
            "rfc6962_leaf_sha256": "",
            "ed25519_valid": False,
            "counterparty_valid": False,
            "errors": ["response_not_object"],
        }

    witness = witness_response.get("witness")
    signatures = witness_response.get("signatures")
    if not isinstance(witness, dict) or not isinstance(signatures, dict):
        return {
            "valid": False,
            "mandate_sha256": "",
            "rfc6962_leaf_sha256": "",
            "ed25519_valid": False,
            "counterparty_valid": False,
            "errors": ["missing_witness_or_signatures"],
        }

    if witness.get("schema_version") != "bs.mandate.witness.v1":
        errors.append("invalid_witness_schema_version")
    if witness.get("yield_floor_bps") != YIELD_FLOOR_BPS:
        errors.append("invalid_witness_yield_floor_bps")

    mandate = witness.get("mandate")
    if not isinstance(mandate, dict):
        errors.append("missing_mandate")
    else:
        mandate_bytes = canonicalize_rfc8785(mandate)
        mandate_sha256 = sha256_hex(mandate_bytes)
        if mandate_sha256 != witness.get("mandate_sha256"):
            errors.append("mandate_sha256_mismatch")

        pb = mandate.get("privacy_bounds")
        if not isinstance(pb, dict) or pb.get("zero_pii") is not True:
            errors.append("privacy_bounds_zero_pii_failed")
        if not isinstance(pb, dict) or pb.get("payload_custody") != "none":
            errors.append("privacy_bounds_payload_custody_failed")

        sc = mandate.get("spend_cap")
        max_micro = sc.get("max_amount_micro_usd") if isinstance(sc, dict) else None
        if not isinstance(max_micro, int) or isinstance(max_micro, bool) or max_micro < 1:
            errors.append("spend_cap_max_amount_invalid")

        rfc6962_leaf = sha256_hex(b"\x00" + bytes.fromhex(mandate_sha256))
        anchor = witness.get("bitcoin_time_anchor")
        if (
            not isinstance(anchor, dict)
            or anchor.get("anchor_protocol") != "rfc6962_ots_bitcoin"
            or anchor.get("rfc6962_leaf_sha256") != rfc6962_leaf
        ):
            errors.append("rfc6962_leaf_sha256_mismatch")

        if isinstance(counterparty_signatures, dict):
            for role in ("buyer", "seller"):
                entry = counterparty_signatures.get(role)
                if not entry:
                    continue
                try:
                    if not isinstance(entry, dict) or entry.get("alg") != "EdDSA":
                        raise ValueError("bad_alg")
                    pub_raw = _b64url_decode(entry["public_key_base64url"])
                    sig_raw = _b64url_decode(entry["sig_base64url"])
                    if not verify_ed25519_raw(pub_raw, mandate_bytes, sig_raw):
                        counterparty_valid = False
                        errors.append(f"invalid_counterparty_{role}_signature")
                except Exception:
                    counterparty_valid = False
                    errors.append(f"invalid_counterparty_{role}_signature")

    witness_bytes = canonicalize_rfc8785(witness)
    expected_payload_sha = sha256_hex(witness_bytes)

    ed_sig = signatures.get("ed25519")
    if not isinstance(ed_sig, dict) or not isinstance(ed_sig.get("sig_base64url"), str):
        errors.append("missing_ed25519_signature")
    else:
        if ed_sig.get("payload_sha256") != expected_payload_sha:
            errors.append("ed25519_payload_sha256_mismatch")
        try:
            jwk = select_jwk_by_kid(jwks, ed_sig.get("kid"))
            ed25519_valid = verify_ed25519_jwk(jwk, witness_bytes, ed_sig["sig_base64url"])
        except Exception:
            ed25519_valid = False
        if not ed25519_valid:
            errors.append("invalid_ed25519_signature")

    sub_errors, _ = _verify_embedded_causal_and_yield(
        witness_response, jwks, expected_route="/api/v1/witness/mandate/seal"
    )
    errors.extend(sub_errors)

    return {
        "valid": len(errors) == 0 and ed25519_valid and counterparty_valid,
        "mandate_sha256": mandate_sha256,
        "rfc6962_leaf_sha256": rfc6962_leaf,
        "ed25519_valid": ed25519_valid,
        "counterparty_valid": counterparty_valid,
        "errors": errors,
    }


def verify_covenant_pin(
    covenant: dict[str, Any],
    covenant_rules: dict[str, Any] | None = None,
    jwks: dict[str, Any] | None = None,
    expected_canonical_sha256: str | None = None,
) -> dict[str, Any]:
    """Verify immutable 2100 bps covenant & covenant-rules.json signatures offline."""
    errors: list[str] = []
    if not isinstance(covenant, dict):
        return {
            "valid": False,
            "canonical_sha256": "",
            "yield_floor_bps": 0,
            "covenant_signature_valid": None,
            "rules_signature_valid": None,
            "errors": ["covenant_not_object"],
        }

    min_bps = covenant.get("min_yield_bps", 0)
    origin_bps = covenant.get("origin_bps", 0)
    verifier_bps = covenant.get("verifier_bps", 0)
    if min_bps != YIELD_FLOOR_BPS:
        errors.append("invalid_min_yield_bps")
    if origin_bps + verifier_bps != min_bps:
        errors.append("invalid_yield_split_sum")

    envelope_keys = {
        "canonical_sha256",
        "jwks_url",
        "ots_proof_url",
        "ots_status",
        "qualification_rules",
        "compliance",
        "trust_boundary",
        "signatures",
    }
    static_core = {k: v for k, v in covenant.items() if k not in envelope_keys}
    computed_sha = sha256_hex(canonicalize_rfc8785(static_core))
    if isinstance(covenant.get("canonical_sha256"), str) and (
        covenant["canonical_sha256"] != computed_sha
    ):
        errors.append("canonical_sha256_mismatch")
    if expected_canonical_sha256 and computed_sha != expected_canonical_sha256.lower():
        errors.append("pinned_canonical_sha256_mismatch")

    qr = covenant.get("qualification_rules")
    if isinstance(qr, dict) and qr.get("yield_floor_bps") != YIELD_FLOOR_BPS:
        errors.append("qualification_rules_yield_floor_mismatch")

    cov_sig_valid: bool | None = None
    if jwks is not None and isinstance(covenant.get("signatures"), list):
        unsigned = {k: v for k, v in covenant.items() if k != "signatures"}
        sigs = covenant["signatures"]
        cov_sig_valid = bool(sigs) and _verify_detached_jws(unsigned, sigs[0], jwks)
        if not cov_sig_valid:
            errors.append("invalid_covenant_signature")

    rules_sig_valid: bool | None = None
    if covenant_rules is not None:
        if not isinstance(covenant_rules, dict):
            errors.append("covenant_rules_not_object")
        else:
            rqr = covenant_rules.get("qualification_rules")
            if not isinstance(rqr, dict) or rqr.get("yield_floor_bps") != YIELD_FLOOR_BPS:
                errors.append("covenant_rules_yield_floor_mismatch")
            if jwks is not None:
                unsigned_r = {k: v for k, v in covenant_rules.items() if k != "signatures"}
                sigs = covenant_rules.get("signatures")
                rules_sig_valid = (
                    isinstance(sigs, list)
                    and bool(sigs)
                    and _verify_detached_jws(unsigned_r, sigs[0], jwks)
                )
                if not rules_sig_valid:
                    errors.append("invalid_covenant_rules_signature")

    return {
        "valid": len(errors) == 0,
        "canonical_sha256": computed_sha,
        "yield_floor_bps": min_bps,
        "covenant_signature_valid": cov_sig_valid,
        "rules_signature_valid": rules_sig_valid,
        "errors": errors,
    }


def verify_stratum_head(
    head: dict[str, Any],
    jwks: dict[str, Any],
) -> dict[str, Any]:
    """Verify a PB-6 bs.drift.stratum.head.v1 signed RFC 6962 Tree Head offline."""
    errors: list[str] = []
    if not isinstance(head, dict):
        return {"valid": False, "ed25519_valid": False, "errors": ["stratum_head_not_object"]}
    if head.get("schema_version") != "bs.drift.stratum.head.v1":
        errors.append("invalid_stratum_head_schema_version")
    if head.get("pii_collected") is not False:
        errors.append("pii_collected_must_be_false")
    if head.get("payload_custody") is not False:
        errors.append("payload_custody_must_be_false")
    if head.get("private_urls_stored") is not False:
        errors.append("private_urls_stored_must_be_false")

    root_hex = head.get("stratum_merkle_root_sha256", "")
    if not isinstance(root_hex, str) or len(root_hex) != 64:
        errors.append("invalid_stratum_merkle_root_sha256")
    log_len = head.get("stratum_log_length")
    if not isinstance(log_len, int) or isinstance(log_len, bool) or log_len < 1:
        errors.append("invalid_stratum_log_length")

    sig_obj = head.get("signature")
    ed25519_valid = False
    if not isinstance(sig_obj, dict) or not isinstance(sig_obj.get("sig_base64url"), str):
        errors.append("missing_signature")
    else:
        unsigned = {k: v for k, v in head.items() if k != "signature"}
        canonical = canonicalize_rfc8785(unsigned)
        digest = sha256_hex(canonical)
        if sig_obj.get("payload_sha256") != digest:
            errors.append("payload_sha256_mismatch")
        try:
            jwk = select_jwk_by_kid(jwks, sig_obj.get("kid"))
            ed25519_valid = verify_ed25519_jwk(jwk, canonical, sig_obj["sig_base64url"])
        except ValueError as exc:
            errors.append(str(exc))
            ed25519_valid = False
        if not ed25519_valid:
            errors.append("invalid_ed25519_signature")

    return {
        "valid": len(errors) == 0 and ed25519_valid,
        "stratum_merkle_root_sha256": root_hex if isinstance(root_hex, str) else "",
        "stratum_log_length": log_len if isinstance(log_len, int) else 0,
        "ed25519_valid": ed25519_valid,
        "errors": errors,
    }


def verify_stratum_report(
    report_response: dict[str, Any],
    jwks: dict[str, Any],
) -> dict[str, Any]:
    """Verify a PB-6 bs.drift.stratum.v1 Call-0 drift report's Ed25519 signature offline."""
    errors: list[str] = []
    if not isinstance(report_response, dict):
        return {"valid": False, "ed25519_valid": False, "errors": ["stratum_response_not_object"]}
    report = report_response.get("stratum_report")
    signatures = report_response.get("signatures")
    if not isinstance(report, dict) or not isinstance(signatures, dict):
        return {
            "valid": False,
            "ed25519_valid": False,
            "errors": ["missing_stratum_report_or_signatures"],
        }
    if report.get("schema_version") != "bs.drift.stratum.v1":
        errors.append("invalid_stratum_report_schema_version")
    pg = report.get("privacy_guarantee")
    if (
        not isinstance(pg, dict)
        or pg.get("zero_pii") is not True
        or pg.get("payload_custody") != "none"
        or pg.get("private_urls_stored") is not False
    ):
        errors.append("invalid_privacy_guarantee")

    ed_sig = signatures.get("ed25519")
    ed25519_valid = False
    if not isinstance(ed_sig, dict) or not isinstance(ed_sig.get("sig_base64url"), str):
        errors.append("missing_ed25519_signature")
    else:
        canonical = canonicalize_rfc8785(report)
        digest = sha256_hex(canonical)
        if ed_sig.get("payload_sha256") != digest:
            errors.append("payload_sha256_mismatch")
        try:
            jwk = select_jwk_by_kid(jwks, ed_sig.get("kid"))
            ed25519_valid = verify_ed25519_jwk(jwk, canonical, ed_sig["sig_base64url"])
        except ValueError as exc:
            errors.append(str(exc))
            ed25519_valid = False
        if not ed25519_valid:
            errors.append("invalid_ed25519_signature")

    anchor = report.get("stratum_anchor") if isinstance(report.get("stratum_anchor"), dict) else {}
    return {
        "valid": len(errors) == 0 and ed25519_valid,
        "status": report.get("status", "UNKNOWN"),
        "stratum_merkle_root_sha256": anchor.get("stratum_merkle_root_sha256", ""),
        "ed25519_valid": ed25519_valid,
        "errors": errors,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="100% offline verifier for Bitcoin Stratigraphy artifacts (zero network calls)."
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_chain = sub.add_parser("chain")
    p_chain.add_argument("target")
    p_chain.add_argument("--jwks", required=True)

    p_mandate = sub.add_parser("mandate")
    p_mandate.add_argument("target")
    p_mandate.add_argument("--jwks", required=True)

    p_cov = sub.add_parser("covenant")
    p_cov.add_argument("target")
    p_cov.add_argument("--rules")
    p_cov.add_argument("--jwks")
    p_cov.add_argument("--pin")

    args = parser.parse_args(argv)
    with open(args.target, encoding="utf-8") as fh:
        artifact = json.load(fh)

    if args.command == "chain":
        with open(args.jwks, encoding="utf-8") as fh:
            jwks = json.load(fh)
        result = verify_causal_chain(artifact if isinstance(artifact, list) else [artifact], jwks)
    elif args.command == "mandate":
        with open(args.jwks, encoding="utf-8") as fh:
            jwks = json.load(fh)
        result = verify_mandate_witness(artifact, jwks)
    else:
        rules = None
        if args.rules:
            with open(args.rules, encoding="utf-8") as fh:
                rules = json.load(fh)
        jwks = None
        if args.jwks:
            with open(args.jwks, encoding="utf-8") as fh:
                jwks = json.load(fh)
        result = verify_covenant_pin(
            artifact,
            covenant_rules=rules,
            jwks=jwks,
            expected_canonical_sha256=args.pin,
        )

    print(json.dumps(result, indent=2))
    return 0 if result.get("valid") else 1


if __name__ == "__main__":
    sys.exit(main())
