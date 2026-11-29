// Checks that the three pages are pulled out of "Agents Response" correctly,
// including after Airtable's rich text field has altered the text.
// The "mangled" samples below are real output read back from Airtable.

import assert from "node:assert/strict";
import test from "node:test";
import { ConceptError, repairRichText, splitConcepts } from "../src/concepts";

const wrap = (pages: string[]) =>
  "Directions: a, b, c.\n\n" +
  pages.map((p, i) => `===== CONCEPT ${i + 1} START =====\n${p}\n===== CONCEPT ${i + 1} END =====`).join("\n\n") +
  "\n\nFACT CHECK: none.";

test("plain pages are returned as they are", () => {
  const result = splitConcepts(wrap(["<html><body>one</body></html>", "<html>two</html>", "<html>three</html>"]));
  assert.equal(result.pages[0], "<html><body>one</body></html>");
  assert.equal(result.pages[2], "<html>three</html>");
  assert.equal(result.repaired, false);
});

test("pages inside a code block are used untouched", () => {
  const page = "<style>\n/* reset */\n* { margin: 0; }\n.a_b { }\n</style>\n<p>**f** _g_</p>";
  const result = splitConcepts(wrap(["```html\n" + page + "\n```", "```\n" + page + "\n```", page]));
  assert.equal(result.pages[0], page);
  assert.equal(result.pages[1], page);
});

test("rich text damage is repaired", () => {
  const mangled = [
    "<style>",
    "/_ reset _/",
    "_, _::before { margin: 0; }",
    "- { box-sizing: border-box; }",
    ".top\\_bar { color: red; }",
    ".a > \\* { b: c }",
    '#hero { background: url("https://a.com/my_img_file.png"); }',
    "</style>",
    '<div class="top\\_bar">Hi</div>',
  ].join("\n");
  const fixed = repairRichText(mangled);
  assert.match(fixed, /\/\* reset \*\//);
  assert.match(fixed, /^\*, \*::before \{ margin: 0; \}$/m);
  assert.match(fixed, /^\* \{ box-sizing: border-box; \}$/m);
  assert.match(fixed, /^\.top_bar \{ color: red; \}$/m);
  assert.match(fixed, /^\.a > \* \{ b: c \}$/m);
  assert.match(fixed, /my_img_file\.png/);
  assert.match(fixed, /class="top_bar"/);

  const result = splitConcepts(wrap([mangled, "<p>b</p>", "<p>c</p>"]));
  assert.equal(result.repaired, true);
});

test("missing pieces give a clear message", () => {
  assert.throws(() => splitConcepts(""), ConceptError);
  assert.throws(() => splitConcepts("===== CONCEPT 1 START =====\n<p>a</p>\n===== CONCEPT 1 END ====="), /CONCEPT 2 START/);
  assert.throws(() => splitConcepts(wrap(["just words", "<p>b</p>", "<p>c</p>"])), /Concept 1 does not contain/);
});
