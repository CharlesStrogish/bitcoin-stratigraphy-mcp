import { Play, ShieldCheck } from "lucide-react";
import WhitepaperLink from "./whitepaper-link";
import Article12VerifierLink from "./article12-verifier-link";
import "./site-footer.css";

export default function SiteFooter() {
  return (
    <footer className="site-footer" data-testid="global-footer">
      <div className="shell-inner">
        <div className="footer-note">
          <nav aria-label="Footer navigation">
            <Article12VerifierLink placement="footer" />
            <WhitepaperLink />
            <a
              className="control-button"
              href={`${import.meta.env.BASE_URL}manifesto`}
              data-testid="link-footer-manifesto"
            >
              Manifesto
            </a>
            <a
              className="control-button"
              href={`${import.meta.env.BASE_URL}security`}
              data-testid="link-footer-security"
            >
              Security
            </a>
            <a
              className="control-button"
              href={`${import.meta.env.BASE_URL}blog/`}
              data-testid="link-footer-blog"
            >
              BLOG
            </a>
            <a
              className="control-button"
              href={`${import.meta.env.BASE_URL}grounding`}
              data-testid="link-footer-grounding"
            >
              Grounding
            </a>
            <a
              className="control-button"
              href={`${import.meta.env.BASE_URL}privacy`}
              data-testid="link-footer-privacy"
            >
              Privacy Policy
            </a>
            <a
              className="control-button"
              href={`${import.meta.env.BASE_URL}ceremony`}
              data-testid="link-footer-ceremony"
            >
              Ceremony
            </a>
            <a
              className="control-button"
              href={`${import.meta.env.BASE_URL}enterprise-routing`}
              data-testid="link-footer-enterprise-routing"
            >
              Enterprise Routing
            </a>
            <a
              className="control-button"
              href={`${import.meta.env.BASE_URL}compliance`}
              data-testid="link-footer-compliance"
            >
              <ShieldCheck size={14} aria-hidden="true" />
              Enterprise Compliance
            </a>
          </nav>
          <span>
            <Play size={12} fill="currentColor" aria-hidden="true" /> SOURCE
            LINKS OPEN IN A NEW TAB
          </span>
          <span>
            <img src={`${import.meta.env.BASE_URL}favicon-32x32.png`} width="32" height="32" alt="" style={{ display: "inline-block", verticalAlign: "middle", marginRight: 8, objectFit: "contain" }} />
            BITCOIN STRATIGRAPHY — AI AGENT SECURITY &amp; ZERO-CUSTODY VERIFICATION © 2026 | ARCHITECTED BY CHARLES R. STROGISH | ENTERPRISE MCP SERVER · X402 V2 &amp; L402 · NIST FIPS 205 &amp; ED25519 RECEIPTS · RFC 6962 MERKLE PROOFS &amp; OPENTIMESTAMPS ANCHORING.
          </span>
        </div>
      </div>
    </footer>
  );
}
