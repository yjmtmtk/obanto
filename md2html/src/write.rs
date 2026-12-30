//! Writes the HTML. Raw HTML comes out as text, links and images keep only harmless addresses, and every line break is
//! `<br>`, as people who do not know Markdown expect.

use crate::anchors::{anchor, Anchors};
use crate::blocks::{next_cell, Align, Block, Document, Kind, Reader};
use crate::chars::*;
use crate::inline::{Emphasis, Inline, Token, SPECIAL};
use crate::out::{sixteen, Out, Word};

/// What references may add to a text, and empty cells to its tables, if the text itself is not longer.
const ROOM: usize = 100_000;

/// With `STANDARD`, as the examples of the specifications have it. The tests compare with them.
#[cfg(test)]
pub fn write<const STANDARD: bool>(text: Vec<u16>) -> Vec<u16> {
    let mut writer = Writer::<STANDARD>::new();
    writer.take_in(text.len())[..text.len()].copy_from_slice(&text);
    writer.render();
    writer.out.view().to_vec()
}

/// Whether something among these has to be repaired, and whether two `w` stand side by side at an even place, as they do
/// in every `www`.
#[cfg(target_feature = "simd128")]
#[inline(always)]
fn glance(chars: &[u16; 16]) -> (bool, bool) {
    use std::arch::wasm32::*;
    // SAFETY: there are 16 characters.
    let (a, b) = unsafe { (v128_load(chars.as_ptr().cast()), v128_load(chars.as_ptr().add(8).cast())) };
    let rare = |x| {
        let half = u16x8_eq(v128_and(x, u16x8_splat(0xf800)), u16x8_splat(0xd800));
        v128_or(half, v128_or(u16x8_eq(x, u16x8_splat(0)), u16x8_eq(x, u16x8_splat(13))))
    };
    let double = |x| u32x4_eq(x, u32x4_splat(0x0077_0077));
    (v128_any_true(v128_or(rare(a), rare(b))), v128_any_true(v128_or(double(a), double(b))))
}
#[cfg(not(target_feature = "simd128"))]
fn glance(chars: &[u16; 16]) -> (bool, bool) {
    let w = b'w' as u16;
    (chars.iter().any(|&c| c == 0 || c == 13 || c & 0xf800 == 0xd800), chars.chunks(2).any(|two| two == [w, w]))
}

/// Replaces what is no character: 0, which the reader takes for the end, and halves of a pair. A `\r` alone ends a line.
/// Tells whether `ww` stands anywhere, since only then can there be an address that begins with `www.`. It may say so when
/// there is none.
fn repair(o: &mut Out) -> bool {
    let n = o.at;
    let mut i = 0;
    let mut www = false;
    while i < n {
        // Sixteen at once are looked at together, since there is hardly ever anything to do.
        let (rare, double) = glance(sixteen(&o.buf, i));
        www |= double;
        if !rare {
            i += 16;
            continue;
        }
        let stop = n.min(i + 16);
        let text = &mut o.buf[..n];
        while i < stop {
            let c = text[i];
            if c == 0 {
                text[i] = REPLACEMENT;
            } else if c == 13 {
                if at(text, i + 1) != LF {
                    text[i] = LF
                }
            } else if c & 0xf800 == 0xd800 {
                let paired = if is_high(c) { is_low(at(text, i + 1)) } else { i > 0 && is_high(text[i - 1]) };
                if !paired {
                    text[i] = REPLACEMENT
                }
            }
            i += 1;
        }
    }
    www
}

/// Everything a call needs, kept for the next one.
pub struct Writer<const STANDARD: bool> {
    reader: Reader,
    inline: Inline,
    pub out: Out,
    scratch: Out,
    /// Text not written yet. It comes in pieces, cut wherever a character might have meant something, and an address may
    /// lie across them. Also what an address is put together in.
    pending: Out,
    /// What references may still add, and how many empty cells tables may still get.
    links: usize,
    cells: usize,
    /// The footnotes the text refers to, in the order of their numbers, and how many links lead to each.
    notes: Vec<(usize, usize)>,
    /// Stands in the ids of the footnotes. It comes from the text, so that several texts fit on one page.
    salt: u32,
    /// The paragraph that ends with the way back from a footnote, 0 for none, and the number of that footnote.
    back: (usize, usize),
    pub options: Options,
    anchors: Anchors,
}

