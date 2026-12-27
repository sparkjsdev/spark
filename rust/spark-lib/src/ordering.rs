#[cfg(target_arch = "x86_64")]
const MORTON3_MASK_21: u64 = 0x1249_2492_4924_9249;

fn expand3_u16_scalar(x: u16) -> u64 {
    let mut x = x as u64;
    x = (x | x << 32) & 0x1f00000000ffff;
    x = (x | x << 16) & 0x1f0000ff0000ff;
    x = (x | x << 8) & 0x100f00f00f00f00f;
    x = (x | x << 4) & 0x10c30c30c30c30c3;
    x = (x | x << 2) & 0x1249249249249249;
    x
}

fn morton_coord16_to_index_scalar([x, y, z]: [u16; 3]) -> u64 {
    (expand3_u16_scalar(x) << 0) | (expand3_u16_scalar(y) << 1) | (expand3_u16_scalar(z) << 2)
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "bmi2")]
#[inline]
unsafe fn morton_coord16_to_index_bmi2([x, y, z]: [u16; 3]) -> u64 {
    use std::arch::x86_64::_pdep_u64;

    _pdep_u64(x as u64, MORTON3_MASK_21)
        | (_pdep_u64(y as u64, MORTON3_MASK_21) << 1)
        | (_pdep_u64(z as u64, MORTON3_MASK_21) << 2)
}

pub fn morton_coord16_to_index(coords: [u16; 3]) -> u64 {
    #[cfg(target_arch = "x86_64")]
    if std::arch::is_x86_feature_detected!("bmi2") {
        // SAFETY: runtime check confirmed BMI2 support on this CPU.
        return unsafe { morton_coord16_to_index_bmi2(coords) };
    }

    morton_coord16_to_index_scalar(coords)
}

fn expand3_21(x: u32) -> u64 {
    // Expands the low 21 bits of `x` so that bit k becomes bit 3k.
    // (Classic "split by 3" bit-twiddling sequence.)
    let mut x = (x & 0x1f_ffff) as u64;
    x = (x | x << 32) & 0x1f00000000ffff;
    x = (x | x << 16) & 0x1f0000ff0000ff;
    x = (x | x << 8) & 0x100f00f00f00f00f;
    x = (x | x << 4) & 0x10c30c30c30c30c3;
    x = (x | x << 2) & 0x1249249249249249;
    x
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "bmi2")]
#[inline]
unsafe fn expand3_32_bmi2(x: u32) -> u128 {
    use std::arch::x86_64::_pdep_u64;

    // Preserve all 32 input bits (bits 0..20 and 21..31) to match both
    // expand3_24 and expand3_32 for every u32 value.
    let lo = _pdep_u64((x & 0x1f_ffff) as u64, MORTON3_MASK_21) as u128;
    let hi = _pdep_u64((x >> 21) as u64, MORTON3_MASK_21) as u128;
    lo | (hi << 63)
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "bmi2")]
#[inline]
unsafe fn morton_coord32_to_index_bmi2([x, y, z]: [u32; 3]) -> u128 {
    expand3_32_bmi2(x) | (expand3_32_bmi2(y) << 1) | (expand3_32_bmi2(z) << 2)
}

fn morton_coord24_to_index_scalar([x, y, z]: [u32; 3]) -> u128 {
    fn expand3_24(x: u32) -> u128 {
        let mut x = x as u128;
        x = (x | x << 64) & 0x3ff0000000000000000ffffffffu128;
        x = (x | x << 32) & 0x3ff00000000ffff00000000ffffu128;
        x = (x | x << 16) & 0x30000ff0000ff0000ff0000ff0000ffu128;
        x = (x | x << 8) & 0x300f00f00f00f00f00f00f00f00f00fu128;
        x = (x | x << 4) & 0x30c30c30c30c30c30c30c30c30c30c3u128;
        x = (x | x << 2) & 0x9249249249249249249249249249249u128;
        x
    }

    (expand3_24(x) << 0) | (expand3_24(y) << 1) | (expand3_24(z) << 2)
}

