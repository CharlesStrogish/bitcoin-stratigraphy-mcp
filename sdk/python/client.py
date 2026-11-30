# Copyright (c) 2026 Charles R. Strogish. All Rights Reserved.
# Dual-licensed under AGPLv3 and Commercial terms.
"""Legacy import alias: preserve canonical client module identity for patches."""
import importlib
import sys

_target = (f"{__package__}.bitcoin_stratigraphy_enterprise.client"
           if __package__ else "bitcoin_stratigraphy_enterprise.client")
_module = importlib.import_module(_target)
sys.modules[__name__] = _module
globals().update({name: getattr(_module, name) for name in _module.__all__})