/// What a page asks for besides. Without it, headings have no id, and `> [!NOTE]` is a quote like any other.
#[derive(Clone, Copy, Default)]
pub struct Options {
    pub anchors: bool,
    pub alerts: bool,
}

/// How GitHub marks a quote that is a hint, and what stands in the class of one.
const ALERTS: [(&str, &Word); 5] =
    [("[!note]", w!("note")), ("[!tip]", w!("tip")), ("[!important]", w!("important")), ("[!warning]", w!("warning")), ("[!caution]", w!("caution"))];

/// What tells the footnotes of one text from those of another (FNV-1a).
#[cold]
fn salt(text: &[u16]) -> u32 {
    text.iter().fold(0x811c9dc5, |hash, &c| (hash ^ c as u32).wrapping_mul(0x01000193))
}

/// Writes the name of a footnote, or with `link` of the link in the text that leads to it, the first, second and so on.
#[cold]
fn put_name(out: &mut Out, salt: u32, number: usize, link: usize) {
    out.put_rare(if link > 0 { w!("fnref-") } else { w!("fn-") });
    for i in (0..8).rev() {
        out.push(b"0123456789abcdef"[(salt >> (i * 4)) as usize & 15] as u16);
    }
    out.push(b'-' as u16);
    put_number(out, number);
    if link > 1 {
        out.push(b'-' as u16);
        put_number(out, link);
    }
}

/// Writes the number that refers to a footnote. It gets one, `size`, when it is met for the first time.
#[cold]
fn put_reference(out: &mut Out, size: &mut usize, notes: &mut Vec<(usize, usize)>, note: usize, salt: u32, linked: bool) {
    if *size == 0 {
        notes.push((note, 0));
        *size = notes.len();
    }
    let number = *size;
    out.put_rare(w!("<sup class=\"footnote-ref\">"));
    // Within a link a browser would end the outer one here, so there it is only the number.
    if linked {
        put_number(out, number);
    } else {
        let links = &mut notes[number - 1].1;
        *links += 1;
        out.put_rare(w!("<a href=\"#"));
        put_name(out, salt, number, 0);
        out.put_rare(w!("\" id=\""));
        put_name(out, salt, number, *links);
        out.put_rare(w!("\" role=\"doc-noteref\">"));
        put_number(out, number);
        out.put_rare(w!("</a>"));
    }
    out.put_rare(w!("</sup>"));
}

fn put_number(out: &mut Out, number: usize) {
    if number > 9 {
        put_number(out, number / 10);
    }
    out.push(b'0' as u16 + (number % 10) as u16);
}

/// Writes what a run opens or closes, with the names for `em`, `strong` and `del`.
fn put_chain(out: &mut Out, chain: &[(Option<Emphasis>, usize)], mut entry: usize, [em, strong, del]: [&Word; 3]) {
    while let (Some(emphasis), next) = chain[entry] {
        out.put(match emphasis {
            Emphasis::Em => em,
            Emphasis::Strong => strong,
            Emphasis::Del => del,
        });
        entry = next;
    }
}

/// Writes text, also inside an attribute. It looks for marks in what it copies while copying. `all` has at least sixteen
/// characters behind `to`.
fn escape<const STANDARD: bool>(all: &[u16], mut from: usize, to: usize, out: &mut Out) {
    if from >= to {
        return;
    }
    out.room(to - from);
    while from < to {
        let v = sixteen(all, from);
        out.store(out.at, v);
        let left = to - from;
        let found = ESCAPED.hits(v);
        let clean = if found == 0 { 16 } else { found.trailing_zeros() as usize };
        if clean >= left {
            out.at += left;
            return;
        }
        out.at += clean;
        from += clean;
        if clean < 16 {
            put_escaped::<STANDARD>(all[from], out);
            from += 1;
            out.room(to - from);
        }
    }
}

const ESCAPED: Set = Set::of("&<>\"'");

fn put_escaped<const STANDARD: bool>(c: u16, out: &mut Out) {
    match c as u8 {
        b'&' => out.put(w!("&amp;")),
        b'<' => out.put(w!("&lt;")),
        b'>' => out.put(w!("&gt;")),
        b'"' => out.put(w!("&quot;")),
        _ if STANDARD => out.put(w!("'")),
        _ => out.put(w!("&#39;")),
    }
}