pub fn morton_coord24_to_index(coords: [u32; 3]) -> u128 {
    #[cfg(target_arch = "x86_64")]
    if std::arch::is_x86_feature_detected!("bmi2") {
        // SAFETY: runtime check confirmed BMI2 support on this CPU.
        return unsafe { morton_coord32_to_index_bmi2(coords) };
    }

    morton_coord24_to_index_scalar(coords)
}

fn morton_coord32_to_index_scalar([x, y, z]: [u32; 3]) -> u128 {
    fn expand3_32(x: u32) -> u128 {
        // 32 input bits expand to 96 output bits (fits in u128).
        // We do this as two chunks:
        // - bits 0..20  -> expanded bits 0..62
        // - bits 21..31 -> expanded bits 63..93
        let lo = expand3_21(x & 0x1f_ffff) as u128;
        let hi = expand3_21((x >> 21) & 0x7ff) as u128;
        lo | (hi << 63)
    }

    (expand3_32(x) << 0) | (expand3_32(y) << 1) | (expand3_32(z) << 2)
}

pub fn morton_coord32_to_index(coords: [u32; 3]) -> u128 {
    #[cfg(target_arch = "x86_64")]
    if std::arch::is_x86_feature_detected!("bmi2") {
        // SAFETY: runtime check confirmed BMI2 support on this CPU.
        return unsafe { morton_coord32_to_index_bmi2(coords) };
    }

    morton_coord32_to_index_scalar(coords)
}

#[inline]
fn shl_u192_le(a: [u64; 3], shift: u32) -> [u64; 3] {
    match shift {
        0 => a,
        1 => [a[0] << 1, (a[1] << 1) | (a[0] >> 63), (a[2] << 1) | (a[1] >> 63)],
        2 => [a[0] << 2, (a[1] << 2) | (a[0] >> 62), (a[2] << 2) | (a[1] >> 62)],
        _ => unreachable!("only used for 0..=2 bit shifts"),
    }
}

fn morton_coord64_to_index_scalar([x, y, z]: [u64; 3]) -> [u64; 3] {
    // Output is a 192-bit Morton index stored as little-endian limbs:
    // out[0] holds bits 0..63, out[1] holds bits 64..127, out[2] holds bits 128..191.

    fn or_shift_u64_into_u192_le(out: &mut [u64; 3], v: u64, shift: u32) {
        let limb = (shift / 64) as usize;
        let off = shift % 64;

        out[limb] |= v << off;
        if off != 0 && limb + 1 < 3 {
            out[limb + 1] |= v >> (64 - off);
        }
    }

    fn expand3_64_le(x: u64) -> [u64; 3] {
        // Expand as four chunks to keep the code in the same "magic constants" style:
        // - bits 0..20  -> expanded bits   0..62
        // - bits 21..41 -> expanded bits  63..125
        // - bits 42..62 -> expanded bits 126..188
        // - bit 63      -> expanded bit  189
        let mut out = [0u64; 3];

        let c0 = expand3_21((x & 0x1f_ffff) as u32);
        let c1 = expand3_21(((x >> 21) & 0x1f_ffff) as u32);
        let c2 = expand3_21(((x >> 42) & 0x1f_ffff) as u32);
        let c3 = expand3_21(((x >> 63) & 0x1) as u32);

        or_shift_u64_into_u192_le(&mut out, c0, 0);
        or_shift_u64_into_u192_le(&mut out, c1, 63);
        or_shift_u64_into_u192_le(&mut out, c2, 126);
        or_shift_u64_into_u192_le(&mut out, c3, 189);

        out
    }

    let ex = expand3_64_le(x);
    let ey = expand3_64_le(y);
    let ez = expand3_64_le(z);

    let ex = shl_u192_le(ex, 0);
    let ey = shl_u192_le(ey, 1);
    let ez = shl_u192_le(ez, 2);

    [ex[0] | ey[0] | ez[0], ex[1] | ey[1] | ez[1], ex[2] | ey[2] | ez[2]]
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "bmi2")]
#[inline]
unsafe fn expand3_64_le_bmi2(x: u64) -> [u64; 3] {
    use std::arch::x86_64::_pdep_u64;

    let c0 = _pdep_u64(x & 0x1f_ffff, MORTON3_MASK_21);
    let c1 = _pdep_u64((x >> 21) & 0x1f_ffff, MORTON3_MASK_21);
    let c2 = _pdep_u64((x >> 42) & 0x1f_ffff, MORTON3_MASK_21);
    let c3 = x >> 63;

    [
        c0 | (c1 << 63),
        (c1 >> 1) | (c2 << 62),
        (c2 >> 2) | (c3 << 61),
    ]
}

