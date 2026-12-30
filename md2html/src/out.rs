//! A text that is written to. Its buffer is kept from one call to the next, and there are always sixteen characters of
//! room behind the text: short pieces are written, and read, as one piece of sixteen, whatever their length.

/// A word of at most 48 characters, widened when compiling.
pub struct Word {
    chars: [u16; 48],
    length: usize,
}

pub const fn word(s: &str) -> Word {
    let b = s.as_bytes();
    let mut chars = [0; 48];
    let mut i = 0;
    while i < b.len() {
        chars[i] = b[i] as u16;
        i += 1;
    }
    Word { chars, length: b.len() }
}

#[macro_export]
macro_rules! w {
    ($s:expr) => {{
        const W: $crate::out::Word = $crate::out::word($s);
        &W
    }};
}

#[derive(Default)]
pub struct Out {
    pub buf: Vec<u16>,
    pub at: usize,
}

#[inline(always)]
pub fn sixteen(from: &[u16], at: usize) -> &[u16; 16] {
    from[at..at + 16].try_into().unwrap()
}

impl Out {
    #[cold]
    fn grow(&mut self, want: usize) {
        let n = want.max(self.buf.len() * 2).max(1024);
        self.buf.resize(n, 0);
    }
    #[inline(always)]
    pub fn room(&mut self, n: usize) {
        if self.at + n + 16 > self.buf.len() {
            self.grow(self.at + n + 16)
        }
    }
    #[inline]
    pub fn push(&mut self, c: u16) {
        self.room(1);
        self.buf[self.at] = c;
        self.at += 1;
    }
    #[inline(always)]
    pub fn store(&mut self, at: usize, chars: &[u16; 16]) {
        self.buf[at..at + 16].copy_from_slice(chars);
    }
    #[inline(always)]
    pub fn put(&mut self, w: &Word) {
        self.room(w.length);
        self.store(self.at, sixteen(&w.chars, 0));
        if w.length > 16 {
            self.store(self.at + 16, sixteen(&w.chars, 16));
        }
        if w.length > 32 {
            self.store(self.at + 32, sixteen(&w.chars, 32));
        }
        self.at += w.length;
    }
    /// The same where speed does not count, since `put` becomes long code wherever it is used.
    #[cold]
    #[inline(never)]
    pub fn put_rare(&mut self, w: &Word) {
        self.put(w);
    }
    pub fn times(&mut self, times: usize, c: u16) {
        for _ in 0..times {
            self.push(c)
        }
    }
    /// Adds a part of another text, which has sixteen characters behind it too.
    #[inline(always)]
    pub fn add(&mut self, text: &[u16], mut from: usize, to: usize) {
        if to <= from {
            return;
        }
        self.room(to - from);
        let mut at = self.at;
        self.at += to - from;
        while from < to {
            self.store(at, sixteen(text, from));
            from += 16;
            at += 16;
        }
    }
    pub fn add_own(&mut self, from: usize, to: usize) {
        if to > from {
            self.room(to - from);
            self.buf.copy_within(from..to, self.at);
            self.at += to - from;
        }
    }
    #[inline(always)]
    pub fn view(&self) -> &[u16] {
        &self.buf[..self.at]
    }
}