/// What an entity stands for, 0 for nothing.
fn put_character<const STANDARD: bool>(code: u32, out: &mut Out) {
    if code == 0 {
        return;
    }
    if code < 128 && ESCAPED.has(code as u16) {
        put_escaped::<STANDARD>(code as u16, out)
    } else {
        push_code(out, code)
    }
}

/// Whether an address is relative or has one of the harmless schemes. Browsers skip spaces and control characters in it
/// (`java\tscript:`), so this does too.
fn is_safe(url: &[u16]) -> bool {
    let mut scheme = [0u8; 8];
    let mut length = 0;
    for &c in url.iter().filter(|&&c| c > 32 && !(0x7f..=0x9f).contains(&c)) {
        match c {
            0x3a => return length == 0 || (length <= 8 && matches!(&scheme[..length], b"http" | b"https" | b"mailto" | b"tel")),
            _ if is_letter(c) || (length > 0 && (is_digit(c) || matches!(c, 0x2b | 0x2d | 0x2e))) => {
                if length < 8 {
                    scheme[length] = if is_letter(c) { c as u8 | 32 } else { c as u8 };
                }
                length += 1;
            }
            _ => return true,
        }
    }
    true
}

/// Writes an address into an attribute. What is encoded already stays as it is.
fn write_address<const STANDARD: bool>(url: &[u16], out: &mut Out) {
    const KEPT: Set = Set::of("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789;,/?:@=+$-_.!~*()#%");
    let mut i = 0;
    while i < url.len() {
        let c = url[i];
        i += 1;
        if KEPT.has(c) {
            out.push(c);
        } else if c == b'&' as u16 || c == b'\'' as u16 {
            put_escaped::<STANDARD>(c, out);
        } else {
            let code = code_at(url, i - 1);
            i += (code > 0xffff) as usize;
            for byte in char::from_u32(code).unwrap_or(char::REPLACEMENT_CHARACTER).encode_utf8(&mut [0; 4]).bytes() {
                let digit = |n: u8| b"0123456789ABCDEF"[n as usize] as u16;
                out.push(b'%' as u16);
                out.push(digit(byte >> 4));
                out.push(digit(byte & 15));
            }
        }
    }
}

fn write_title<const STANDARD: bool>(text: &[u16], title: Span, scratch: &mut Out, out: &mut Out) {
    if title.1 > title.0 {
        scratch.at = 0;
        resolve(text, title, scratch);
        out.put(w!(" title=\""));
        escape::<STANDARD>(&scratch.buf, 0, scratch.at, out);
        out.put(w!("\""));
    }
}

/// Writes text with a link for each address in it that has no marks around it.
#[inline(never)]
fn write_linked(all: &[u16], from: usize, to: usize, out: &mut Out) {
    const BEGINS: [&str; 3] = ["http", "www.", "@"];
    let text = &all[..to];
    // Where each of them stands next.
    let mut next = BEGINS.map(|begins| find(text, from, begins).unwrap_or(to));
    let mut last = from;
    loop {
        let which = (0..3).min_by_key(|&i| next[i]).unwrap();
        let found = next[which];
        if found == to {
            break;
        }
        // What stands within the last one is part of it.
        let link = match which {
            _ if found < last => None,
            0 => web(text, last, found).map(|end| (found, end, w!("<a href=\""))),
            1 => www(text, last, found).map(|end| (found, end, w!("<a href=\"http://"))),
            _ => mail(text, last, found).map(|(from, end)| (from, end, w!("<a href=\"mailto:"))),
        };
        if let Some((from, end, begin)) = link {
            escape::<false>(all, last, from, out);
            out.put(begin);
            write_address::<false>(&text[from..end], out);
            out.put(w!("\">"));
            escape::<false>(all, from, end, out);
            out.put(w!("</a>"));
            last = end;
        }
        next[which] = find(text, last.max(found + 1), BEGINS[which]).unwrap_or(to);
    }
    escape::<false>(all, last, to, out);
}

/// Where the address with a scheme ends that begins at `found`, if one does. What stands before `last` does not count.
#[inline(never)]
fn web(text: &[u16], last: usize, found: usize) -> Option<usize> {
    let host = found + if at(text, found + 4) == b's' as u16 { 8 } else { 7 };
    let within = found > last && is_alphanumeric(text[found - 1]);
    (!within && starts_with(text, host - 3, "://") && is_alphanumeric(at(text, host))).then(|| bare_end(text, host))
}

