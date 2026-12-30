use crate::write::{write, Writer};

pub fn to_html(markdown: &str) -> String {
    String::from_utf16(&write::<false>(markdown.encode_utf16().collect())).unwrap()
}

/// The examples of the CommonMark specification and of GitHub's additions to it, all of them.
#[test]
fn specifications() {
    let mut count = 0;
    let mut wrong = Vec::new();
    for file in [include_str!("../testdata/spec/commonmark.txt"), include_str!("../testdata/spec/gfm.txt")] {
        let fence = "`".repeat(32);
        for example in file.split(&format!("{fence} example")).skip(1) {
            let example = example.split_once('\n').unwrap().1.split_once(&fence).unwrap().0.replace('→', "\t");
            let (markdown, html) = example.split_once("\n.\n").unwrap_or_else(|| ("", example.strip_prefix(".\n").unwrap()));
            let markdown = format!("{markdown}\n");
            let got = String::from_utf16(&write::<true>(markdown.encode_utf16().collect())).unwrap();
            count += 1;
            if got != html {
                wrong.push(format!("{markdown}\n--- expected\n{html}\n--- got\n{got}"));
            }
        }
    }
    assert!(wrong.is_empty(), "{} of {count} differ:\n{}", wrong.len(), wrong.join("\n==========\n"));
    assert_eq!(count, 652 + 12);
}

/// The buffers are kept from one text to the next, so what one leaves behind must never show in another.
#[test]
fn nothing_of_a_text_stays_for_the_next() {
    let mut kept = Writer::<false>::new();
    let mut render = |text: &[u16]| {
        kept.take_in(text.len())[..text.len()].copy_from_slice(text);
        kept.render();
        kept.out.view().to_vec()
    };
    let before = "*a[^1] [b](c \"d\") `e` ~~f~~ <g> &amp; https://h.example\n\n[i]: j\n\n| k | l |\n|--:|---|\n| m | n |\n\n[^1]: o\n\n".repeat(40);
    let before: Vec<u16> = before.encode_utf16().chain([0xd800, 13]).collect();
    for file in [include_str!("../testdata/spec/commonmark.txt"), include_str!("../testdata/spec/gfm.txt")] {
        for text in file.split("\n\n") {
            // Cut anywhere, a text ends in the middle of something.
            let text: Vec<u16> = text.encode_utf16().collect();
            for end in [text.len(), text.len() * 2 / 3, text.len() / 3] {
                render(&before);
                assert_eq!(render(&text[..end]), write::<false>(text[..end].to_vec()));
            }
        }
    }
}

#[test]
fn breaks_are_br_without_newline() {
    assert_eq!(to_html("a\nb"), "<p>a<br>b</p>\n");
    assert_eq!(to_html("a  \nb"), "<p>a<br>b</p>\n");
    assert_eq!(to_html("a\\\nb"), "<p>a<br>b</p>\n");
    assert_eq!(to_html("```\na\nb\n```"), "<pre><code>a\nb\n</code></pre>\n");
}

#[test]
fn tildes() {
    assert_eq!(to_html("10~20人、30~40人"), "<p>10~20人、30~40人</p>\n");
    assert_eq!(to_html("~~x~~"), "<p><del>x</del></p>\n");
    assert_eq!(to_html("~a **b**~"), "<p>~a <strong>b</strong>~</p>\n");
}

/// Without what tells the notes of one text from those of another: 8 digits, the same throughout.
fn notes(markdown: &str) -> String {
    let html = to_html(markdown);
    let Some(from) = html.find("fn-") else { return html };
    html.replace(&html[from + 3..from + 12], "")
}

