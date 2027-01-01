import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { toHtml } from "../src/common/markdown.ts";
import "../src/hosts/node.ts";

// The renderer has its own tests in md2html/ (cargo test). These check the module that is in the repository.

test("articles from femtocms come out as they did there", () => {
  const { items: bodies } = JSON.parse(readFileSync(new URL("./fixtures/markdown-bodies.json", import.meta.url), "utf8")) as { items: { name: string; markdown: string; html: string }[] };
  assert.equal(bodies.length, 16);
  for (const { name, markdown, html } of bodies) assert.equal(toHtml(markdown).replaceAll(' loading="lazy"', ""), html, name);
});

test("check lists show as boxes that cannot be pressed", () => {
  assert.equal(
    toHtml("- [ ] Wash\n- [x] **Dye**\n  - [X] Twice").replace(/\n/g, ""),
    '<ul><li><input type="checkbox" disabled> Wash</li><li><input type="checkbox" disabled checked> <strong>Dye</strong><ul><li><input type="checkbox" disabled checked> Twice</li></ul></li></ul>',
  );
});

test("Japanese: emphasis next to brackets, and a bare URL ends where the sentence goes on", () => {
  assert.equal(toHtml("会場は**「体験工房」**です"), "<p>会場は<strong>「体験工房」</strong>です</p>\n");
  assert.equal(toHtml("https://example.com/です"), '<p><a href="https://example.com/">https://example.com/</a>です</p>\n');
});

test("what the documents promise: raw HTML is text, links run nothing, and tables keep their alignment", () => {
  const html = toHtml("# Title\n\nx <script>x</script> [a](javascript:alert(1)) ~~old~~\nnext\n\n![p](/files/file_x)\n\n| a | b |\n|---|--:|\n| 1 | 2 |\n\n> quote\n\n1. one\n\n---\n\nhttps://example.com");
  assert.ok(html.includes("&lt;script&gt;") && !/<script|javascript:/.test(html), html);
  for (const part of ["<h1>Title</h1>", "<del>old</del><br>", '<img src="/files/file_x" alt="p" loading="lazy">', '<td align="right">2</td>', "<blockquote>", "<ol>\n<li>one", "<hr>", '<a href="https://example.com">']) assert.ok(html.includes(part), part);
});

test("footnotes: numbered as the text refers to them, with links there and back, and two texts fit on one page", () => {
  const one = toHtml("定休日は水曜です[^祝]。\n\n[^祝]: 祝日は開けます。 <b>");
  const id = /<li id="fn-([0-9a-f]{8}-1)">/.exec(one)?.[1];
  assert.equal(one, `<p>定休日は水曜です<sup class="footnote-ref"><a href="#fn-${id}" id="fnref-${id}" role="doc-noteref">1</a></sup>。</p>\n<section class="footnotes" role="doc-endnotes">\n<ol>\n<li id="fn-${id}">\n<p>祝日は開けます。 &lt;b&gt; <a href="#fnref-${id}" role="doc-backlink">↩\ufe0e</a></p>\n</li>\n</ol>\n</section>\n`);
  assert.ok(!toHtml("別の文[^祝]\n\n[^祝]: 注").includes(id!));
});

test("ids on headings and hints come only when asked for, each by itself", () => {
  const text = "# 営業時間\n\n## Opening hours!\n\n## Opening hours\n\n> [!NOTE]\n> a\n\n[時間](#営業時間)";
  const [plain, both] = [toHtml(text), toHtml(text, ["alerts", "anchors"])];
  assert.ok(plain.startsWith("<h1>営業時間</h1>") && plain.includes("<blockquote>\n<p>[!NOTE]<br>a</p>"), plain);
  for (const part of ['<h1 id="営業時間">', '<h2 id="opening-hours">', '<h2 id="opening-hours-1">', '<blockquote role="note" class="markdown-alert markdown-alert-note">\n<p>a</p>', `<a href="#${encodeURIComponent("営業時間")}">`]) assert.ok(both.includes(part), both);
  assert.ok(!toHtml(text, ["anchors"]).includes("role") && !toHtml(text, ["alerts"]).includes(" id="));
  assert.equal(toHtml(text), plain, "nothing is kept from the call before");
});

test("addresses without https:// are links that end before Japanese text", () => {
  assert.equal(toHtml("詳しくはwww.example.comへ、質問はinfo@example.comまで"), '<p>詳しくは<a href="http://www.example.com">www.example.com</a>へ、質問は<a href="mailto:info@example.com">info@example.com</a>まで</p>\n');
  assert.equal(toHtml("りんご 5@100.50 と 3個@120円"), "<p>りんご 5@100.50 と 3個@120円</p>\n");
});

test("a link inside a link is only text, so the outer link stays whole", () => {
  assert.equal(toHtml("[write to <a@example.com> now](https://example.com/)"), '<p><a href="https://example.com/">write to a@example.com now</a></p>\n');
});

test("a mark counts the same wherever it stands, and so does everything the module replaces", () => {
  // The module looks at 16 characters at once, so each place within them is tried, and the ends of the text.
  for (const before of ["", "x", "日"]) {
    for (let count = 0; count < 40; count++) {
      const [left, right] = [before.repeat(count), "本".repeat(count % 19)];
      for (const [mark, html] of [["<", "&lt;"], ["&", "&amp;"], ['"', "&quot;"], ["'", "&#39;"], ["\0", "\ufffd"], ["\ud800", "\ufffd"], ["\udc00", "\ufffd"], ["🎉", "🎉"], ["`a`", "<code>a</code>"], ["\\*", "*"]] as const) {
        assert.equal(toHtml(left + mark + right), `<p>${left}${html}${right}</p>\n`);
      }
      if (count && before) assert.equal(toHtml(`${left}\r${left}\r\n${left}`), `<p>${left}<br>${left}<br>${left}</p>\n`);
    }
  }
});

test("a very long text comes out whole, and the next one too", () => {
  const long = "番頭<b>".repeat(1_000_000);
  assert.equal(toHtml(long), `<p>${"番頭&lt;b&gt;".repeat(1_000_000)}</p>\n`);
  assert.equal(toHtml("*a*"), "<p><em>a</em></p>\n");
});

test("text made to stall it does not", () => {
  // Each looks for something to the end of the text, again and again, or makes much out of little.
  const parts = ["http://a(", "http://a)", ">", "[", "*a ", "*a_ ", "http", "- ", "- a\n\n", "`a``b", "<a ", '<a b="', "<!--", "<?", "[a](", "[a](<b", '[a](b "', "[a](x", "[a][", "![[a](b)](c) ", "[a]: b\n", "a|\n|-|-|\n", "&#x", "[^a", "[^1]: ", "[^1](b \"", "> [^1]: ", "a@", "@", "a.a@", "a@a.", "www.", "ww", "www.a", "http://www.a@", "# a\n", "# a-1\n", "# [a](b) *c*\n", "> [!NOTE]\n> a\n\n", "> [!NOTE]\n>\n"];
  const texts = [...parts.map((part) => part.repeat(300_000 / part.length)), `[a]: /${"x".repeat(50_000)}\n\n${"[a]".repeat(50_000)}`, `|${"a|".repeat(1000)}\n|${"-|".repeat(1000)}\n${"|\n".repeat(50_000)}`, `${"- ".repeat(5000)}a${"\n".repeat(200_000)}`];
  for (const text of texts) {
    const started = performance.now();
    const html = toHtml(text, ["anchors", "alerts"]);
    assert.ok(performance.now() - started < 1000, text.slice(0, 30));
    assert.ok(html.length < 30 * text.length + 100, text.slice(0, 30));
  }
});
