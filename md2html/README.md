# md2html

Turns Markdown into HTML. Written in Rust without any library, compiled to `src/hosts/md2html.wasm`, which is in the repository: using, testing and deploying Obanto never needs Rust.

It reads [CommonMark 0.31.2](https://spec.commonmark.org/0.31.2/), the tables, check lists and `~~struck~~` of [GitHub](https://github.github.com/gfm/), its [footnotes](https://docs.github.com/en/get-started/writing-on-github/getting-started-with-writing-and-formatting-on-github/basic-writing-and-formatting-syntax#footnotes), and the [amendment](https://github.com/tats-u/markdown-cjk-friendly) that lets emphasis stand beside Chinese, Japanese and Korean text. What it writes differs from the examples there on purpose: raw HTML is text, links that run scripts are dropped, every line break is `<br>`, bare URLs, `www.` and mail addresses are links that stop at Japanese text, and images have `loading="lazy"`. The ids of footnotes begin with a number made from the text, so several texts can stand on one page, and what they are for is said in roles instead of words, which would need a language. On request only, headings get the ids GitHub gives them, and quotes that begin with `[!NOTE]` and the like a class (`Options` in `write.rs`).

| File | What it does |
|---|---|
| `blocks.rs` | takes a text apart into paragraphs, lists, tables and so on |
| `inline.rs`, `links.rs`, `html.rs` | take a paragraph apart into emphasis, links, code and raw HTML |
| `write.rs` | writes the HTML |
| `anchors.rs` | the ids of headings |
| `out.rs` | a text that is written to, with room behind it |
| `chars.rs`, `tables.rs` | what a character counts as; `scripts/md2html-tables.ts` writes the second |
| `wasm.rs` | the way in and out, for `src/common/markdown.ts` |

Three things keep it fast. Text goes in and out as UTF-16, as JavaScript holds it, because converting it took nearly as long as rendering. Every text has room for 16 characters behind it, so parts without any mark are passed over, and copied, 16 at a time, however short they are (`Set::seek`, `escape`). And the buffers are kept from one call to the next (`Writer`); only after a very long text does `src/common/markdown.ts` start with new ones. What stands behind the end of a text may be left from an earlier one: it may be looked at, but never decide anything. The time grows with the length of the text and no faster, whatever is in it: when you add something that looks ahead, make sure it does not look at the same part again and again.

After changing it:

```sh
cd md2html && rustup toolchain install && cargo test
cd .. && npm run md2html              # writes src/hosts/md2html.wasm
npm run md2html -- --check            # tells whether that file is what the source builds
```

`testdata/spec` has the examples of the CommonMark specification (by John MacFarlane, [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/)) and those of GitHub's version for tables, check lists and `~~` (same license). `testdata/cjk-friendly` has the test cases of markdown-cjk-friendly ([LICENSE](testdata/cjk-friendly/LICENSE)). `src/cjk_tests.rs` is from [femtocms](https://github.com/yjmtmtk/femtocms) ([LICENSE](LICENSE)). None of them is part of what is built.