/// The same without a scheme, as in `www.example.com`.
#[inline(never)]
fn www(text: &[u16], last: usize, found: usize) -> Option<usize> {
    const PART: Set = Set::of(".-_/:@");
    let within = found > last && (is_alphanumeric(text[found - 1]) || PART.has(text[found - 1]));
    (!within && is_alphanumeric(at(text, found + 4))).then(|| bare_end(text, found + 4))
}

/// Where an address for mail begins and ends that has its `@` at `found`.
#[inline(never)]
fn mail(text: &[u16], last: usize, found: usize) -> Option<Span> {
    const LOCAL: Set = Set::of(".-_+");
    const HOST: Set = Set::of("-_");
    let mut from = found;
    while from > last && (is_alphanumeric(text[from - 1]) || LOCAL.has(text[from - 1])) {
        from -= 1;
    }
    // After `//` it is part of an address with another scheme.
    if from == found || (from >= last + 2 && text[from - 2..from] == [b'/' as u16; 2]) {
        return None;
    }
    let mut end = found + 1;
    let mut dots = 0;
    loop {
        let c = at(text, end);
        if c == b'.' as u16 && end > found + 1 && is_alphanumeric(at(text, end + 1)) {
            dots += 1;
        } else if !is_alphanumeric(c) && !HOST.has(c) {
            break;
        }
        end += 1;
    }
    // `5@100.50` is a price.
    (dots > 0 && is_letter(text[end - 1])).then_some((from, end))
}

/// Where such an address ends: before anything but printable ASCII, so Japanese text right after it stays text, before a
/// bracket that was opened outside it, and before what ends a sentence.
fn bare_end(text: &[u16], host: usize) -> usize {
    const NEVER: Set = Set::of("\"'<>`\\^{}|");
    const NOT_LAST: Set = Set::of(".,:;!?*_~([");
    let (mut round, mut square) = (0, 0);
    let mut end = host;
    while (33..127).contains(&at(text, end)) && !NEVER.has(text[end]) {
        match text[end] as u8 {
            b'(' => round += 1,
            b'[' => square += 1,
            b')' if round == 0 => break,
            b']' if square == 0 => break,
            b')' => round -= 1,
            b']' => square -= 1,
            _ => {}
        }
        end += 1;
    }
    while NOT_LAST.has(text[end - 1]) {
        end -= 1;
    }
    end
}

impl<const STANDARD: bool> Writer<STANDARD> {
    pub fn new() -> Self {
        Writer {
            reader: Reader::new(),
            inline: Inline::default(),
            out: Out::default(),
            scratch: Out::default(),
            pending: Out::default(),
            links: 0,
            cells: 0,
            notes: Vec::new(),
            salt: 0,
            back: (0, 0),
            options: Options::default(),
            anchors: Anchors::new(),
        }
    }

    /// Where the text goes before `render`.
    pub fn take_in(&mut self, length: usize) -> &mut [u16] {
        let text = &mut self.reader.document.text;
        text.at = 0;
        text.room(length);
        text.at = length;
        &mut text.buf
    }

    /// Leaves the HTML in `out`.
    pub fn render(&mut self) {
        let text = &mut self.reader.document.text;
        self.inline.www = repair(text);
        self.links = text.at.max(ROOM);
        self.cells = self.links;
        self.out.at = 0;
        let length = text.at;
        self.reader.parse();
        self.notes.clear();
        if !self.reader.document.notes.is_empty() {
            self.salt = salt(&self.reader.document.text.buf[..length]);
        }
        if self.options.alerts {
            self.alerts();
        }
        self.anchors.clear();
        self.kids(0, false);
        if !self.notes.is_empty() {
            self.footnotes();
        }
    }

    #[inline(always)]
    fn put(&mut self, word: &Word) {
        self.out.put(word);
    }

    fn line(&mut self) {
        if STANDARD && self.out.view().last().is_some_and(|&c| c != LF) {
            self.out.push(LF);
        }
    }