#[cfg(target_arch = "x86_64")]
#[target_feature(enable = "bmi2")]
#[inline]
unsafe fn morton_coord64_to_index_bmi2([x, y, z]: [u64; 3]) -> [u64; 3] {
    let ex = expand3_64_le_bmi2(x);
    let ey = shl_u192_le(expand3_64_le_bmi2(y), 1);
    let ez = shl_u192_le(expand3_64_le_bmi2(z), 2);

    [ex[0] | ey[0] | ez[0], ex[1] | ey[1] | ez[1], ex[2] | ey[2] | ez[2]]
}

pub fn morton_coord64_to_index(coords: [u64; 3]) -> [u64; 3] {
    #[cfg(target_arch = "x86_64")]
    if std::arch::is_x86_feature_detected!("bmi2") {
        // SAFETY: runtime check confirmed BMI2 support on this CPU.
        return unsafe { morton_coord64_to_index_bmi2(coords) };
    }

    morton_coord64_to_index_scalar(coords)
}

#[cfg(test)]
mod tests {
    use super::*;

    // --- Alternative (table-based) implementations for side-by-side comparison ---

    const fn make_expand8_by_2() -> [u32; 256] {
        let mut table = [0u32; 256];
        let mut i = 0u32;
        while i < 256 {
            let mut v = 0u32;
            let mut bit = 0u32;
            while bit < 8 {
                let b = (i >> bit) & 1;
                v |= b << (bit * 3);
                bit += 1;
            }
            table[i as usize] = v;
            i += 1;
        }
        table
    }

    /// For a byte `b`, returns a 24-bit value with the bits of `b` expanded so that
    /// each original bit is separated by two zero bits (bit `k` -> bit `3k`).
    const EXPAND8_BY_2: [u32; 256] = make_expand8_by_2();

    fn morton_coord32_to_index_table([x, y, z]: [u32; 3]) -> u128 {
        fn expand3_32_table(x: u32) -> u128 {
            let b0 = EXPAND8_BY_2[(x & 0xff) as usize] as u128;
            let b1 = EXPAND8_BY_2[((x >> 8) & 0xff) as usize] as u128;
            let b2 = EXPAND8_BY_2[((x >> 16) & 0xff) as usize] as u128;
            let b3 = EXPAND8_BY_2[((x >> 24) & 0xff) as usize] as u128;
            b0 | (b1 << 24) | (b2 << 48) | (b3 << 72)
        }

        (expand3_32_table(x) << 0) | (expand3_32_table(y) << 1) | (expand3_32_table(z) << 2)
    }

