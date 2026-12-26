#![no_std]

use core::panic::PanicInfo;

#[panic_handler]
fn panic(_: &PanicInfo) -> ! {
    loop {}
}

// Shared scratch space in each simulation worker's WebAssembly instance.
static mut BUFFER: [f64; 32768] = [0.0; 32768];

#[no_mangle]
pub extern "C" fn buffer_ptr() -> *mut f64 {
    core::ptr::addr_of_mut!(BUFFER).cast::<f64>()
}

#[no_mangle]
pub extern "C" fn buffer_capacity() -> usize {
    32768
}

fn bracket(axis: &[f64], x: f64) -> (usize, usize, f64) {
    let n = axis.len();
    if x <= axis[0] { return (0, 0, 0.0); }
    if x >= axis[n - 1] { return (n - 1, n - 1, 0.0); }
    let mut i = 0;
    while i < n - 2 && x > axis[i + 1] { i += 1; }
    let span = axis[i + 1] - axis[i];
    (i, i + 1, if span > 0.0 { (x - axis[i]) / span } else { 0.0 })
}

// Layout at offset is front axis, rear axis, then three row-major coefficient tables.
// Output occupies the first three doubles of the shared buffer.
#[no_mangle]
pub extern "C" fn eval_aero_map(offset: usize, nc: usize, nr: usize, front: f64, rear: f64) {
    if nc == 0 || nr == 0 || offset < 3 { return; }
    let Some(cells) = nc.checked_mul(nr) else { return; };
    let Some(end) = offset.checked_add(nc).and_then(|v| v.checked_add(nr))
        .and_then(|v| cells.checked_mul(3).and_then(|c| v.checked_add(c))) else { return; };
    if end > buffer_capacity() { return; }
    unsafe {
        let ptr = buffer_ptr();
        let data = core::slice::from_raw_parts(ptr.add(offset), end - offset);
        let (c0, c1, tc) = bracket(&data[..nc], front);
        let (r0, r1, tr) = bracket(&data[nc..nc + nr], rear);
        for k in 0..3 {
            let start = nc + nr + k * cells;
            let a = data[start + r0 * nc + c0];
            let b = data[start + r0 * nc + c1];
            let c = data[start + r1 * nc + c0];
            let d = data[start + r1 * nc + c1];
            let top = a + (b - a) * tc;
            let bottom = c + (d - c) * tc;
            *ptr.add(k) = top + (bottom - top) * tr;
        }
    }
}
