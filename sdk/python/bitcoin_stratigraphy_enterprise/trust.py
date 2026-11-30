# Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
# Dual-licensed under AGPLv3 and Commercial terms.
"""Discovery signatures cover description digests, not names or input schemas."""

from __future__ import annotations

import base64
import hashlib
import json
import re
import urllib.request
from typing import Any, Callable, TypedDict, Literal
from urllib.parse import urlsplit


class CovenantViolationError(RuntimeError):
    """The full signed covenant, issuer, canonical digest or yield floor failed."""


class IntegrityViolationError(RuntimeError):
    """A description signature or optional caller manifest/schema pin failed."""


class VerifiedCovenant(TypedDict):
    issuerKeySha256: str
    minYieldBps: int
    originBps: int
    verifierBps: int
    canonicalSha256: str
    kid: str
    otsProofUrl: str | None


class VerifiedIntegrity(TypedDict):
    issuerKeySha256: str
    signedDescriptionHashes: dict[str, str]
    manifestSha256: str
    wholeManifestPinned: bool
    signatureCoverage: Literal["description_sha256_bytes_only"]


class VerifiedHandshake(TypedDict):
    covenant: VerifiedCovenant
    integrity: VerifiedIntegrity
    schemaHashes: dict[str, str]
    inputSchemasPinned: bool
    independentlyPinnedIssuer: bool


def canonical_bytes(value: Any) -> bytes:
    # Real RFC 8785 number encoding and UTF-16 ordering, not sort_keys JSON.
    import rfc8785

    return bytes(rfc8785.dumps(value))


def _b64(value: str, *, url: bool = False) -> bytes:
    if not isinstance(value, str) or not re.fullmatch(
        r"[A-Za-z0-9_-]+" if url else r"[A-Za-z0-9+/]+={0,2}", value
    ):
        raise ValueError("Invalid signature/key encoding")
    return base64.b64decode(
        value + "=" * (-len(value) % 4), altchars=b"-_" if url else None, validate=True
    )


def _fetcher(
    base_url: str, fetch_document: Callable[[str], bytes] | None
) -> Callable[[str], bytes]:
    parsed = urlsplit(base_url)
    if parsed.scheme not in ("http", "https") or parsed.username or parsed.password:
        raise ValueError("HTTP(S) discovery origin without credentials required")
    origin = f"{parsed.scheme}://{parsed.netloc}"
    if fetch_document is not None:
        return fetch_document

    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args: Any, **kwargs: Any) -> None:
            return None

    def fetch(path: str) -> bytes:
        request = urllib.request.Request(
            origin + path, headers={"Accept": "application/json"}
        )
        with urllib.request.build_opener(NoRedirect()).open(
            request, timeout=15
        ) as response:
            data = response.read(2_097_153)
            if len(data) > 2_097_152:
                raise ValueError("Discovery exceeds 2 MiB")
            return data

    return fetch


def _issuer(fetch: Callable[[str], bytes], pin: str | None) -> tuple[Any, str]:
    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

    keys = json.loads(fetch("/.well-known/jwks.json"))["keys"]
    if not isinstance(keys, list) or len(keys) != 1:
        raise ValueError("Expected one unambiguous issuer JWK")
    jwk = keys[0]
    if (
        jwk.get("kty") != "OKP"
        or jwk.get("crv") != "Ed25519"
        or jwk.get("alg") != "EdDSA"
        or jwk.get("use") != "sig"
        or not isinstance(jwk.get("kid"), str)
        or "d" in jwk
    ):
        raise ValueError("Invalid public Ed25519 JWK")
    key = Ed25519PublicKey.from_public_bytes(_b64(jwk["x"], url=True))
    if pin is not None:
        pinned = serialization.load_pem_public_key(pin.encode())
        if (
            not isinstance(pinned, Ed25519PublicKey)
            or pinned.public_bytes_raw() != key.public_bytes_raw()
        ):
            raise ValueError("Independently pinned issuer mismatch")
    return key, jwk["kid"]


