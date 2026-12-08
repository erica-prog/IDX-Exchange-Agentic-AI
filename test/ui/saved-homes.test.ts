// Issues-2 S1 (docs/plans/issues-2-parity-plan.md, D170, AC-S1): a saved home keeps its card's first MLS photo,
// only as an https link; entries saved before the photo existed still load; a bad link drops the entry's photo check.
import assert from "node:assert/strict";
import { test } from "node:test";

import { loadSaved, SAVED_KEY, storeSaved, toSaved } from "../../web/src/saved.js";
import type { Home } from "../../web/src/types.js";

const home = (extra: Partial<Home> = {}): Home => ({ id: "1118294602", name: "320 Bronze", city: "Irvine", askingPrice: 1_790_000, beds: 3, baths: 2.5, sqft: 2_064, description: "", priceLabel: "asking price", kind: "condo", ...extra });
const memory = () => {
  const values = new Map<string, string>();
  return { getItem: (k: string) => values.get(k) ?? null, setItem: (k: string, v: string) => void values.set(k, v) };
};

test("IDX-UI-061 AC-S1: saving keeps the card's https photo and drops any other link; an entry saved before D170 still loads; a stored non-https photo is rejected", () => {
  const day = new Date(2026, 11, 3, 18);
  assert.equal(toSaved(home({ photoUrl: "https://photos.example/a.jpg" }), day).photo, "https://photos.example/a.jpg");
  for (const bad of ["http://photos.example/a.jpg", "javascript:alert(1)", "https://photos.example/a b.jpg", `https://x/${"a".repeat(2050)}`]) {
    assert.equal(toSaved(home({ photoUrl: bad }), day).photo, undefined, bad);
  }
  assert.equal("photo" in toSaved(home(), day), false);
  const storage = memory();
  const withPhoto = toSaved(home({ photoUrl: "https://photos.example/a.jpg" }), day);
  const { photo: _none, ...older } = toSaved(home({ id: "2", name: "19 Rippling" }), day);
  storeSaved(storage, [withPhoto, older]);
  assert.deepEqual(loadSaved(storage), [withPhoto, older]);
  storage.setItem(SAVED_KEY, JSON.stringify([{ ...withPhoto, photo: "javascript:alert(1)" }, older]));
  assert.deepEqual(loadSaved(storage), [older], "a tampered photo link is not drawn");
});