    /// Finds the quotes that are hints: `[!NOTE]` stands alone in their first line, and something follows. As on GitHub,
    /// only those that stand in nothing else.
    #[cold]
    fn alerts(&mut self) {
        let Document { text, blocks, .. } = &mut self.reader.document;
        let mut quote = blocks[0].first_kid;
        while quote != 0 {
            let first = blocks[quote].first_kid;
            if blocks[quote].kind == Kind::Quote && first != 0 && blocks[first].kind == Kind::Paragraph {
                let (from, to) = blocks[first].text;
                let text = &text.buf[..to];
                let same =
                    |mark: &str| mark.bytes().enumerate().all(|(i, c)| at(text, from + i) == c as u16 || at(text, from + i) == c.to_ascii_uppercase() as u16);
                if let Some(alert) = ALERTS.iter().position(|(mark, _)| same(mark)) {
                    let end = past_blanks(text, from + ALERTS[alert].0.len());
                    if end < to && text[end] == LF {
                        blocks[quote].mark = alert as u16 + 1;
                        blocks[first].text.0 = past_blanks(text, end + 1);
                    } else if end == to && blocks[first].next != 0 {
                        blocks[quote].mark = alert as u16 + 1;
                        blocks[first].kind = Kind::Definitions;
                    }
                }
            }
            quote = blocks[quote].next;
        }
    }

    // ---------- blocks ----------

    fn kids(&mut self, of: usize, tight: bool) {
        let mut kid = self.reader.document.blocks[of].first_kid;
        while kid != 0 {
            self.block(kid, tight);
            kid = self.reader.document.blocks[kid].next;
        }
    }

    fn block(&mut self, i: usize, tight: bool) {
        let Block { kind, text, size, mark, info, loose, .. } = self.reader.document.blocks[i];
        match kind {
            Kind::Document | Kind::Item | Kind::Definitions | Kind::Note => {}
            Kind::Paragraph if tight => {
                self.check(i);
                self.inline(text);
            }
            Kind::Paragraph => {
                self.line();
                self.put(w!("<p>"));
                self.check(i);
                self.inline(text);
                if self.back.0 == i {
                    self.way_back();
                }
                self.put(w!("</p>\n"));
            }
            Kind::Heading => {
                self.line();
                let level = b'0' as u16 + size as u16;
                self.put(w!("<h"));
                self.out.push(level);
                if self.options.anchors {
                    self.anchor(text);
                }
                self.put(w!(">"));
                self.inline(text);
                self.put(w!("</h"));
                self.out.push(level);
                self.put(w!(">\n"));
            }
            Kind::Rule => {
                self.line();
                self.put(if STANDARD { w!("<hr />\n") } else { w!("<hr>\n") });
            }
            Kind::Quote => {
                self.line();
                if mark == 0 {
                    self.put(w!("<blockquote>\n"));
                } else {
                    // `role` says what it is without a word, which would need a language.
                    self.out.put_rare(w!("<blockquote role=\"note\""));
                    self.out.put_rare(w!(" class=\"markdown-alert markdown-alert-"));
                    self.out.put_rare(ALERTS[mark as usize - 1].1);
                    self.out.put_rare(w!("\">\n"));
                }
                self.kids(i, false);
                self.put(w!("</blockquote>\n"));
            }
            Kind::List => self.list(i, mark, size, loose),
            Kind::Fenced | Kind::Indented => {
                self.line();
                self.put(w!("<pre><code"));
                self.scratch.at = 0;
                resolve(&self.reader.document.text.buf, info, &mut self.scratch);
                let language = self.scratch.view();
                let end = language.iter().position(|&c| is_space(c)).unwrap_or(language.len());
                if end > 0 {
                    self.put(w!(" class=\"language-"));
                    escape::<STANDARD>(&self.scratch.buf, 0, end, &mut self.out);
                    self.put(w!("\""));
                }
                self.put(w!(">"));
                self.lines(i);
                self.put(w!("</code></pre>\n"));
            }
            Kind::Html => {
                self.line();
                self.lines(i);
            }
            Kind::Table => {
                self.line();
                self.table(text, info);
            }
        }
    }

    /// Writes the text of a block as it is, with the end of its last line.
    fn lines(&mut self, i: usize) {
        let block = &self.reader.document.blocks[i];
        let text = &self.reader.document.text.buf;
        if STANDARD && block.kind == Kind::Html {
            self.out.add(text, block.text.0, block.text.1);
        } else {
            escape::<STANDARD>(text, block.text.0, block.text.1, &mut self.out);
        }
        if block.begun() {
            self.out.push(LF);
        }
    }

