# Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
# Dual-licensed under AGPLv3 and Commercial terms.
"""Opt-in session grounding. Importing this module never fetches or pays.

Transport is a synchronous callable(method, url, *, headers, body, timeout)
returning GroundingResponse. payment_signer(challenge, raw_header, response)
returns a PAYMENT-SIGNATURE string. It alone controls payment approval.
"""

from __future__ import annotations

import base64
import hashlib
import json
import re
import urllib.error
import urllib.request
from copy import deepcopy
from dataclasses import dataclass
from datetime import datetime
from typing import Any, Callable, Literal, Mapping, TypedDict
from urllib.parse import urlsplit

from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey

from .trust import canonical_bytes


class GroundingVerificationError(Exception):
    """Invalid crypto, receipt, byte binding, anchor, or grounding transport."""


class PaymentRequiredError(Exception):
    """Payment required; contains no unverified receipt."""

    def __init__(self, challenge: Any, raw_header: str | None, response: GroundingResponse):
        super().__init__("Guard payment required; no verified receipt was returned")
        self.challenge = challenge
        self.raw_header = raw_header
        self.response = response


class ManifestReceipt(TypedDict):
    receipt_type: Literal["mcp_manifest_pin_v1", "mcp_rug_pull_verification_v1"]
    verdict: Literal["PINNED", "VERIFIED", "RUG_PULL_DETECTED"]
    allow_execution: bool


class ContextReceipt(TypedDict):
    receipt_type: Literal["context_poisoning_guard_v1"]
    verdict: Literal["CLEAN", "POISONING_DETECTED"]
    allow_ingestion: bool


class VerifiedReceipt(dict[str, Any]):
    """Signed receipt fields; unsigned payment_response is an attribute, not a key."""

    payment_response: Any = None


@dataclass(frozen=True)
class GroundingResponse:
    status: int
    headers: Mapping[str, str]
    body: bytes


Transport = Callable[..., GroundingResponse]
PaymentSigner = Callable[[Any, str, GroundingResponse], str]
_DOMAINS = {
    "agent_daily_security_grounding_v1": "daily-security-grounding",
    "mcp_manifest_pin_v1": "mcp-manifest-guard",
    "mcp_rug_pull_verification_v1": "mcp-manifest-guard",
    "context_poisoning_guard_v1": "context-poisoning-guard",
    "agent_skills_discovery_v1": "agent-skills-manifest",
}
_BASE = "https://bitcoinstratigraphy.com"


def _require(value: Any, message: str) -> None:
    if not value:
        raise GroundingVerificationError(message)


def _hash(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def _canonical(value: Any) -> bytes:
    # Backend JSON numbers have ECMAScript binary64 semantics. json.loads can
    # instead produce arbitrary-size ints for valid wire numbers such as 1e20;
    # rfc8785 rejects those ints unless represented as floats.
    def numbers(item: Any) -> Any:
        if type(item) is int and abs(item) > 9007199254740991:
            return float(item)
        if isinstance(item, list):
            return [numbers(child) for child in item]
        if isinstance(item, dict):
            return {key: numbers(child) for key, child in item.items()}
        return item
    return canonical_bytes(numbers(value))


def _manifest_hash(tools: list[dict[str, Any]]) -> str:
    _require(isinstance(tools, list) and bool(tools), "Missing tool definitions")
    pairs = []
    for tool in tools:
        normalized = deepcopy(tool)
        for field in ("title", "description", "outputSchema", "annotations"):
            normalized.setdefault(field, None)
        pairs.append({"name": normalized["name"], "sha256": _hash(_canonical(normalized))})
    # JCS/backend tool ordering compares UTF-16 code units, not Python code points.
    pairs.sort(key=lambda item: item["name"].encode("utf-16-be"))
    return _hash(_canonical(pairs))


def _b64url(value: Any, length: int) -> bytes:
    _require(isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_-]+", value), "Invalid base64url")
    data = base64.b64decode(value + "=" * (-len(value) % 4), altchars=b"-_", validate=True)
    _require(len(data) == length and base64.urlsafe_b64encode(data).decode().rstrip("=") == value,
             "Malformed key/signature")
    return data


def _timestamp(value: Any) -> bool:
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z", value):
        return False
    datetime.fromisoformat(value.replace("Z", "+00:00"))
    return True


def _hex(value: Any) -> bool:
    return isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value) is not None