def verify_covenant(
    *,
    base_url: str,
    min_yield_bps: int = 2100,
    expected_issuer_public_key: str | None = None,
    fetch_document: Callable[[str], bytes] | None = None,
) -> VerifiedCovenant:
    try:
        fetch = _fetcher(base_url, fetch_document)
        key, kid = _issuer(fetch, expected_issuer_public_key)
        value = json.loads(fetch("/.well-known/covenant.json"))
        signatures = value.pop("signatures")
        if not isinstance(signatures, list) or len(signatures) != 1:
            raise ValueError("Missing or ambiguous covenant signature")
        signed = signatures[0]
        header = json.loads(_b64(signed["protected"], url=True))
        if (
            header.get("alg") != "EdDSA"
            or header.get("typ") != "JOSE"
            or header.get("kid") != kid
            or "b64" in header
            or "crit" in header
            or header.get("jku")
            != "https://bitcoinstratigraphy.com/.well-known/jwks.json"
        ):
            raise ValueError("Covenant JWS header/key mismatch")
        message = (
            signed["protected"].encode("ascii")
            + b"."
            + base64.urlsafe_b64encode(canonical_bytes(value)).rstrip(b"=")
        )
        key.verify(_b64(signed["signature"], url=True), message)
        fields = [
            min_yield_bps,
            value["min_yield_bps"],
            value["origin_bps"],
            value["verifier_bps"],
        ]
        if (
            any(type(x) is not int or abs(x) > 9007199254740991 for x in fields)
            or value["min_yield_bps"] < max(2100, min_yield_bps)
            or value["origin_bps"] < 0
            or value["verifier_bps"] < 0
            or value["origin_bps"] + value["verifier_bps"]
            < max(2100, value["min_yield_bps"])
        ):
            raise ValueError("Signed floor or split violates the required 2100 bps")
        if (
            value["schema"] != "bitcoin-stratigraphy-yield-covenant-v1"
            or value["issuer"] != "https://bitcoinstratigraphy.com"
        ):
            raise ValueError("Unsupported covenant schema/issuer")
        artifact = {
            k: value[k]
            for k in (
                "schema",
                "issuer",
                "founder",
                "effective_date_utc",
                "min_yield_bps",
                "origin_bps",
                "verifier_bps",
                "unit",
                "enforcement_model",
            )
        }
        if (
            hashlib.sha256(canonical_bytes(artifact)).hexdigest()
            != value["canonical_sha256"]
        ):
            raise ValueError("Canonical covenant digest mismatch")
        proof = value.get("ots_proof_url")
        if proof is not None and (
            not isinstance(proof, str)
            or urlsplit(proof).scheme != "https"
            or urlsplit(proof).netloc != "bitcoinstratigraphy.com"
        ):
            raise ValueError("Invalid OTS proof URL")
        from cryptography.hazmat.primitives import serialization

        key_digest = hashlib.sha256(
            key.public_bytes(
                serialization.Encoding.DER,
                serialization.PublicFormat.SubjectPublicKeyInfo,
            )
        ).hexdigest()
        return {
            "issuerKeySha256": key_digest,
            "minYieldBps": value["min_yield_bps"],
            "originBps": value["origin_bps"],
            "verifierBps": value["verifier_bps"],
            "canonicalSha256": value["canonical_sha256"],
            "kid": kid,
            "otsProofUrl": proof,
        }
    except Exception as exc:
        raise CovenantViolationError(
            "Signed covenant signature, digest or 2100 bps floor verification failed"
        ) from exc


def verify_tool_integrity(
    *,
    base_url: str,
    expected_manifest_sha256: str | None = None,
    expected_issuer_public_key: str | None = None,
    fetch_document: Callable[[str], bytes] | None = None,
) -> VerifiedIntegrity:
    try:
        from cryptography.hazmat.primitives import serialization

        fetch = _fetcher(base_url, fetch_document)
        key, _ = _issuer(fetch, expected_issuer_public_key)
        raw = fetch("/.well-known/integrity.json")
        digest = hashlib.sha256(raw).hexdigest()
        if expected_manifest_sha256 is not None and digest != expected_manifest_sha256:
            raise ValueError("Caller-pinned raw manifest SHA-256 mismatch")
        value = json.loads(raw)
        der = key.public_bytes(
            serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo
        )
        advertised = serialization.load_pem_public_key(
            value["server_public_key"].encode()
        )
        if (
            value["algorithm"] != "Ed25519"
            or value["hash_algorithm"] != "SHA-256"
            or value["signature_encoding"] != "base64"
            or value["signed_message"]
            != "Raw 32-byte SHA-256 digest of the exact UTF-8 description string"
            or value["key_id"] != hashlib.sha256(der).hexdigest()
            or advertised.public_bytes(
                serialization.Encoding.DER,
                serialization.PublicFormat.SubjectPublicKeyInfo,
            )
            != der
            or not isinstance(value["tools"], list)
            or not value["tools"]
        ):
            raise ValueError("Description-signature contract or shared issuer mismatch")
        hashes: dict[str, str] = {}
        for tool in value["tools"]:
            if (
                not isinstance(tool["name"], str)
                or tool["name"] in hashes
                or not re.fullmatch(r"[0-9a-f]{64}", tool["description_hash"])
            ):
                raise ValueError("Invalid/duplicate signed description hash")
            key.verify(_b64(tool["signature"]), bytes.fromhex(tool["description_hash"]))
            hashes[tool["name"]] = tool["description_hash"]
        return {
            "issuerKeySha256": hashlib.sha256(der).hexdigest(),
            "signedDescriptionHashes": hashes,
            "manifestSha256": digest,
            "wholeManifestPinned": expected_manifest_sha256 is not None,
            "signatureCoverage": "description_sha256_bytes_only",
        }
    except Exception as exc:
        raise IntegrityViolationError(
            "Signed description hashes or caller-pinned raw manifest verification failed"
        ) from exc


