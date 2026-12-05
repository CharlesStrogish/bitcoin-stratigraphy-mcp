// Copyright (c) 2026 Charles R. Strogish. Licensed under AGPLv3 (Commercial Licenses Available).
import { useEffect } from "react";
import { useLocation } from "wouter";
import { ESCROW_APPLICATION } from "@/lib/escrow-seo";
import { pageUrl, siteUrl } from "@/lib/site";
import {
  MANIFESTO_ARTICLE, MANIFESTO_DESCRIPTION, MANIFESTO_TITLE,
} from "@/lib/manifesto-seo";
import {
  SECURITY_ARTICLE, SECURITY_DESCRIPTION, SECURITY_TITLE,
} from "@/lib/security-seo";
import { CEREMONY_DESCRIPTION, CEREMONY_TITLE } from "@/lib/ceremony-seo";
import { FUNNEL_PAGES } from "@/lib/funnel-seo";
import { SANDBOX_DESCRIPTION, SANDBOX_TITLE, SANDBOX_URL, SANDBOX_SCHEMA } from "@/lib/sandbox-seo";
import { GROUNDING_DESCRIPTION, GROUNDING_TITLE, GROUNDING_URL } from "@/lib/grounding-seo";
import { PRIVACY_DESCRIPTION, PRIVACY_TITLE } from "@/lib/privacy-seo";