    fn list(&mut self, i: usize, mark: u16, first: usize, loose: bool) {
        let numbered = mark == b'.' as u16 || mark == b')' as u16;
        self.line();
        self.put(if numbered { w!("<ol") } else { w!("<ul") });
        if first != 1 {
            self.put(w!(" start=\""));
            put_number(&mut self.out, first);
            self.put(w!("\""));
        }
        self.put(w!(">\n"));
        let mut item = self.reader.document.blocks[i].first_kid;
        while item != 0 {
            self.put(w!("<li>"));
            self.kids(item, !loose);
            self.put(w!("</li>\n"));
            item = self.reader.document.blocks[item].next;
        }
        self.put(if numbered { w!("</ol>\n") } else { w!("</ul>\n") });
    }

    /// Writes the box to check at the start of an item, if this is a paragraph with one before it.
    fn check(&mut self, paragraph: usize) {
        if let Some(checked) = self.reader.document.blocks[paragraph].checked {
            self.put(w!("<input "));
            self.put(match (STANDARD, checked) {
                (true, true) => w!("checked=\"\" disabled=\"\" type=\"checkbox\"> "),
                (true, false) => w!("disabled=\"\" type=\"checkbox\"> "),
                (false, true) => w!("type=\"checkbox\" disabled checked> "),
                (false, false) => w!("type=\"checkbox\" disabled> "),
            });
        }
    }

    fn table(&mut self, (mut from, to): Span, columns: Span) {
        self.put(w!("<table>\n<thead>\n"));
        let mut head = true;
        while from <= to {
            let end = END.seek(&self.reader.document.text.buf, from, to);
            self.row((from, end), columns, head);
            if head {
                self.put(w!("</thead>\n"));
                if end < to {
                    self.put(w!("<tbody>"));
                    self.line();
                }
            } else if end == to {
                self.put(w!("</tbody>"));
                self.line();
            }
            head = false;
            from = end + 1;
        }
        self.put(w!("</table>\n"));
    }

    fn row(&mut self, row: Span, columns: Span, head: bool) {
        self.put(w!("<tr>\n"));
        // Where the cells are read, since the text may grow while they are written.
        let (mut from, to) = crate::blocks::row(&self.reader.document.text.buf, row);
        for column in columns.0..columns.1 {
            let cell = next_cell(&self.reader.document.text.buf, (from, to));
            if cell.is_none() {
                // One short row after another would fill up a table without end.
                if self.cells == 0 {
                    break;
                }
                self.cells -= 1;
            }
            self.put(if head { w!("<th") } else { w!("<td") });
            self.put(match self.reader.document.aligns[column] {
                Align::None => w!(">"),
                Align::Left => w!(" align=\"left\">"),
                Align::Center => w!(" align=\"center\">"),
                Align::Right => w!(" align=\"right\">"),
            });
            if let Some((cell, escaped, next)) = cell {
                from = next;
                let cell = if escaped { self.without_backslashes(cell) } else { cell };
                self.inline(cell);
            }
            self.put(if head { w!("</th>\n") } else { w!("</td>\n") });
        }
        self.put(w!("</tr>\n"));
    }

    /// Copies a cell behind the text, with `|` for every `\|`.
    fn without_backslashes(&mut self, (from, to): Span) -> Span {
        let text = &mut self.reader.document.text;
        let start = text.at;
        for i in from..to {
            if !(text.buf[i] == b'\\' as u16 && i + 1 < to && text.buf[i + 1] == b'|' as u16) {
                text.push(text.buf[i]);
            }
        }
        (start, text.at)
    }