    fn morton_coord64_to_index_table([x, y, z]: [u64; 3]) -> [u64; 3] {
        fn or_shift_u32_into_u192_le(out: &mut [u64; 3], v: u32, shift: u32) {
            let limb = (shift / 64) as usize;
            let off = shift % 64;
            let v = v as u64;

            out[limb] |= v << off;
            if off != 0 && limb + 1 < 3 {
                out[limb + 1] |= v >> (64 - off);
            }
        }

        fn expand3_64_le_table(x: u64) -> [u64; 3] {
            let mut out = [0u64; 3];
            let mut byte = 0u32;
            while byte < 8 {
                let b = ((x >> (byte * 8)) & 0xff) as usize;
                let v = EXPAND8_BY_2[b];
                or_shift_u32_into_u192_le(&mut out, v, byte * 24);
                byte += 1;
            }
            out
        }

        fn shl_u192_le(a: [u64; 3], shift: u32) -> [u64; 3] {
            match shift {
                0 => a,
                1 => [a[0] << 1, (a[1] << 1) | (a[0] >> 63), (a[2] << 1) | (a[1] >> 63)],
                2 => [a[0] << 2, (a[1] << 2) | (a[0] >> 62), (a[2] << 2) | (a[1] >> 62)],
                _ => unreachable!("only used for 0..=2 bit shifts"),
            }
        }

        let ex = shl_u192_le(expand3_64_le_table(x), 0);
        let ey = shl_u192_le(expand3_64_le_table(y), 1);
        let ez = shl_u192_le(expand3_64_le_table(z), 2);

        [ex[0] | ey[0] | ez[0], ex[1] | ey[1] | ez[1], ex[2] | ey[2] | ez[2]]
    }

    // --- Hard-coded test vectors (manual expectations) ---

    #[test]
    fn morton_coord16_hardcoded_vectors() {
        assert_eq!(morton_coord16_to_index([0, 0, 0]), 0);
        assert_eq!(morton_coord16_to_index([1, 0, 0]), 1);
        assert_eq!(morton_coord16_to_index([0, 1, 0]), 2);
        assert_eq!(morton_coord16_to_index([0, 0, 1]), 4);
        assert_eq!(morton_coord16_to_index([1, 1, 1]), 7);
        assert_eq!(morton_coord16_to_index([2, 0, 0]), 8);
        assert_eq!(morton_coord16_to_index([0, 2, 0]), 16);
        assert_eq!(morton_coord16_to_index([0, 0, 2]), 32);
        assert_eq!(morton_coord16_to_index([3, 0, 0]), 9); // x bits 0 and 1 -> positions 0 and 3
    }

    #[test]
    fn morton_coord24_hardcoded_vectors() {
        assert_eq!(morton_coord24_to_index([0, 0, 0]), 0);
        assert_eq!(morton_coord24_to_index([1, 0, 0]), 1);
        assert_eq!(morton_coord24_to_index([0, 1, 0]), 2);
        assert_eq!(morton_coord24_to_index([0, 0, 1]), 4);
        assert_eq!(morton_coord24_to_index([1, 1, 1]), 7);

        // High-bit checks: bit 23 interleaves at positions 69/70/71.
        assert_eq!(morton_coord24_to_index([1 << 23, 0, 0]), 1u128 << 69);
        assert_eq!(morton_coord24_to_index([0, 1 << 23, 0]), 1u128 << 70);
        assert_eq!(morton_coord24_to_index([0, 0, 1 << 23]), 1u128 << 71);
    }

    #[test]
    fn morton_coord32_hardcoded_vectors() {
        assert_eq!(morton_coord32_to_index([0, 0, 0]), 0);
        assert_eq!(morton_coord32_to_index([1, 0, 0]), 1);
        assert_eq!(morton_coord32_to_index([0, 1, 0]), 2);
        assert_eq!(morton_coord32_to_index([0, 0, 1]), 4);
        assert_eq!(morton_coord32_to_index([1, 1, 1]), 7);

        // Cross the 63/64-bit boundary of the expanded representation:
        // bit 21 interleaves at positions 63/64/65.
        assert_eq!(morton_coord32_to_index([1 << 21, 0, 0]), 1u128 << 63);
        assert_eq!(morton_coord32_to_index([0, 1 << 21, 0]), 1u128 << 64);
        assert_eq!(morton_coord32_to_index([0, 0, 1 << 21]), 1u128 << 65);

        // Top-bit: bit 31 interleaves at positions 93/94/95.
        assert_eq!(morton_coord32_to_index([1 << 31, 0, 0]), 1u128 << 93);
        assert_eq!(morton_coord32_to_index([0, 1 << 31, 0]), 1u128 << 94);
        assert_eq!(morton_coord32_to_index([0, 0, 1 << 31]), 1u128 << 95);
    }

