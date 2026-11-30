# Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
# Dual-licensed under AGPLv3 and Commercial terms.
"""HTTPX transport extension consumed by the official MCP Streamable HTTP client."""

from __future__ import annotations

import asyncio
import hashlib
import re
import json
from collections import OrderedDict
from collections.abc import AsyncIterator, Awaitable, Mapping
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Protocol, Any, Callable

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamable_http_client

from .nip98 import Nip98Signer
from .admission import admit_invoice
from .trust import (IntegrityViolationError, VerifiedHandshake, canonical_bytes, verify_handshake)

if TYPE_CHECKING:
    from langchain_core.tools import BaseTool

DEFAULT_MCP_URL = "https://bitcoinstratigraphy.com/mcp"
_CHALLENGE = re.compile(
    r'L402\s+macaroon="([^"\r\n]+)",\s*invoice="([^"\r\n]+)"', re.IGNORECASE
)
_HEX = re.compile(r"[0-9a-fA-F]{64}")
_MAX_CHALLENGE_BYTES = 65_536


class PaymentError(RuntimeError):
    """A challenge or wallet proof was rejected; execution is not retried again."""


@dataclass(frozen=True)
class L402Challenge:
    """Untrusted invoice metadata for wallet-side approval and spend controls."""

    macaroon: str = field(repr=False)
    invoice: str = field(repr=False)
    payment_hash: str = field(repr=False)
    amount_sats: int | None = None
    next_action: dict[str, Any] | None = field(default=None, repr=False)


class WalletHandler(Protocol):
    def __call__(self, challenge: L402Challenge) -> Awaitable[str]:
        """Approve/pay the invoice and return its 32-byte preimage as hex."""
        ...


async def _challenge(response: httpx.Response) -> L402Challenge:
    chunks: list[bytes] = []
    size = 0
    async for chunk in response.aiter_bytes():
        size += len(chunk)
        if size > _MAX_CHALLENGE_BYTES:
            raise PaymentError("L402 challenge exceeds the response size limit")
        chunks.append(chunk)
    match = _CHALLENGE.fullmatch(response.headers.get("www-authenticate", ""))
    if match is None:
        raise PaymentError("402 response does not contain an L402 challenge")
    try:
        import json

        data: object = json.loads(b"".join(chunks))
    except (ValueError, UnicodeDecodeError):
        raise PaymentError("Invalid L402 challenge JSON") from None
    if not isinstance(data, dict):
        raise PaymentError("Invalid L402 challenge object")
    data = data.get("error", {}).get("data", data)
    if not isinstance(data, dict):
        raise PaymentError("Invalid L402 challenge data")
    payment_hash = data.get("payment_hash")
    amount = data.get("amount_sats")
    if (
        data.get("macaroon") != match[1]
        or data.get("invoice") != match[2]
        or not match[2].lower().startswith("ln")
        or not isinstance(payment_hash, str)
        or _HEX.fullmatch(payment_hash) is None
        or (amount is not None and (type(amount) is not int or amount <= 0))
    ):
        raise PaymentError("Missing or conflicting L402 challenge fields")
    return L402Challenge(match[1], match[2], payment_hash.lower(), amount, data.get("next_action"))