    /// Writes the footnotes the text refers to. One may refer to another, which then comes behind.
    #[cold]
    fn footnotes(&mut self) {
        self.line();
        self.out.put_rare(w!("<section class=\"footnotes\""));
        self.out.put_rare(w!(" role=\"doc-endnotes\">\n<ol>\n"));
        let mut i = 0;
        while i < self.notes.len() {
            let note = self.notes[i].0;
            i += 1;
            let blocks = &self.reader.document.blocks;
            let (mut kid, mut last) = (blocks[note].first_kid, 0);
            while kid != 0 {
                if !matches!(blocks[kid].kind, Kind::Note | Kind::Definitions) {
                    last = kid;
                }
                kid = blocks[kid].next;
            }
            let paragraph = last != 0 && blocks[last].kind == Kind::Paragraph;
            self.back = (if paragraph { last } else { 0 }, i);
            self.out.put_rare(w!("<li id=\""));
            put_name(&mut self.out, self.salt, i, 0);
            self.out.put_rare(w!("\">\n"));
            self.kids(note, false);
            if !paragraph {
                self.out.put_rare(w!("<p>"));
                self.way_back();
                self.out.put_rare(w!("</p>\n"));
            }
            self.back = (0, 0);
            self.out.put_rare(w!("</li>\n"));
        }
        self.out.put_rare(w!("</ol>\n</section>\n"));
    }

    /// Writes a link from the footnote back to each place that led to it.
    #[cold]
    fn way_back(&mut self) {
        let number = self.back.1;
        for link in 1..=self.notes[number - 1].1 {
            self.out.put_rare(w!(" <a href=\"#"));
            put_name(&mut self.out, self.salt, number, link);
            // The second character keeps phones from showing the arrow as a picture.
            self.out.put_rare(w!("\" role=\"doc-backlink\">"));
            self.out.push(0x21a9);
            self.out.push(0xfe0e);
            if link > 1 {
                self.out.put_rare(w!("<sup>"));
                put_number(&mut self.out, link);
                self.out.put_rare(w!("</sup>"));
            }
            self.out.put_rare(w!("</a>"));
        }
    }

    /// Writes the id of a heading.
    #[cold]
    fn anchor(&mut self, (from, to): Span) {
        let Document { text, targets, notes, .. } = &self.reader.document;
        // The heading is read again when it is written, and that is what counts.
        let mut room = self.links;
        self.inline.read(&text.buf, from, SPECIAL.seek(&text.buf, from, to), to, targets, notes, &mut room);
        let id = anchor(&text.buf, &self.inline, &mut self.anchors);
        if !id.is_empty() {
            self.out.put_rare(w!(" id=\""));
            id.iter().for_each(|&c| self.out.push(c));
            self.out.push(b'"' as u16);
        }
    }

    // ---------- within a line ----------