/** Keep crawler-facing URLs and escrow attribution correct after SPA navigation. */
export function PublicRouteHead() {
  const [location] = useLocation();
  useEffect(() => {
    const id = "sandbox-application-jsonld";
    const existing = document.getElementById(id);
    if (location.split("?")[0]!.replace(/\/$/, "") !== "/sandbox") {
      existing?.remove();
      return;
    }
    const script = existing ?? document.createElement("script");
    script.id = id;
    script.setAttribute("type", "application/ld+json");
    script.textContent = JSON.stringify(SANDBOX_SCHEMA);
    if (!existing) document.head.appendChild(script);
    return () => script.remove();
  }, [location]);
  useEffect(() => {
    const path = location.split("?")[0]!.replace(/\/$/, "") || "/";
    const publicPaths = ["/", "/standard", "/enterprise", "/whitepaper", "/simulator", "/compliance", "/manifesto", "/security", "/ceremony", "/developers", "/audit", "/privacy", "/sandbox", "/grounding"];
    if (!publicPaths.includes(path)) return;
    const url = path === "/" ? siteUrl("/") : path === "/sandbox" ? SANDBOX_URL : path === "/grounding" ? GROUNDING_URL : pageUrl(path);
    document.querySelector('link[rel="canonical"]')?.setAttribute("href", url);
    document.querySelector('meta[property="og:url"]')?.setAttribute("content", url);
    document.querySelector('meta[name="twitter:url"]')?.setAttribute("content", url);
    if (path === "/developers" || path === "/audit" || path === "/privacy" || path === "/sandbox" || path === "/grounding") {
      document.getElementById("escrow-application-jsonld")?.remove();
      return;
    }
    let script = document.getElementById("escrow-application-jsonld");
    if (!script) {
      script = document.createElement("script");
      script.id = "escrow-application-jsonld";
      script.setAttribute("type", "application/ld+json");
      document.head.appendChild(script);
    }
    script.textContent = JSON.stringify({
      "@context": "https://schema.org",
      ...ESCROW_APPLICATION,
    });
  }, [location]);
  useEffect(() => {
    const path = location.split("?")[0]!.replace(/\/$/, "");
    const page = path === ""
      ? {
        title: "Bitcoin Stratigraphy | Fail-Closed AI Agent Security & MCP Server",
        description: "Fail-closed AI agent security, L402/x402 guards ($0.005 Base USDC), and 4 live PyPI/npm SDKs stopping OWASP 2026 prompt injection and MCP tool rug pulls.",
      }
      : path === "/privacy"
      ? { title: PRIVACY_TITLE, description: PRIVACY_DESCRIPTION }
      : path === "/grounding"
      ? { title: GROUNDING_TITLE, description: GROUNDING_DESCRIPTION }
      : path === "/sandbox"
      ? { title: SANDBOX_TITLE, description: SANDBOX_DESCRIPTION }
      : FUNNEL_PAGES.find((entry) => `/${entry.path}` === path);
    if (!page) return;
    const previousTitle = document.title;
    document.title = page.title;
    const changes = [
      ['meta[name="description"]', page.description],
      ['meta[property="og:title"]', page.title],
      ['meta[property="og:description"]', page.description],
      ['meta[property="og:type"]', "website"],
      ['meta[name="twitter:title"]', page.title],
      ['meta[name="twitter:description"]', page.description],
    ].map(([selector, value]) => {
      const element = document.querySelector(selector!);
      const previous = element?.getAttribute("content");
      element?.setAttribute("content", value!);
      return { element, previous };
    });
    return () => {
      document.title = previousTitle;
      for (const { element, previous } of changes) {
        if (previous == null) element?.removeAttribute("content");
        else element?.setAttribute("content", previous);
      }
    };
  }, [location]);
  useEffect(() => {
    const path = location.split("?")[0]!.replace(/\/$/, "");
    if (path !== "/ceremony") return;
    const previousTitle = document.title;
    document.title = CEREMONY_TITLE;
    const changes = [
      ['meta[name="description"]', CEREMONY_DESCRIPTION],
      ['meta[property="og:title"]', CEREMONY_TITLE],
      ['meta[property="og:description"]', CEREMONY_DESCRIPTION],
      ['meta[name="twitter:title"]', CEREMONY_TITLE],
      ['meta[name="twitter:description"]', CEREMONY_DESCRIPTION],
    ].map(([selector, value]) => {
      const element = document.querySelector(selector!);
      const previous = element?.getAttribute("content");
      element?.setAttribute("content", value!);
      return { element, previous };
    });
    return () => {
      document.title = previousTitle;
      for (const { element, previous } of changes) {
        if (previous == null) element?.removeAttribute("content");
        else element?.setAttribute("content", previous);
      }
    };
  }, [location]);
  useEffect(() => {
    const path = location.split("?")[0]!.replace(/\/$/, "");
    if (path !== "/manifesto" && path !== "/security") return;
    const isSecurity = path === "/security";
    const title = isSecurity ? SECURITY_TITLE : MANIFESTO_TITLE;
    const description = isSecurity ? SECURITY_DESCRIPTION : MANIFESTO_DESCRIPTION;
    const article = isSecurity ? SECURITY_ARTICLE : MANIFESTO_ARTICLE;
    const articleId = `${isSecurity ? "security" : "manifesto"}-article-jsonld`;
    const previousTitle = document.title;
    document.title = title;
    const changes = [
      ['meta[name="description"]', description],
      ['meta[property="og:title"]', title],
      ['meta[property="og:description"]', description],
      ['meta[property="og:type"]', "article"],
      ['meta[name="twitter:title"]', title],
      ['meta[name="twitter:description"]', description],
    ].map(([selector, value]) => {
      const element = document.querySelector(selector!);
      const previous = element?.getAttribute("content");
      element?.setAttribute("content", value!);
      return { element, previous };
    });
    const script = document.createElement("script");
    script.id = `${articleId}-client`;
    script.type = "application/ld+json";
    // The initial prerender already contains the same structured data.
    if (!document.getElementById(articleId)) {
      script.textContent = JSON.stringify(article);
      document.head.appendChild(script);
    }
    return () => {
      document.title = previousTitle;
      for (const { element, previous } of changes) {
        if (previous == null) element?.removeAttribute("content");
        else element?.setAttribute("content", previous);
      }
      script.remove();
      document.getElementById(articleId)?.remove();
    };
  }, [location]);
  return null;
}
