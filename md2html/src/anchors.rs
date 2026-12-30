//! The ids of headings, so that a link can lead to one. They are what GitHub makes of the same words: in small letters, a
//! `-` for each space, without anything that belongs to no word, and with a number when they were there before.

use crate::chars::*;
use crate::inline::{Inline, Token};
use std::collections::BTreeMap;

/// Each id of this text, and how often it was wanted again.
pub type Anchors = BTreeMap<Vec<u16>, usize>;

/// The id of the heading that `inline` has just read, empty when no word is in it. Nothing in it needs escaping.
pub fn anchor(text: &[u16], inline: &Inline, anchors: &mut Anchors) -> Vec<u16> {
    let mut id = Vec::new();
    let mut i = 0;
    while i < inline.tokens.len() {
        match inline.tokens[i] {
            Token::Text(span) | Token::Code(span) | Token::Address { url: span, .. } => {
                let text = &text[..span.1];
                let mut at = span.0;
                while at < text.len() {
                    let code = code_at(text, at);
                    at += 1 + (code > 0xffff) as usize;
                    add(code, &mut id);
                }
            }
            Token::Characters(codes) => codes.iter().for_each(|&code| add(code, &mut id)),
            Token::Run(run) => (0..inline.runs[run].left).for_each(|_| add(inline.runs[run].mark as u32, &mut id)),
            // What stands for a picture is not seen.
            Token::Image { end, .. } => i = end,
            Token::Html(_) | Token::Break { .. } | Token::Link { .. } | Token::End | Token::Note(_) => {}
        }
        i += 1;
    }
    if id.is_empty() {
        return id;
    }
    let mut unique = id.clone();
    while anchors.contains_key(&unique) {
        let again = anchors.get_mut(&id).unwrap();
        *again += 1;
        unique.truncate(id.len());
        unique.push(b'-' as u16);
        unique.extend(again.to_string().bytes().map(u16::from));
    }
    anchors.insert(unique.clone(), 0);
    unique
}

fn add(code: u32, id: &mut Vec<u16>) {
    match code {
        32 => id.push(b'-' as u16),
        0x2d | 0x5f | 0x30..=0x39 | 0x61..=0x7a => id.push(code as u16),
        0x41..=0x5a => id.push(code as u16 | 32),
        128.. if is_word(code) => {
            for small in char::from_u32(code).unwrap_or(char::REPLACEMENT_CHARACTER).to_lowercase() {
                id.extend_from_slice(small.encode_utf16(&mut [0; 2]));
            }
        }
        _ => {}
    }
}
