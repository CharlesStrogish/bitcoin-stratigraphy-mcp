#!/usr/bin/env node
/**
 * Manual post-deploy Bing / IndexNow ping helper.
 * NOT invoked during builds or automated tests.
 *
 * Usage:
 *   node scripts/ping-indexnow.mjs
 *   node scripts/ping-indexnow.mjs https://bitcoinstratigraphy.com/blog/stopping-rag-memory-prompt-injection-owasp-asi01-asi06/
 */
const HOST = "bitcoinstratigraphy.com";
const KEY = "c55627a45db651ac95e9348a89e65ddb";
const KEY_LOCATION = `https://${HOST}/${KEY}.txt`;
const ENDPOINT = "https://api.indexnow.org/indexnow";

const DEFAULT_URLS = [
  `https://${HOST}/`,
  `https://${HOST}/blog/`,
  `https://${HOST}/blog/post-quantum-ai-agent-receipts-fips-205-shrincs-x402/`,
  `https://${HOST}/security`,
  `https://${HOST}/docs`,
  `https://${HOST}/enterprise-routing`,
  `https://${HOST}/static/verify.html`,
];

const cliUrls = process.argv.slice(2).filter((arg) => arg.startsWith("https://"));
const urlList = cliUrls.length > 0 ? cliUrls : DEFAULT_URLS;

const payload = {
  host: HOST,
  key: KEY,
  keyLocation: KEY_LOCATION,
  urlList,
};

const response = await fetch(ENDPOINT, {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify(payload),
  signal: AbortSignal.timeout(15000),
});

const text = await response.text().catch(() => "");
console.log(
  JSON.stringify(
    {
      endpoint: ENDPOINT,
      status: response.status,
      ok: response.ok,
      keyLocation: KEY_LOCATION,
      urlCount: urlList.length,
      urlList,
      body: text,
    },
    null,
    2,
  ),
);

if (!response.ok) {
  process.exitCode = 1;
}
