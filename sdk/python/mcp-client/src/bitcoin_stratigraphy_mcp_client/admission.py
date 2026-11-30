# Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
# Dual-licensed under AGPLv3 and Commercial terms.
"""Bounded pre-invoice computation only; never pay or retry paid verification."""

from __future__ import annotations

import asyncio
from datetime import datetime
import hashlib
import json
import time

import httpx
from .nip98 import Nip98Signer


async def admit_invoice(
    transport: httpx.AsyncBaseTransport,
    request: httpx.Request,
    response: httpx.Response,
    signer: Nip98Signer,
) -> httpx.Response:
    chunks: list[bytes] = []
    size = 0
    try:
        async for chunk in response.aiter_bytes():
            size += len(chunk)
            if size > 65_536:
                raise ValueError("Invoice admission response exceeds 64 KiB")
            chunks.append(chunk)
    finally:
        await response.aclose()
    content = b"".join(chunks)
    original = httpx.Response(
        response.status_code,
        headers=response.headers,
        content=content,
        extensions=response.extensions,
    )
    try:
        raw = json.loads(content)
    except (ValueError, UnicodeDecodeError):
        return original
    if not isinstance(raw, dict):
        return original
    details = raw.get("proof_of_work")
    if details is None and isinstance(raw.get("error"), dict):
        data = raw["error"].get("data")
        details = data.get("proof_of_work") if isinstance(data, dict) else None
    if details is None:
        return original
    if (
        not isinstance(details, dict)
        or details.get("algorithm") != "sha256"
        or details.get("hash_input") != "challenge:nonce"
        or not isinstance(details.get("challenge"), str)
        or len(details["challenge"]) > 1024
        or type(details.get("difficulty")) is not int
        or not 2 <= details["difficulty"] <= 4
    ):
        raise ValueError("Unsupported invoice proof-of-work challenge")
    try:
        expires = datetime.fromisoformat(
            details["expires_at"].replace("Z", "+00:00")
        ).timestamp()
    except (KeyError, ValueError, TypeError, AttributeError) as exc:
        raise ValueError("Invalid invoice proof-of-work expiry") from exc
    if expires <= time.time():
        raise ValueError("Expired invoice proof-of-work challenge")
    deadline = time.monotonic() + min(20.0, expires - time.time())
    for nonce in range(1_000_000):
        if nonce % 256 == 0:
            if time.monotonic() >= deadline:
                break
            await asyncio.sleep(0)
        if (
            hashlib.sha256(f"{details['challenge']}:{nonce}".encode())
            .hexdigest()
            .startswith("0" * details["difficulty"])
        ):
            body = await request.aread()
            headers = httpx.Headers(request.headers)
            headers["X-L402-PoW-Challenge"] = details["challenge"]
            headers["X-L402-PoW-Nonce"] = str(nonce)
            headers["X-Nostr-Authorization"] = signer.authorization(
                request.method, str(request.url), body
            )
            return await transport.handle_async_request(
                httpx.Request(
                    request.method,
                    request.url,
                    headers=headers,
                    content=body,
                    extensions=dict(request.extensions),
                )
            )
    raise ValueError("Invoice proof-of-work computation budget exceeded")
