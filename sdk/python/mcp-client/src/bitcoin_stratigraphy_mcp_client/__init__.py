# Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
# Dual-licensed under AGPLv3 and Commercial terms.
"""Client-only authentication and payments for standard MCP Streamable HTTP."""

from .nip98 import Nip98Signer
from .trust import (CovenantViolationError, IntegrityViolationError, VerifiedCovenant, VerifiedIntegrity, VerifiedHandshake,
                    verify_covenant, verify_tool_integrity, verify_handshake)
from .transport import (
    DEFAULT_MCP_URL,
    L402Challenge,
    L402Nip98Transport,
    PaymentError,
    WalletHandler,
)

__all__ = [
    "CovenantViolationError", "IntegrityViolationError", "VerifiedCovenant", "VerifiedIntegrity", "VerifiedHandshake",
    "verify_covenant", "verify_tool_integrity", "verify_handshake",
    "DEFAULT_MCP_URL",
    "L402Challenge",
    "L402Nip98Transport",
    "Nip98Signer",
    "PaymentError",
    "WalletHandler",
]
