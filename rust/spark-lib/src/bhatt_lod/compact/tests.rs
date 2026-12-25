use super::*;
use crate::bhatt_lod::compute_lod_tree;
use crate::gsplat::{Gsplat, GsplatSH1, GsplatSH2, GsplatSH3};
use glam::{Quat, Vec3A};
use itertools::Itertools;

fn input(count: usize, crowded: bool) -> GsplatArray {
    let mut a = GsplatArray::new_capacity(count, 3);
    for i in 0..count {
        let v = i as f32 / 512.0;
        let color = Vec3A::new(v, v * 0.25, 0.5 - v);
        let (center, alpha, scale) = if crowded {
            (Vec3A::ZERO, if i == 0 { 0.25 } else { 0.001 }, Vec3A::ONE)
        } else {
            let x = ((i * 73) % 191) as f32;
            (Vec3A::new(x, v, (i % 7) as f32), 0.2 + v, Vec3A::new(0.1, 0.2, 1.0 - v))
        };
        a.push_splat(
            Gsplat::new(center, alpha, color, scale, Quat::from_rotation_y(v)),
            Some(GsplatSH1::new([color; 3])),
            Some(GsplatSH2::new([-color; 5])),
            Some(GsplatSH3::new([color * 2.0; 7])),
        );
    }
    a
}

fn check(a: &GsplatArray, b: &GsplatArray, tree: &CompactLod, count: usize) {
    assert_eq!(a.len(), b.len());
    assert_eq!(b.children.capacity(), 0);
    assert_eq!(tree.counts().len(), a.len());
    assert_eq!(tree.starts().len(), a.len());
    assert_eq!(a.len(), a.children.len());

    assert_eq!(a.max_sh_degree, b.max_sh_degree);
    assert_eq!([a.sh1.len(), a.sh2.len(), a.sh3.len()], [a.len(); 3]);
    let mut pending = if count > 0 { vec![0] } else { vec![] };
    let mut seen = vec![false; a.len()];
    let mut ids = Vec::new();
    while let Some(i) = pending.pop() {
        assert!(!std::mem::replace(&mut seen[i], true));
        let x = &a.splats[i];
        let y = &b.splats[i];
        assert_eq!(
            x.center.to_array().map(f32::to_bits),
            y.center.to_array().map(f32::to_bits)
        );
        assert_eq!(x.opacity.to_bits(), y.opacity.to_bits());
        assert_eq!(x.rgb.map(half::f16::to_bits), y.rgb.map(half::f16::to_bits));
        assert_eq!(x.ln_scales.map(half::f16::to_bits), y.ln_scales.map(half::f16::to_bits));
        assert_eq!(
            x.quaternion.map(half::f16::to_bits),
            y.quaternion.map(half::f16::to_bits)
        );
        assert_eq!(a.get_sh1(i).map(f32::to_bits), b.get_sh1(i).map(f32::to_bits));
        assert_eq!(a.get_sh2(i).map(f32::to_bits), b.get_sh2(i).map(f32::to_bits));
        assert_eq!(a.get_sh3(i).map(f32::to_bits), b.get_sh3(i).map(f32::to_bits));
        let (len, first) = a.get_child_count_start(i);
        assert_eq!(tree.starts()[i] as usize, first);
        assert_eq!(tree.counts()[i] as usize, len);
        assert!(a.children[i].iter().copied().eq(tree.children(i)));
        if len == 0 {
            ids.push((x.rgb[0].to_f32() * 512.0) as usize);
        }
        pending.extend(a.children[i].iter().copied());
    }
    assert!(seen.into_iter().all(|x| x));
    assert!(ids.into_iter().sorted().eq(0..count));
}

#[test]
fn compact_matches_lists_before_and_after_chunking() {
    let mut wide = false;
    let mut mixed = false;
    for crowded in [false, true] {
        for n in [1, 2, 3, 5, 9, 17, 32, 127, 257] {
            for base in [1.0, 1.75, 4.0] {
                let (mut a, mut b) = (input(n, crowded), input(n, crowded));
                compute_lod_tree(&mut a, base, |_| {});
                let mut tree = compute_compact_lod(&mut b, base, |_| {}).unwrap();
                check(&a, &b, &tree, n);
                wide |= tree.counts().iter().any(|&x| x > 4);
                mixed |= tree.counts().windows(2).any(|p| p[0] == 0 && p[1] > 0);
                crate::chunk_tree::chunk_tree(&mut a, 0, |_| {});
                tree.chunk(&mut b, |_| {});
                check(&a, &b, &tree, n);
            }
        }
    }
    assert!(wide && mixed);
}

#[test]
fn empty_or_already_populated_inputs_are_left_untouched() {
    assert!(compute_compact_lod(&mut GsplatArray::new(), 1.75, |_| {}).is_none());
    let mut a = input(3, false);
    a.prepare_children();
    a.set_children(2, &[1, 0]);
    let old = a.children.clone();
    assert!(compute_compact_lod(&mut a, 1.75, |_| {}).is_none());
    assert_eq!(a.children, old);
}

#[test]
#[should_panic(expected = "single root")]
fn partial_merge_trace_cannot_discard_a_root() {
    let mut a = input(4, false);
    finalize(&mut a, 3, vec![[0, 1]], 1.75, &|_| {});
}

#[test]
#[should_panic(expected = "exceeds RAD u16")]
fn oversized_promoted_block_is_rejected_before_narrowing() {
    // All internal nodes apart from the root are pruned.
    let n = 65536;
    let mut a = GsplatArray::new();
    a.splats.resize(
        2 * n - 1,
        Gsplat::new(Vec3A::ZERO, 0.5, Vec3A::ONE, Vec3A::ONE, Quat::IDENTITY),
    );
    let pairs = (0..n - 1)
        .map(|i| [if i == 0 { 0 } else { (n + i - 1) as u32 }, (i + 1) as u32])
        .collect();
    finalize(&mut a, n, pairs, 1.75, &|_| {});
}

#[test]
fn consumed_permutation_keeps_columns_in_sync() {
    for degree in 0..=3 {
        for n in 0..=6 {
            for mut order in (0..n).permutations(n) {
                let mut a = input(n, false);
                let mut b = input(n, false);
                a.clamp_sh_degree(degree);
                b.clamp_sh_degree(degree);
                a.permute(&order);
                let mut ids = (0..n).collect_vec();
                let expected = order.clone();
                permute_rows(&mut b, &mut order, |i, j| ids.swap(i, j));
                assert_eq!(ids, expected);
                assert!(order.iter().copied().eq(0..n));
                for i in 0..n {
                    assert_eq!(a.splats[i].center, b.splats[i].center);
                    if degree >= 1 { assert_eq!(a.sh1[i].0, b.sh1[i].0); }
                    if degree >= 2 { assert_eq!(a.sh2[i].0, b.sh2[i].0); }
                    if degree >= 3 { assert_eq!(a.sh3[i].0, b.sh3[i].0); }
                }
            }
        }
    }
}

#[test]
#[should_panic(expected = "duplicate permutation index")]
fn repeated_source_cannot_loop_forever() {
    permute_rows(&mut input(3, false), &mut [1, 2, 1], |_, _| {});
}
