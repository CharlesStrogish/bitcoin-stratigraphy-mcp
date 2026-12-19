# Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
# Dual-licensed under AGPLv3 and Commercial terms.
"""Enterprise evidence tooling: local capture, selective disclosure and auditing.

Frameworks are optional. Importing this namespace performs no network or payment
operations. Evidence is not a legal certification or a zero-knowledge proof.
"""

from importlib import import_module

__version__ = "0.4.0"

_EXPORTS = {
    "GroundingVerificationError": ("grounding", "GroundingVerificationError"),
    "PaymentRequiredError": ("grounding", "PaymentRequiredError"),
    "GroundedSession": ("grounding", "GroundedSession"),
    "GroundingResponse": ("grounding", "GroundingResponse"),
    "verify_signed_artifact_offline": ("grounding", "verify_signed_artifact_offline"),
    "ground_session": ("grounding", "ground_session"),
    "pin_manifest": ("grounding", "pin_manifest"),
    "verify_manifest": ("grounding", "verify_manifest"),
    "verify_context": ("grounding", "verify_context"),
    "BitcoinStratigraphyClient": ("client", "BitcoinStratigraphyClient"),
    "CovenantViolationError": ("trust", "CovenantViolationError"),
    "IntegrityViolationError": ("trust", "IntegrityViolationError"),
    "verify_covenant": ("trust", "verify_covenant"),
    "verify_tool_integrity": ("trust", "verify_tool_integrity"),
    "verify_handshake": ("trust", "verify_handshake"),
    "VerifiedCovenant": ("trust", "VerifiedCovenant"),
    "VerifiedIntegrity": ("trust", "VerifiedIntegrity"),
    "VerifiedHandshake": ("trust", "VerifiedHandshake"),
    "SwarmFlightRecorder": ("swarm_flight_recorder", "SwarmFlightRecorder"),
    "Article12NotaryCallback": ("article_12_compliance", "Article12NotaryCallback"),
    "MacroNotarizer": ("article_12_compliance", "MacroNotarizer"),
    "AuditJournal": ("article_12_journal", "AuditJournal"),
    "B2BSettlementProtocol": ("b2b_settlement", "B2BSettlementProtocol"),
    "PrepaidMacroNotarizer": ("b2b_settlement", "PrepaidMacroNotarizer"),
    "SigningAgent": ("b2b_contract", "SigningAgent"),
    "verify_inclusion_proof": ("swarm_flight_evidence", "verify_inclusion_proof"),
    "verify_contract_settlement": (
        "b2b_settlement_verifier",
        "verify_contract_settlement",
    ),
    "audit_journal": ("audit_verifier", "audit_journal"),
    "OtsVerifier": ("audit_verifier_ots", "OtsVerifier"),
    "canonicalize_rfc8785": ("offline_verifier", "canonicalize_rfc8785"),
    "select_jwk_by_kid": ("offline_verifier", "select_jwk_by_kid"),
    "verify_causal_chain": ("offline_verifier", "verify_causal_chain"),
    "verify_mandate_witness": ("offline_verifier", "verify_mandate_witness"),
    "verify_covenant_pin": ("offline_verifier", "verify_covenant_pin"),
    "verify_stratum_head": ("offline_verifier", "verify_stratum_head"),
    "verify_stratum_report": ("offline_verifier", "verify_stratum_report"),
}

__all__ = list(_EXPORTS)


def __getattr__(name):
    if name not in _EXPORTS:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    module, symbol = _EXPORTS[name]
    value = getattr(import_module(f".{module}", __name__), symbol)
    globals()[name] = value
    return value
