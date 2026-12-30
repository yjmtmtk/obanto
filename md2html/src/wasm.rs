//! The WebAssembly interface (no imports; the glue is src/markdown.ts). Text goes in and out as UTF-16, as JavaScript
//! holds it: converting it to UTF-8 and back took nearly as long as rendering.
//!
//! The host asks for room with `room(length)`, writes the text there, calls `render(options)` (1: ids on headings, 2: hints),
//! and reads `written()` characters from the address it returns. Both are only good until the next call of `room`.

use std::cell::UnsafeCell;

use crate::write::{Options, Writer};

struct Kept(UnsafeCell<Option<Writer<false>>>);

// SAFETY: a WebAssembly instance has one thread, and no call begins while another runs.
unsafe impl Sync for Kept {}

static KEPT: Kept = Kept(UnsafeCell::new(None));

#[inline(always)]
fn writer() -> &'static mut Writer<false> {
    // SAFETY: as above. Nobody keeps what this returns beyond a call.
    unsafe { &mut *KEPT.0.get() }.get_or_insert_with(Writer::new)
}

#[no_mangle]
pub extern "C" fn room(length: usize) -> *mut u16 {
    writer().take_in(length).as_mut_ptr()
}

#[no_mangle]
pub extern "C" fn render(options: u32) -> *const u16 {
    let w = writer();
    w.options = Options { anchors: options & 1 != 0, alerts: options & 2 != 0 };
    w.render();
    w.out.buf.as_ptr()
}

#[no_mangle]
pub extern "C" fn written() -> usize {
    writer().out.at
}