#[test]
fn footnotes() {
    let link = |note: u32, id: &str| format!("<sup class=\"footnote-ref\"><a href=\"#fn-{note}\" id=\"fnref-{id}\" role=\"doc-noteref\">{note}</a></sup>");
    let back = |id: &str, nth: &str| format!(" <a href=\"#fnref-{id}\" role=\"doc-backlink\">\u{21a9}\u{fe0e}{nth}</a>");
    let section = |items: &str| format!("<section class=\"footnotes\" role=\"doc-endnotes\">\n<ol>\n{items}</ol>\n</section>\n");
    let item = |note: u32, content: &str| format!("<li id=\"fn-{note}\">\n{content}</li>\n");

    // Numbers go by where the text refers to them, whatever they are called and wherever they stand.
    let both = item(1, &format!("<p>あと{}</p>\n", back("1", ""))) + &item(2, &format!("<p>さき{}</p>\n", back("2", "")));
    assert_eq!(notes("[^注]: さき\n\n本文[^b]です[^注]。\n\n[^B]: あと"), format!("<p>本文{}です{}。</p>\n{}", link(1, "1"), link(2, "2"), section(&both)));

    // Several links lead to one, and it has several blocks.
    let one = item(1, &format!("<p>b</p>\n<ul>\n<li>c</li>\n</ul>\n<p>d{}{}</p>\n", back("1", ""), back("1-2", "<sup>2</sup>")));
    assert_eq!(notes("a[^1]![^1]\n\n[^1]: b\n\n    - c\n\n    d"), format!("<p>a{}!{}</p>\n{}", link(1, "1"), link(1, "1-2"), section(&one)));

    // The way back stands by itself behind what is no paragraph.
    let code = item(1, &format!("<pre><code>x\n</code></pre>\n<p>{}</p>\n", back("1", "")));
    assert_eq!(notes("[^1]\n\n[^1]: ```\n    x\n    ```"), format!("<p>{}</p>\n{}", link(1, "1"), section(&code)));

    // One that only another refers to comes too. One that nothing refers to does not.
    let two = item(1, &format!("<p>b{}{}</p>\n", link(2, "2"), back("1", ""))) + &item(2, &format!("<p>c{}</p>\n", back("2", "")));
    assert_eq!(notes("a[^1]\n\n[^1]: b[^2]\n[^2]: c\n[^3]: d"), format!("<p>a{}</p>\n{}", link(1, "1"), section(&two)));

    // Within a link there can be no other.
    let bare = item(1, "<p>b</p>\n");
    assert_eq!(notes("[a[^1]](/u)\n\n[^1]: b"), format!("<p><a href=\"/u\">a<sup class=\"footnote-ref\">1</sup></a></p>\n{}", section(&bare)));

    // Without a note of that name it is text, and with an address behind it a link.
    assert_eq!(to_html("a[^1] [^2](/u) `[^3]` \\[^3]\n\n[^3]: b"), "<p>a[^1] <a href=\"/u\">^2</a> <code>[^3]</code> [^3]</p>\n");
}

#[test]
fn footnotes_of_two_texts_do_not_meet() {
    let id = |text: &str| to_html(text).split_once("<li id=\"").unwrap().1.split_once('"').unwrap().0.to_string();
    assert_eq!(id("a[^1]\n\n[^1]: b"), id("a[^1]\n\n[^1]: b"));
    assert_ne!(id("a[^1]\n\n[^1]: b"), id("a[^1]\n\n[^1]: c"));
}

#[test]
fn check_lists() {
    assert_eq!(
        to_html("- [x] 済み\n- [ ] まだ"),
        "<ul>\n<li><input type=\"checkbox\" disabled checked> 済み</li>\n<li><input type=\"checkbox\" disabled> まだ</li>\n</ul>\n"
    );
    assert_eq!(to_html("[x] 済み"), "<p>[x] 済み</p>\n");
}

#[test]
fn bare_urls() {
    let link = |md: &str, before: &str, url: &str, after: &str| {
        assert_eq!(to_html(md), format!("<p>{before}<a href=\"{url}\">{url}</a>{after}</p>\n"), "{md:?}");
    };
    link("https://example.com/です", "", "https://example.com/", "です");
    link("詳しくはhttps://example.com/a_b_c?x=1、または", "詳しくは", "https://example.com/a_b_c?x=1", "、または");
    link("（https://example.com）", "（", "https://example.com", "）");
    link("(https://example.com/a(b)).", "(", "https://example.com/a(b)", ").");
    link("https://example.com/?a=1&b=2", "", "https://example.com/?a=1&amp;b=2", "");
    link("**https://example.com**", "<strong>", "https://example.com", "</strong>");
    link("https://example.com/~me/", "", "https://example.com/~me/", "");
    for text in ["https://です", "xhttps://example.com", "http", "https://", "info@example.com", "javascript:x"] {
        assert_eq!(to_html(text), format!("<p>{text}</p>\n"));
    }
    assert_eq!(to_html("[https://a.example](https://b.example)"), "<p><a href=\"https://b.example\">https://a.example</a></p>\n");
    assert_eq!(to_html("[https://a.example](javascript:x)"), "<p>https://a.example</p>\n");
    assert_eq!(to_html("`https://a.example`"), "<p><code>https://a.example</code></p>\n");
    assert_eq!(to_html("```\nhttps://a.example\n```"), "<pre><code>https://a.example\n</code></pre>\n");
    assert_eq!(to_html("<https://a.example>"), "<p><a href=\"https://a.example\">https://a.example</a></p>\n");
}

#[test]
fn email_autolink_gets_mailto_once() {
    assert_eq!(
        to_html("<foo@bar.example>"),
        "<p><a href=\"mailto:foo@bar.example\">foo@bar.example</a></p>\n"
    );
    let html = to_html("[x](mailto:a@b.c)");
    assert!(html.contains("href=\"mailto:a@b.c\""), "{html}");
    assert!(!html.contains("mailto:mailto:"), "{html}");
}