def verify_signed_artifact_offline(
    artifact: Any, jwks: Any, raw_skill_text: str | bytes | None = None,
) -> VerifiedReceipt:
    """Pure RFC 8785/Ed25519 integrity check against caller-supplied JWKS.

    Does not fetch URLs, assert present-day freshness or independently corroborate
    Bitcoin headers. The caller sets anchor-age/freshness policy.
    """
    try:
        a = deepcopy(artifact)
        _require(isinstance(a, dict), "Expected signed object")
        kind = a.get("receipt_type", a.get("manifest_type"))
        _require(isinstance(kind, str) and kind in _DOMAINS and
                 not ("receipt_type" in a and "manifest_type" in a), "Unknown artifact type")
        beacon = kind == "agent_daily_security_grounding_v1"
        kid = a.get("trust_root", {}).get("issuer_kid") if beacon else a.get("issuer_kid")
        _require(_hex(kid) and isinstance(jwks, dict) and isinstance(jwks.get("keys"), list),
                 "Missing issuer/JWKS")
        candidates = [k for k in jwks["keys"] if isinstance(k, dict) and k.get("kid") == kid]
        _require(len(candidates) == 1, "Missing or ambiguous pinned issuer")
        jwk = candidates[0]
        _require(jwk.get("kty") == "OKP" and jwk.get("crv") == "Ed25519" and "d" not in jwk
                 and jwk.get("alg", "EdDSA") == "EdDSA" and jwk.get("use", "sig") == "sig",
                 "Invalid public Ed25519 JWK")
        key = Ed25519PublicKey.from_public_bytes(_b64url(jwk.get("x"), 32))
        _require(_hash(key.public_bytes(serialization.Encoding.DER,
                                       serialization.PublicFormat.SubjectPublicKeyInfo)) == kid,
                 "Issuer fingerprint mismatch")
        signature = _b64url(a.get("signature_ed25519"), 64)
        payload = {k: v for k, v in a.items() if k not in ("signature_ed25519", "payload_sha256")}
        _require(a.get("payload_sha256") == _hash(_canonical(payload)), "Payload hash mismatch")
        unsigned = {**payload, "payload_sha256": a["payload_sha256"]}
        key.verify(signature, f"bitcoin-stratigraphy/{_DOMAINS[kind]}/v1\n".encode() + _canonical(unsigned))
        guard = kind in ("mcp_manifest_pin_v1", "mcp_rug_pull_verification_v1")
        _require(a.get("schema_version") == ("1.0" if guard else "1.0.0")
                 and _timestamp(a.get("issued_at")), "Invalid artifact schema/time")
        if beacon:
            anchor = a.get("bitcoin_time_anchor", {})
            height = anchor.get("height")
            valid_anchor = (
                anchor.get("status") == "anchored" and type(height) is int
                and 0 < height <= 9007199254740991 and _hex(anchor.get("block_hash"))
                and _timestamp(anchor.get("block_time_utc"))
            ) or (
                anchor.get("status") == "degraded"
                and all(k in anchor and anchor[k] is None for k in ("height", "block_hash", "block_time_utc"))
            )
            _require(a["trust_root"].get("issuer") == "bitcoinstratigraphy.com"
                     and a.get("beacon_date_utc") == a["issued_at"][:10]
                     and a.get("valid_until") == f"{a['beacon_date_utc']}T23:59:59.999Z"
                     and anchor.get("network") == "bitcoin-mainnet" and valid_anchor,
                     "Invalid beacon/Bitcoin anchor")
        elif kind == "agent_skills_discovery_v1":
            skills = a.get("skills")
            _require(a.get("issuer") == "bitcoinstratigraphy.com" and isinstance(skills, list)
                     and len(skills) == 1 and isinstance(skills[0], dict), "Invalid skill manifest")
            skill = skills[0]
            _require(skill.get("name") == "bitcoin-stratigraphy-security-grounding"
                     and _hex(skill.get("skill_sha256")) and type(skill.get("content_bytes")) is int
                     and skill["content_bytes"] >= 0, "Invalid skill binding")
            if raw_skill_text is not None:
                data = raw_skill_text.encode("utf-8") if isinstance(raw_skill_text, str) else raw_skill_text
                _require(isinstance(data, bytes) and skill["skill_sha256"] == _hash(data)
                         and skill["content_bytes"] == len(data), "SKILL.md byte binding mismatch")
        else:
            context = kind == "context_poisoning_guard_v1"
            allowed = ("CLEAN", "POISONING_DETECTED") if context else (
                ("PINNED",) if kind == "mcp_manifest_pin_v1" else ("VERIFIED", "RUG_PULL_DETECTED")
            )
            permission = a.get("allow_ingestion" if context else "allow_execution")
            _require(a.get("verdict") in allowed and type(permission) is bool and
                     (kind == "mcp_manifest_pin_v1" or permission == (a["verdict"] == allowed[0])),
                     "Invalid guard verdict")
            if context:
                _require(a.get("issuer") == "bitcoinstratigraphy.com", "Wrong issuer")
        return VerifiedReceipt(a)
    except GroundingVerificationError:
        raise
    except Exception as exc:
        raise GroundingVerificationError("Invalid signed artifact") from exc


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None