    #[test]
    fn morton_coord64_hardcoded_vectors() {
        assert_eq!(morton_coord64_to_index([0, 0, 0]), [0, 0, 0]);
        assert_eq!(morton_coord64_to_index([1, 0, 0]), [1, 0, 0]);
        assert_eq!(morton_coord64_to_index([0, 1, 0]), [2, 0, 0]);
        assert_eq!(morton_coord64_to_index([0, 0, 1]), [4, 0, 0]);
        assert_eq!(morton_coord64_to_index([1, 1, 1]), [7, 0, 0]);

        assert_eq!(morton_coord64_to_index([2, 0, 0]), [8, 0, 0]);
        assert_eq!(morton_coord64_to_index([0, 2, 0]), [16, 0, 0]);
        assert_eq!(morton_coord64_to_index([0, 0, 2]), [32, 0, 0]);

        // Cross limb boundary: bit 21 interleaves at 63/64/65.
        assert_eq!(morton_coord64_to_index([1u64 << 21, 0, 0]), [1u64 << 63, 0, 0]);
        assert_eq!(morton_coord64_to_index([0, 1u64 << 21, 0]), [0, 1, 0]);
        assert_eq!(morton_coord64_to_index([0, 0, 1u64 << 21]), [0, 2, 0]);

        // Top-bit: bit 63 interleaves at 189/190/191 (limb 2, offsets 61/62/63).
        assert_eq!(morton_coord64_to_index([1u64 << 63, 0, 0]), [0, 0, 1u64 << 61]);
        assert_eq!(morton_coord64_to_index([0, 1u64 << 63, 0]), [0, 0, 1u64 << 62]);
        assert_eq!(morton_coord64_to_index([0, 0, 1u64 << 63]), [0, 0, 1u64 << 63]);
        assert_eq!(
            morton_coord64_to_index([1u64 << 63, 1u64 << 63, 1u64 << 63]),
            [0, 0, (1u64 << 61) | (1u64 << 62) | (1u64 << 63)]
        );
    }

    #[test]
    fn morton_coord32_and_64_match_table_impls() {
        // A few non-trivial mixed-bit patterns.
        let cases32: &[[u32; 3]] = &[
            [0, 0, 0],
            [1, 2, 4],
            [0xdead_beef, 0x0123_4567, 0x89ab_cdef],
            [1 << 31, 1 << 17, 1 << 3],
            [0xffff_ffff, 0, 0],
        ];
        for &c in cases32 {
            assert_eq!(morton_coord32_to_index(c), morton_coord32_to_index_table(c), "case32={:?}", c);
        }

        let cases64: &[[u64; 3]] = &[
            [0, 0, 0],
            [1, 2, 4],
            [0x0123_4567_89ab_cdef, 0xfedc_ba98_7654_3210, 0x0f0f_0f0f_0f0f_0f0f],
            [1u64 << 63, 1u64 << 21, 1u64 << 7],
            [u64::MAX, 0, 0],
        ];
        for &c in cases64 {
            assert_eq!(morton_coord64_to_index(c), morton_coord64_to_index_table(c), "case64={:?}", c);
        }
    }

