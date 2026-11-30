"""Offline regression for the genuine calendar-upgraded covenant receipt."""

import hashlib
import json
from pathlib import Path
import unittest

from bitcoin_stratigraphy_enterprise.audit_verifier_ots import (
    BitcoinBlockHeaderAttestation,
    EvidenceMismatch,
    checked_header,
    deserialize,
)

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "artifacts/bitcoin-stratigraphy-dashboard/public"
DIGEST = "9865433d5dda26ac28d8a5b7821be21226b9ed1f3546eae30963f9190941537f"
MAGIC = b"\x00OpenTimestamps\x00\x00Proof\x00\xbf\x89\xe2\xe8\x84\xe8\x92\x94"


class CovenantProofTests(unittest.TestCase):
    def test_binary_proof_is_bound_to_unchanged_covenant(self):
        self.assertEqual(
            hashlib.sha256((PUBLIC / "covenant-21-floor.json").read_bytes()).hexdigest(),
            DIGEST,
        )
        proof = (PUBLIC / "covenant-21-floor.json.ots").read_bytes()
        self.assertTrue(proof.startswith(MAGIC))
        deserialize(proof, DIGEST)
        with self.assertRaises(EvidenceMismatch):
            deserialize(proof, "00" * 32)

    def test_confirmed_status_matches_real_bitcoin_attestation(self):
        fixture = json.loads(
            (ROOT / "tests/fixtures/covenant-bitcoin-block.json").read_text()
        )
        header = checked_header(fixture["header"], fixture["hash"])
        receipt = deserialize(
            (PUBLIC / "covenant-21-floor.json.ots").read_bytes(), DIGEST
        )
        attestations = [
            (message, attestation)
            for message, attestation in receipt.timestamp.all_attestations()
            if isinstance(attestation, BitcoinBlockHeaderAttestation)
        ]
        self.assertTrue(attestations)
        matching = [
            (message, attestation)
            for message, attestation in attestations
            if attestation.height == fixture["height"]
        ]
        self.assertTrue(matching)
        for message, attestation in matching:
            attestation.verify_against_blockheader(message, header)
        source = (
            ROOT
            / "artifacts/bitcoin-stratigraphy-dashboard/src/pages/security-verification-ledger.tsx"
        ).read_text()
        self.assertIn(f'confirmed Bitcoin inclusion at block {fixture["height"]}', source)
        self.assertNotIn(
            "pending calendar anchoring, not yet confirmed Bitcoin inclusion", source
        )
        self.assertIn("not full-node chain validation", source)

    def test_modified_merkle_commitment_is_rejected(self):
        fixture = json.loads(
            (ROOT / "tests/fixtures/covenant-bitcoin-block.json").read_text()
        )
        header = checked_header(fixture["header"], fixture["hash"])
        attestation = BitcoinBlockHeaderAttestation(fixture["height"])
        with self.assertRaises(Exception):
            attestation.verify_against_blockheader(b"\x00" * 32, header)


if __name__ == "__main__":
    unittest.main()