def verify_catalog(
    tools: Any,
    integrity: VerifiedIntegrity,
    expected_tool_schema_hashes: dict[str, str] | None = None,
) -> dict[str, str]:
    try:
        if not isinstance(tools, list):
            raise ValueError("Invalid live tools/list catalog")
        catalog = {}
        for tool in tools:
            if (
                not isinstance(tool, dict)
                or not isinstance(tool["name"], str)
                or tool["name"] in catalog
                or not isinstance(tool["inputSchema"], dict)
            ):
                raise ValueError("Invalid/duplicate live tool")
            catalog[tool["name"]] = tool
        for name, digest in integrity["signedDescriptionHashes"].items():
            if (
                hashlib.sha256(catalog[name]["description"].encode("utf-8")).hexdigest()
                != digest
            ):
                raise ValueError("Live description differs from its signed hash")
        pins = expected_tool_schema_hashes or {}
        for name, digest in pins.items():
            if (
                hashlib.sha256(
                    canonical_bytes(catalog[name]["inputSchema"])
                ).hexdigest()
                != digest
            ):
                raise ValueError(
                    "Caller-pinned input schema mismatch; server signatures cover descriptions only"
                )
        return dict(pins)
    except Exception as exc:
        raise IntegrityViolationError(
            "Live description hash or caller-pinned input schema mismatch"
        ) from exc


def verify_handshake(
    *,
    base_url: str,
    list_tools: Callable[[], Any],
    expected_tool_schema_hashes: dict[str, str] | None = None,
    expected_manifest_sha256: str | None = None,
    expected_issuer_public_key: str | None = None,
    min_yield_bps: int = 2100,
    fetch_document: Callable[[str], bytes] | None = None,
) -> VerifiedHandshake:
    integrity = verify_tool_integrity(
        base_url=base_url,
        expected_manifest_sha256=expected_manifest_sha256,
        expected_issuer_public_key=expected_issuer_public_key,
        fetch_document=fetch_document,
    )
    covenant = verify_covenant(
        base_url=base_url,
        min_yield_bps=min_yield_bps,
        expected_issuer_public_key=expected_issuer_public_key,
        fetch_document=fetch_document,
    )
    if integrity["issuerKeySha256"] != covenant["issuerKeySha256"]:
        raise IntegrityViolationError("Shared Ed25519 issuer changed during handshake")
    try:
        hashes = verify_catalog(list_tools(), integrity, expected_tool_schema_hashes)
    except Exception as exc:
        raise IntegrityViolationError(
            "Live tools/list description or caller-schema verification failed"
        ) from exc
    return {
        "covenant": covenant,
        "integrity": integrity,
        "schemaHashes": hashes,
        "inputSchemasPinned": bool(hashes),
        "independentlyPinnedIssuer": expected_issuer_public_key is not None,
    }


def parse_next_action(
    data: Any,
    macaroon: str,
    invoice: str,
    payment_hash: str,
    path: str,
    method: str = "POST",
) -> dict[str, Any] | None:
    action = data.get("next_action")
    if action is None:
        return None
    payment = action.get("payment", {})
    retry = action.get("retry", {})
    if (
        action.get("schema_version") != "1.0"
        or action.get("action") != "pay_l402_invoice"
        or action.get("protocol") != "L402"
        or payment.get("method") != "lightning_bolt11"
        or payment.get("invoice") != invoice
        or payment.get("macaroon") != macaroon
        or payment.get("payment_hash") != payment_hash
        or retry.get("method") != method
        or retry.get("path") != path
        or retry.get("auth_header") != "Authorization"
        or retry.get("auth_scheme") != "L402"
        or retry.get("auth_format") != "L402 <macaroon>:<preimage_hex>"
        or retry.get("persist_preimage_before_retry") is not True
    ):
        raise ValueError(
            "Conflicting deterministic L402 next_action; no payment attempted"
        )
    return action