    #[test]
    fn morton_scalar_and_bmi2_match_across_boundaries_and_random() {
        fn ref_u128([x, y, z]: [u32; 3]) -> u128 {
            let mut out = 0u128;
            for bit in 0..32u32 {
                out |= (((x >> bit) & 1) as u128) << (3 * bit);
                out |= (((y >> bit) & 1) as u128) << (3 * bit + 1);
                out |= (((z >> bit) & 1) as u128) << (3 * bit + 2);
            }
            out
        }

        // Single-bit sweeps across every coordinate position and axis.
        for bit in 0..16u32 {
            let v = 1u16 << bit;
            for c in [[v, 0, 0], [0, v, 0], [0, 0, v], [v, v, v]] {
                let want = ref_u128(c.map(|w| w as u32)) as u64;
                assert_eq!(morton_coord16_to_index_scalar(c), want, "s16 {c:?}");
                assert_eq!(morton_coord16_to_index(c), want, "d16 {c:?}");
            }
        }
        for bit in 0..32u32 {
            let v = 1u32 << bit;
            for c in [[v, 0, 0], [0, v, 0], [0, 0, v], [v, v, v]] {
                let want = ref_u128(c);
                assert_eq!(morton_coord24_to_index_scalar(c), want, "s24 {c:?}");
                assert_eq!(morton_coord24_to_index(c), want, "d24 {c:?}");
                assert_eq!(morton_coord32_to_index_scalar(c), want, "s32 {c:?}");
                assert_eq!(morton_coord32_to_index(c), want, "d32 {c:?}");
            }
        }
        for bit in 0..64u32 {
            let v = 1u64 << bit;
            for c in [[v, 0, 0], [0, v, 0], [0, 0, v], [v, v, v]] {
                let want = morton_coord64_to_index_table(c);
                assert_eq!(morton_coord64_to_index_scalar(c), want, "s64 {c:?}");
                assert_eq!(morton_coord64_to_index(c), want, "d64 {c:?}");
            }
        }

        // All-ones and high-bit stress values, including u32 inputs >= 2^24.
        for c in [[u16::MAX, u16::MAX, u16::MAX], [u16::MAX, 0, u16::MAX]] {
            assert_eq!(morton_coord16_to_index(c), morton_coord16_to_index_scalar(c));
        }
        for c in [
            [u32::MAX, u32::MAX, u32::MAX],
            [0x0100_0000, 0x0200_0000, 0x8000_0000],
            [0x001f_ffff, 0x0020_0000, 0x003f_ffff],
        ] {
            let want = ref_u128(c);
            assert_eq!(morton_coord24_to_index(c), want);
            assert_eq!(morton_coord24_to_index_scalar(c), want);
            assert_eq!(morton_coord32_to_index(c), want);
            assert_eq!(morton_coord32_to_index_scalar(c), want);
        }
        for c in [[u64::MAX, u64::MAX, u64::MAX], [0x001f_ffff_0000_0000, 0x0000_03ff_ffff_ffff, u64::MAX]] {
            let want = morton_coord64_to_index_table(c);
            assert_eq!(morton_coord64_to_index(c), want);
            assert_eq!(morton_coord64_to_index_scalar(c), want);
        }

        // Deterministic xorshift64 fuzz across 1024 triples per width.
        let mut state = 0x9e37_79b9_7f4a_7c15u64;
        let mut next = || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state
        };
        for _ in 0..1024 {
            let c16 = [next() as u16, next() as u16, next() as u16];
            assert_eq!(morton_coord16_to_index(c16), morton_coord16_to_index_scalar(c16));

            let c32 = [next() as u32, next() as u32, next() as u32];
            let want32 = ref_u128(c32);
            assert_eq!(morton_coord24_to_index(c32), want32);
            assert_eq!(morton_coord24_to_index_scalar(c32), want32);
            assert_eq!(morton_coord32_to_index(c32), want32);
            assert_eq!(morton_coord32_to_index_scalar(c32), want32);

            let c64 = [next(), next(), next()];
            assert_eq!(morton_coord64_to_index(c64), morton_coord64_to_index_scalar(c64));
        }
    }
}