#[test]
fn unsafe_links_and_images() {
    assert_eq!(to_html("[x](javascript:alert(1))"), "<p>x</p>\n");
    assert_eq!(to_html("![a <b](javascript:x)"), "<p>a &lt;b</p>\n");
    assert_eq!(to_html("[x](javascript&colon;alert(1))"), "<p>x</p>\n");
}

#[test]
fn no_link_inside_a_link() {
    assert_eq!(to_html("[a <b@c.d> e](https://x.example)"), "<p><a href=\"https://x.example\">a b@c.d e</a></p>\n");
    // The outer one is not written, so the inner one may be.
    assert_eq!(to_html("[<b@c.d>](javascript:x)"), "<p><a href=\"mailto:b@c.d\">b@c.d</a></p>\n");
}

#[test]
fn raw_html_is_text() {
    assert_eq!(to_html("<b>x</b>"), "<p>&lt;b&gt;x&lt;/b&gt;</p>\n");
    assert!(!to_html("<div>x</div>").contains("<div"));
}

#[test]
fn table_shape() {
    assert_eq!(
        to_html("| a | b |\n|:-|-:|\n| 1 | 2 |"),
        "<table>\n<thead>\n<tr>\n<th align=\"left\">a</th>\n<th align=\"right\">b</th>\n</tr>\n</thead>\n<tbody><tr>\n<td align=\"left\">1</td>\n<td align=\"right\">2</td>\n</tr>\n</tbody></table>\n"
    );
    assert_eq!(
        to_html("| a | b |\n|---|---|"),
        "<table>\n<thead>\n<tr>\n<th>a</th>\n<th>b</th>\n</tr>\n</thead>\n</table>\n"
    );
}

#[test]
fn code_blocks_keep_their_text() {
    assert_eq!(to_html("```\n```"), "<pre><code></code></pre>\n");
    assert_eq!(to_html("~~~\n~~~"), "<pre><code></code></pre>\n");
    assert_eq!(to_html("```js\n```"), "<pre><code class=\"language-js\"></code></pre>\n");
    assert_eq!(to_html("```\n\n```"), "<pre><code>\n</code></pre>\n");
    assert_eq!(to_html("```\na\n\n```"), "<pre><code>a\n\n</code></pre>\n");
    assert_eq!(to_html("    a\n"), "<pre><code>a\n</code></pre>\n");
    assert_eq!(to_html("    a\n    b"), "<pre><code>a\nb\n</code></pre>\n");
    assert_eq!(to_html("```\na"), "<pre><code>a\n</code></pre>\n");
}

#[test]
fn image_alt_keeps_single_tildes() {
    assert_eq!(to_html("![~a~](x)"), "<p><img src=\"x\" alt=\"~a~\" loading=\"lazy\"></p>\n");
    assert_eq!(to_html("![~~a~~](x)"), "<p><img src=\"x\" alt=\"a\" loading=\"lazy\"></p>\n");
}

#[test]
fn image_alt_plain_text_and_entities() {
    assert_eq!(
        to_html("![a **b**](/x.png \"t\")"),
        "<p><img src=\"/x.png\" alt=\"a b\" title=\"t\" loading=\"lazy\"></p>\n"
    );
    assert_eq!(to_html("&copy;"), "<p>©</p>\n");
    assert_eq!(to_html(""), "");
}

#[test]
fn what_stands_before_a_text_does_not_count() {
    // The `>` is no neighbour of the `*`, nor is whatever the line was copied behind.
    assert_eq!(to_html(">*(a)*b"), "<blockquote>\n<p>*(a)*b</p>\n</blockquote>\n");
    assert_eq!(to_html(">*(a)* b"), "<blockquote>\n<p><em>(a)</em> b</p>\n</blockquote>\n");
    assert_eq!(to_html("*#*\n y"), "<p><em>#</em><br>y</p>\n");
}

#[test]
fn a_table_right_below_a_line() {
    let table = to_html("| a | b |\n|---|---|\n| 1 | 2 |");
    assert_eq!(to_html("Prices:\n| a | b |\n|---|---|\n| 1 | 2 |"), format!("<p>Prices:</p>\n{table}"));
}

#[test]
fn an_empty_box() {
    let list = "<ul>\n<li><input type=\"checkbox\" disabled> </li>\n</ul>\n";
    for markdown in ["- [ ]", "- [ ] ", "- [ ]\n"] {
        assert_eq!(to_html(markdown), list, "{markdown:?}");
    }
    assert_eq!(to_html("- [ ]x"), "<ul>\n<li>[ ]x</li>\n</ul>\n");
}

#[test]
fn a_rule_right_below_a_definition() {
    assert_eq!(to_html("[a]: /b\n---\n[a]"), "<hr>\n<p><a href=\"/b\">a</a></p>\n");
}