def _transport(method: str, url: str, *, headers: dict[str, str],
               body: bytes | None, timeout: float) -> GroundingResponse:
    request = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        response = urllib.request.build_opener(_NoRedirect()).open(request, timeout=timeout)
    except urllib.error.HTTPError as exc:
        response = exc
    with response:
        data = response.read(2_097_153)
        _require(len(data) <= 2_097_152, "Grounding response exceeds 2 MiB")
        return GroundingResponse(response.code, dict(response.headers.items()), data)


def _header(response: GroundingResponse, name: str) -> str | None:
    return next((v for k, v in response.headers.items() if k.lower() == name.lower()), None)


def _json(data: bytes) -> Any:
    def pairs(items: list[tuple[str, Any]]) -> dict[str, Any]:
        value: dict[str, Any] = {}
        for key, item in items:
            _require(key not in value, "Duplicate JSON key")
            value[key] = item
        return value
    return json.loads(data.decode("utf-8"), object_pairs_hook=pairs)


@dataclass(frozen=True)
class _Client:
    base_url: str = _BASE
    jwks: Any = None
    payment_signer: PaymentSigner | None = None
    transport: Transport | None = None
    timeout: float = 15.0

    def request(self, path: str, body: bytes | None = None,
                signature: str | None = None) -> GroundingResponse:
        parsed = urlsplit(self.base_url)
        _require(parsed.scheme in ("https", "http") and parsed.netloc and not parsed.username
                 and not parsed.password and not parsed.query and not parsed.fragment,
                 "Invalid grounding base URL")
        headers = {"Accept": "application/json", "Cache-Control": "no-store"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if signature is not None:
            headers["PAYMENT-SIGNATURE"] = signature
        response = (self.transport or _transport)(
            "GET" if body is None else "POST", self.base_url.rstrip("/") + path,
            headers=headers, body=body, timeout=self.timeout,
        )
        _require(isinstance(response, GroundingResponse) and isinstance(response.body, bytes)
                 and len(response.body) <= 2_097_152, "Invalid/oversized grounding response")
        return response

    def document(self, path: str) -> Any:
        response = self.request(path)
        _require(response.status == 200, f"Grounding HTTP {response.status}")
        return _json(response.body)

    def pinned(self) -> Any:
        return deepcopy(self.jwks if self.jwks is not None else self.document("/.well-known/jwks.json"))


def _payment_error(response: GroundingResponse) -> PaymentRequiredError:
    raw = _header(response, "PAYMENT-REQUIRED")
    decoded = None
    if raw:
        try:
            decoded = _json(base64.b64decode(raw, validate=True))
        except Exception:
            pass  # Still a payment error, never an unverified receipt.
    return PaymentRequiredError(decoded, raw, response)


def _guard(kind: str, path: str, input: dict[str, Any], client: _Client,
           raise_on_blocked: bool) -> VerifiedReceipt:
    try:
        body = _canonical(input)  # identical request bytes on the one paid retry
        original = _json(body)
        jwks = client.pinned()
        response = client.request(path, body)
        if response.status == 402:
            error = _payment_error(response)
            if client.payment_signer is None or not error.raw_header or not isinstance(error.challenge, dict):
                raise error
            signature = client.payment_signer(error.challenge, error.raw_header, response)
            _require(isinstance(signature, str) and bool(signature), "Empty payment signature")
            response = client.request(path, body, signature)
            if response.status == 402:
                raise _payment_error(response)
        _require(response.status == 200, f"Grounding HTTP {response.status}")
        envelope = _json(response.body)
        receipt = verify_signed_artifact_offline(envelope["receipt"], jwks)
        _require(receipt.get("receipt_type") == kind, "Cross-protocol receipt")
        if kind == "context_poisoning_guard_v1":
            expected = [
                {"id": item["id"], "source_type": item["source_type"],
                 "content_sha256": _hash(item["content"].encode("utf-8")),
                 "content_bytes": len(item["content"].encode("utf-8"))}
                for item in original["items"]
            ]
            _require(receipt.get("source_id") == original["source_id"]
                     and receipt.get("session_id") == original.get("session_id")
                     and receipt.get("items_hashed") == expected, "Context receipt/request mismatch")
        else:
            _require(receipt.get("server_id") == original["server_id"], "Manifest receipt/request mismatch")
            _require(
                receipt.get("manifest_sha256") == _manifest_hash(original["tools"])
                if kind == "mcp_manifest_pin_v1" else
                receipt.get("observed_manifest_sha256") == _manifest_hash(original["observed_tools"]),
                "Manifest receipt/tool definitions mismatch",
            )
        if raise_on_blocked:
            _require(receipt["verdict"] not in ("POISONING_DETECTED", "RUG_PULL_DETECTED"),
                     "Guard blocked the submitted input")
        raw = _header(response, "PAYMENT-RESPONSE")
        if raw:
            try:
                receipt.payment_response = _json(base64.b64decode(raw, validate=True))
            except Exception:
                receipt.payment_response = raw
        return receipt
    except (PaymentRequiredError, GroundingVerificationError):
        raise
    except Exception as exc:
        raise GroundingVerificationError("Guard request failed") from exc


def pin_manifest(input: dict[str, Any], *, base_url: str = _BASE, jwks: Any = None,
                 payment_signer: PaymentSigner | None = None, transport: Transport | None = None,
                 timeout: float = 15.0, raise_on_blocked: bool = False) -> VerifiedReceipt:
    return _guard("mcp_manifest_pin_v1", "/api/v1/guard/manifest/pin", input,
                  _Client(base_url, jwks, payment_signer, transport, timeout), raise_on_blocked)


def verify_manifest(input: dict[str, Any], *, base_url: str = _BASE, jwks: Any = None,
                    payment_signer: PaymentSigner | None = None, transport: Transport | None = None,
                    timeout: float = 15.0, raise_on_blocked: bool = False) -> VerifiedReceipt:
    return _guard("mcp_rug_pull_verification_v1", "/api/v1/guard/manifest/verify", input,
                  _Client(base_url, jwks, payment_signer, transport, timeout), raise_on_blocked)


def verify_context(input: dict[str, Any], *, base_url: str = _BASE, jwks: Any = None,
                   payment_signer: PaymentSigner | None = None, transport: Transport | None = None,
                   timeout: float = 15.0, raise_on_blocked: bool = False) -> VerifiedReceipt:
    return _guard("context_poisoning_guard_v1", "/api/v1/guard/context/verify", input,
                  _Client(base_url, jwks, payment_signer, transport, timeout), raise_on_blocked)


@dataclass(frozen=True)
class GroundedSession:
    beacon: VerifiedReceipt
    jwks: dict[str, Any]
    bitcoin_height: int | None
    beacon_date_utc: str
    skill_manifest: VerifiedReceipt | None
    _client: _Client

    def pin_manifest(self, input: dict[str, Any], *, raise_on_blocked: bool = False) -> VerifiedReceipt:
        return _guard("mcp_manifest_pin_v1", "/api/v1/guard/manifest/pin", input,
                      self._client, raise_on_blocked)

    def verify_manifest(self, input: dict[str, Any], *, raise_on_blocked: bool = False) -> VerifiedReceipt:
        return _guard("mcp_rug_pull_verification_v1", "/api/v1/guard/manifest/verify", input,
                      self._client, raise_on_blocked)

    def verify_context(self, input: dict[str, Any], *, raise_on_blocked: bool = False) -> VerifiedReceipt:
        return _guard("context_poisoning_guard_v1", "/api/v1/guard/context/verify", input,
                      self._client, raise_on_blocked)


def ground_session(
    base_url: str = _BASE, jwks: Any = None, verify_skill: bool = False,
    allow_degraded_anchor: bool = False, payment_signer: PaymentSigner | None = None,
    transport: Transport | None = None, timeout: float = 15.0,
) -> GroundedSession:
    try:
        client = _Client(base_url, jwks, payment_signer, transport, timeout)
        pinned = client.pinned()
        beacon = verify_signed_artifact_offline(client.document("/api/v1/grounding/daily"), pinned)
        _require(beacon.get("receipt_type") == "agent_daily_security_grounding_v1", "Expected daily beacon")
        _require(beacon["bitcoin_time_anchor"]["status"] == "anchored" or allow_degraded_anchor is True,
                 "Degraded Bitcoin anchor")
        manifest = None
        if verify_skill:
            value = client.document("/.well-known/agent-skills.json")
            skill = client.request("/SKILL.md")
            _require(skill.status == 200, f"Grounding HTTP {skill.status}")
            manifest = verify_signed_artifact_offline(value, pinned, skill.body)
            _require(manifest.get("manifest_type") == "agent_skills_discovery_v1", "Expected skills manifest")
        return GroundedSession(
            beacon, deepcopy(pinned), beacon["bitcoin_time_anchor"]["height"], beacon["beacon_date_utc"],
            manifest, _Client(base_url, pinned, payment_signer, transport, timeout),
        )
    except GroundingVerificationError:
        raise
    except Exception as exc:
        raise GroundingVerificationError("Session grounding failed") from exc