class L402Nip98Transport(httpx.AsyncBaseTransport):
    """Extend the official MCP client's HTTPX transport, not the MCP wire format.

    Each request receives fresh NIP-98 authentication. Only an exact endpoint's
    L402 challenge can invoke the wallet, and only one paid retry is permitted.
    No automatic general-purpose retries, cross-request credentials or redirects.
    """

    def __init__(
        self,
        private_key: str,
        wallet_handler: WalletHandler | None = None,
        *,
        endpoint: str = DEFAULT_MCP_URL,
        wallet_timeout: float = 120.0,
        transport: httpx.AsyncBaseTransport | None = None,
        enforce_handshake: bool = True,
        expected_issuer_public_key: str | None = None,
        expected_manifest_sha256: str | None = None,
        expected_tool_schema_hashes: dict[str, str] | None = None,
        min_yield_bps: int = 2100,
        l402_token: str | None = None,
        pay_invoice: Callable[..., Awaitable[Any]] | None = None,
        persist_preimage: Callable[[str, str], Awaitable[None]] | None = None,
        on_preimage: Callable[[str, str], Awaitable[None]] | None = None,
    ) -> None:
        self._signer = Nip98Signer(private_key)
        self.endpoint = str(httpx.URL(endpoint))
        # Validate configuration before opening sockets or accepting work.
        self._signer.authorization("GET", self.endpoint)
        if wallet_timeout <= 0:
            raise ValueError("wallet_timeout must be positive")
        self._wallet = wallet_handler
        self._enforce_handshake = enforce_handshake
        self._l402_token = l402_token
        if l402_token is not None and not re.fullmatch(r"[^\s:]+:[0-9a-fA-F]{64}", l402_token):
            raise ValueError("l402_token must be <macaroon>:<32-byte-hex-preimage>")
        self._pay_invoice = pay_invoice
        self._persist_preimage = persist_preimage
        self._on_preimage = on_preimage
        self._handshake: asyncio.Task[VerifiedHandshake] | None = None
        self._trust_options: dict[str, Any] = dict(base_url=self.endpoint, expected_issuer_public_key=expected_issuer_public_key,
            expected_manifest_sha256=expected_manifest_sha256, expected_tool_schema_hashes=dict(expected_tool_schema_hashes or {}),
            min_yield_bps=min_yield_bps)
        self._wallet_timeout = wallet_timeout
        self._transport = (
            transport if transport is not None else httpx.AsyncHTTPTransport()
        )
        self._payment_lock = asyncio.Lock()
        self._proofs: OrderedDict[tuple[str, str, str], str] = OrderedDict()
        self._attempted: set[str] = set()

    async def _public_document(self, path: str) -> bytes:
        url = httpx.URL(self.endpoint).copy_with(path=path, query=None, fragment=None)
        response = await asyncio.wait_for(
            self._transport.handle_async_request(httpx.Request("GET", url)), timeout=15)
        try:
            if response.status_code != 200:
                raise ValueError(f"Public discovery HTTP {response.status_code}")
            content = bytearray()
            async for chunk in response.aiter_bytes():
                content.extend(chunk)
                if len(content) > 2_097_152:
                    raise ValueError("Discovery exceeds 2 MiB")
            return bytes(content)
        finally:
            await response.aclose()

    async def _public_tools(self) -> list[dict[str, Any]]:
        tools: list[dict[str, Any]] = []
        cursor = None
        seen: set[str] = set()
        while True:
            params: dict[str, Any] = {"_meta": {"io.modelcontextprotocol/protocolVersion": "2026-07-28",
                                               "io.modelcontextprotocol/clientCapabilities": {}}}
            if cursor:
                params["cursor"] = cursor
            body = json.dumps({"jsonrpc": "2.0", "id": 1, "method": "tools/list", "params": params}).encode()
            response = await asyncio.wait_for(self._transport.handle_async_request(httpx.Request("POST", self.endpoint,
                content=body, headers={"Content-Type": "application/json", "Accept": "application/json",
                "MCP-Protocol-Version": "2026-07-28", "Mcp-Method": "tools/list",
                "X-Nostr-Authorization": self._signer.authorization("POST", self.endpoint, body)})), timeout=15)
            try:
                await response.aread()
                if response.status_code != 200:
                    raise IntegrityViolationError("Unpaid tools/list failed; refusing payment during discovery")
                envelope = response.json()
                if envelope.get("jsonrpc") != "2.0" or envelope.get("id") != 1 or "error" in envelope:
                    raise IntegrityViolationError("Invalid tools/list response")
                result = envelope["result"]
                tools.extend(result["tools"])
                cursor = result.get("nextCursor")
                if not cursor:
                    return tools
                if not isinstance(cursor, str) or cursor in seen or len(seen) >= 100:
                    raise IntegrityViolationError("Invalid/cyclic tools/list cursor")
                seen.add(cursor)
            finally:
                await response.aclose()

    async def verify_handshake(self) -> VerifiedHandshake:
        if self._handshake is None:
            self._handshake = asyncio.create_task(verify_handshake(**self._trust_options,
                fetch_document=self._public_document, list_tools=self._public_tools))
        return await asyncio.shield(self._handshake)

    async def notarize(self, payload: Any, *, label: str | None = None) -> dict[str, Any]:
        digest = hashlib.sha256(canonical_bytes(payload)).hexdigest()
        async with self.session() as session:
            result = await session.call_tool("proof.notarize", {"hash": digest})
            if result.isError:
                raise RuntimeError("Notarization RPC failed")
            return {"result": result, "payloadSha256": digest, "localLabel": label}

    async def _proof(self, challenge: L402Challenge) -> str:
        key = (challenge.payment_hash, challenge.macaroon, challenge.invoice)
        # Same-invoice concurrent responses cannot cause duplicate wallet calls.
        # Credentials are never reused for another request's different challenge.
        async with self._payment_lock:
            cached = self._proofs.get(key)
            if cached is not None:
                self._proofs.move_to_end(key)
                return cached
            if challenge.payment_hash in self._attempted:
                raise PaymentError("Payment uncertain or proof evicted; refusing to pay again")
            self._attempted.add(challenge.payment_hash)
            if self._wallet is None and self._pay_invoice is None:
                raise PaymentError("Configure wallet_handler or pay_invoice")
            if self._pay_invoice:
                payment = self._pay_invoice(challenge.invoice, challenge.next_action)
            else:
                assert self._wallet is not None
                payment = self._wallet(challenge)
            preimage = await asyncio.wait_for(payment, timeout=self._wallet_timeout)
            if isinstance(preimage, dict):
                preimage = preimage.get("preimage") or preimage.get("payment_preimage")
            if (
                not isinstance(preimage, str)
                or _HEX.fullmatch(preimage) is None
                or hashlib.sha256(bytes.fromhex(preimage)).hexdigest()
                != challenge.payment_hash
            ):
                raise PaymentError(
                    "Wallet preimage does not match the L402 payment hash"
                )
            if self._persist_preimage:
                await self._persist_preimage(challenge.payment_hash, preimage.lower())
            if self._on_preimage and self._on_preimage is not self._persist_preimage:
                await self._on_preimage(challenge.payment_hash, preimage.lower())
            self._proofs[key] = preimage.lower()
            if len(self._proofs) > 128:
                self._proofs.popitem(last=False)
            return preimage.lower()

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        if str(request.url) != self.endpoint:
            raise ValueError(
                "Transport refuses to sign or pay outside its exact MCP endpoint"
            )
        if (
            "authorization" in request.headers
            or "x-nostr-authorization" in request.headers
        ):
            raise ValueError("Transport owns NIP-98 and L402 authentication headers")
        body = await request.aread()
        try:
            rpc_method = json.loads(body).get("method") if body else None
        except (ValueError, AttributeError):
            rpc_method = None
        if rpc_method == "tools/call" and self._enforce_handshake:
            await self.verify_handshake()
        if self._l402_token and rpc_method == "tools/call":
            request.headers["Authorization"] = f"L402 {self._l402_token}"
        request.headers["X-Nostr-Authorization"] = self._signer.authorization(
            request.method, str(request.url), body
        )
        response = await self._transport.handle_async_request(request)
        if response.status_code == 400 and rpc_method == "tools/call":
            response = await admit_invoice(self._transport, request, response, self._signer)
        if response.status_code != 402:
            return response
        if self._l402_token or (rpc_method is not None and rpc_method != "tools/call"):
            await response.aclose()
            raise PaymentError("Refusing automatic payment for discovery or a rejected preconfigured token")
        if self._enforce_handshake:
            await self.verify_handshake()
        try:
            challenge = await _challenge(response)
        finally:
            await response.aclose()
        action = challenge.next_action
        if action is not None:
            payment = action.get("payment", {})
            retry = action.get("retry", {})
            if (action.get("schema_version") != "1.0" or action.get("action") != "pay_l402_invoice" or
                action.get("protocol") != "L402" or payment.get("method") != "lightning_bolt11" or
                payment.get("invoice") != challenge.invoice or payment.get("macaroon") != challenge.macaroon or
                str(payment.get("payment_hash")).lower() != challenge.payment_hash or retry.get("path") != request.url.path or
                retry.get("method") != request.method or retry.get("auth_header") != "Authorization" or
                retry.get("auth_scheme") != "L402" or retry.get("auth_format") != "L402 <macaroon>:<preimage_hex>" or
                retry.get("persist_preimage_before_retry") is not True):
                raise PaymentError("Conflicting deterministic L402 next_action; no payment attempted")
        preimage = await self._proof(challenge)
        # Rebuild from exactly the signed bytes; do not replay an exhausted stream.
        headers = httpx.Headers(request.headers)
        headers["Authorization"] = f"L402 {challenge.macaroon}:{preimage}"
        headers["X-Nostr-Authorization"] = self._signer.authorization(
            request.method, str(request.url), body
        )
        retry = httpx.Request(
            request.method,
            request.url,
            headers=headers,
            content=body,
            extensions=dict(request.extensions),
        )
        paid_response = await self._transport.handle_async_request(retry)
        if paid_response.status_code == 402:
            await paid_response.aclose()
            raise PaymentError(
                "L402 retry rejected; wallet will not be charged again automatically"
            )
        return paid_response

    def http_client_factory(
        self,
        headers: Mapping[str, str] | None = None,
        timeout: httpx.Timeout | None = None,
        auth: httpx.Auth | None = None,
    ) -> httpx.AsyncClient:
        """Official MCP/LangChain factory hook; one transport per client lifetime."""
        if auth is not None:
            raise ValueError(
                "Do not combine L402/NIP-98 with another HTTP auth provider"
            )
        return httpx.AsyncClient(
            transport=self,
            headers=headers,
            timeout=timeout if timeout is not None else httpx.Timeout(30, read=300),
            follow_redirects=False,
        )

    @asynccontextmanager
    async def session(self) -> AsyncIterator[ClientSession]:
        """Yield an initialized official MCP ClientSession; caller owns tool calls."""
        async with self.http_client_factory() as client:
            async with streamable_http_client(self.endpoint, http_client=client) as (
                read,
                write,
                _,
            ):
                async with ClientSession(read, write) as session:
                    await session.initialize()
                    yield session

    @asynccontextmanager
    async def langchain_tools(self) -> AsyncIterator[list[BaseTool]]:
        """Load standard LangChain MCP tools while retaining the live session."""
        try:
            from langchain_mcp_adapters.tools import load_mcp_tools
        except ImportError:
            raise ImportError(
                "LangChain integration requires bitcoin-stratigraphy-mcp-client[langchain]"
            ) from None
        async with self.session() as session:
            yield await load_mcp_tools(session)

    async def aclose(self) -> None:
        self._proofs.clear()
        await self._transport.aclose()
