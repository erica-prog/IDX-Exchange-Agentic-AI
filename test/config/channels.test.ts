import assert from "node:assert/strict";
import { test } from "node:test";

import { DEFAULT_WEB_URL, listingAsk, marketAsk, publicWebUrl, webHomeLink, webMarketLink, whatsappLink } from "../../src/config/channels.js";

test("IDX-EML-052 email links: WhatsApp opens the business chat with the question typed (at most 140 characters), and the web links open a home or a city's market on the configured site", () => {
  const ask = listingAsk({ address: "333 La Verne Avenue", city: "Long Beach", displayId: "1118375601" });
  assert.equal(ask, "Tell me about 333 La Verne Avenue, Long Beach (MLS# 1118375601)");
  assert.equal(whatsappLink(ask), `https://wa.me/12029148570?text=${encodeURIComponent(ask)}`);
  assert.equal(whatsappLink(marketAsk("Irvine")), "https://wa.me/12029148570?text=Give%20me%20the%20full%20analysis%20for%20Irvine");

  // Long text is cut at a word, never past WhatsApp's limit.
  const long = decodeURIComponent(whatsappLink(`Tell me about ${"Rancho Palos Verdes Drive ".repeat(10)}`).split("?text=")[1]!);
  assert.ok(long.length <= 140 && !long.endsWith(" ") && long.startsWith("Tell me about Rancho"));
  assert.equal(whatsappLink("   "), "https://wa.me/12029148570");

  assert.equal(webHomeLink("1118375601", "https://chat.example.com"), "https://chat.example.com/chat?home=1118375601");
  assert.equal(webMarketLink("Rancho Palos Verdes", "https://chat.example.com"), "https://chat.example.com/chat?market=Rancho+Palos+Verdes");

  // The site address: the deployed one by default, a plain origin when set, never a link with odd parts.
  assert.equal(publicWebUrl({}), DEFAULT_WEB_URL);
  assert.equal(publicWebUrl({ PUBLIC_WEB_URL: "http://localhost:8792/" }), "http://localhost:8792");
  for (const bad of ["javascript:alert(1)", "ftp://x.example", "https://u:p@x.example", "https://x.example/?next=evil", "not a url"]) {
    assert.equal(publicWebUrl({ PUBLIC_WEB_URL: bad }), DEFAULT_WEB_URL, bad);
  }
});