    fn inline(&mut self, (from, to): Span) {
        // Where a reference points to may stand behind this text.
        let all = &self.reader.document.text.buf;
        let begin = SPECIAL.seek(all, from, to);
        if begin >= to {
            // Nothing in it means anything, which is so in most of what people write.
            if self.inline.www && !STANDARD {
                write_linked(all, from, to, &mut self.out);
            } else {
                escape::<STANDARD>(all, from, to, &mut self.out);
            }
            return;
        }
        let text = &all[..];
        self.inline.read(all, from, begin, to, &self.reader.document.targets, &self.reader.document.notes, &mut self.links);
        let scratch = &mut self.scratch;
        let Inline { tokens, runs, chain, bare, targets, .. } = &self.inline;
        let out = &mut self.out;
        let pending = &mut self.pending;
        pending.at = 0;
        let bare = *bare && !STANDARD;
        // Where the link ends that is being written, and whether its address is harmless, so that it is one.
        let mut link = None;
        let mut linked = false;
        let mut i = 0;
        while i < tokens.len() {
            let token = &tokens[i];
            i += 1;
            // Addresses are only looked for outside of links, in all of the text up to the next thing that is none.
            let collects = bare && link.is_none();
            match *token {
                Token::Text((from, to)) if collects => {
                    pending.add(text, from, to);
                    continue;
                }
                Token::Characters(codes) => {
                    if collects {
                        codes.iter().filter(|&&code| code != 0).for_each(|&code| push_code(pending, code));
                    } else {
                        codes.iter().for_each(|&code| put_character::<STANDARD>(code, out));
                    }
                    continue;
                }
                Token::Run(run) if collects && runs[run].closed == 0 && runs[run].opened == 0 => {
                    pending.times(runs[run].left, runs[run].mark);
                    continue;
                }
                _ => {}
            }
            if pending.at > 0 {
                write_linked(&pending.buf, 0, pending.at, out);
                pending.at = 0;
            }
            match *token {
                Token::Text((from, to)) => escape::<STANDARD>(text, from, to, out),
                Token::Characters(_) => {}
                Token::Run(run) => {
                    let run = &runs[run];
                    put_chain(out, chain, run.closed, [w!("</em>"), w!("</strong>"), w!("</del>")]);
                    if run.left > 0 && collects && run.opened == 0 {
                        pending.times(run.left, run.mark);
                        continue;
                    }
                    out.times(run.left, run.mark);
                    put_chain(out, chain, run.opened, [w!("<em>"), w!("<strong>"), w!("<del>")]);
                }
                Token::Code((mut from, to)) => {
                    out.put(w!("<code>"));
                    loop {
                        let end = END.seek(text, from, to);
                        if end >= to {
                            break;
                        }
                        escape::<STANDARD>(text, from, end, out);
                        out.push(32);
                        from = end + 1;
                    }
                    escape::<STANDARD>(text, from, to, out);
                    out.put(w!("</code>"));
                }
                Token::Html((from, to)) if STANDARD => out.add(text, from, to),
                Token::Html((from, to)) => escape::<STANDARD>(text, from, to, out),
                Token::Break { hard: true } if STANDARD => out.put(w!("<br />\n")),
                Token::Break { hard: false } if STANDARD => out.push(LF),
                Token::Break { .. } => out.put(w!("<br>")),
                Token::Address { url: (from, to), mail } => {
                    let url = &text[from..to];
                    // Within a link a browser would end the outer one here.
                    let written = !linked && (STANDARD || mail || is_safe(url));
                    if written {
                        out.put(if mail { w!("<a href=\"mailto:") } else { w!("<a href=\"") });
                        write_address::<STANDARD>(url, out);
                        out.put(w!("\">"));
                    }
                    escape::<STANDARD>(text, from, to, out);
                    if written {
                        out.put(w!("</a>"));
                    }
                }
                Token::Link { link: which, end } => {
                    let target = targets[which];
                    resolve(all, target.url, pending);
                    linked = STANDARD || is_safe(pending.view());
                    link = Some(end);
                    if linked {
                        out.put(w!("<a href=\""));
                        write_address::<STANDARD>(pending.view(), out);
                        out.put(w!("\""));
                        write_title::<STANDARD>(all, target.title, scratch, out);
                        out.put(w!(">"));
                    }
                    pending.at = 0;
                }
                Token::Note(note) => {
                    put_reference(out, &mut self.reader.document.blocks[note].size, &mut self.notes, note, self.salt, linked);
                }
                Token::End => {
                    if linked {
                        out.put(w!("</a>"));
                    }
                    link = None;
                    linked = false;
                }
                Token::Image { link: which, end } => {
                    let target = targets[which];
                    resolve(all, target.url, pending);
                    let safe = STANDARD || is_safe(pending.view());
                    if safe {
                        out.put(w!("<img src=\""));
                        write_address::<STANDARD>(pending.view(), out);
                        out.put(w!("\" alt=\""));
                    }
                    pending.at = 0;
                    // What it says to those who do not see it: the words, without anything around them.
                    for token in &tokens[i..end] {
                        match *token {
                            Token::Text((from, to)) | Token::Html((from, to)) | Token::Address { url: (from, to), .. } => {
                                escape::<STANDARD>(text, from, to, out)
                            }
                            Token::Code((from, to)) => {
                                let start = out.at;
                                escape::<STANDARD>(text, from, to, out);
                                out.buf[start..out.at].iter_mut().filter(|c| **c == LF).for_each(|c| *c = 32);
                            }
                            Token::Characters(codes) => {
                                codes.iter().for_each(|&code| put_character::<STANDARD>(code, out));
                            }
                            Token::Break { .. } => out.push(32),
                            Token::Run(run) => out.times(runs[run].left, runs[run].mark),
                            Token::Link { .. } | Token::Image { .. } | Token::End | Token::Note(_) => {}
                        }
                    }
                    if safe {
                        out.put(w!("\""));
                        write_title::<STANDARD>(all, target.title, scratch, out);
                        out.put(if STANDARD { w!(" />") } else { w!(" loading=\"lazy\">") });
                    }
                    i = end + 1;
                }
            }
        }
        if pending.at > 0 {
            write_linked(&pending.buf, 0, pending.at, out);
        }
    }
}
