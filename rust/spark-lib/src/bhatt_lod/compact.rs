//! Binary pairs are indexed by parent - leaf_count. After pruning each retained
//! sibling group is contiguous, so the final tree needs only the two RAD columns.
use crate::{
    chunk_tree,
    gsplat::GsplatArray,
    tsplat::{Tsplat, TsplatArray},
};

#[derive(Default)]
pub struct CompactLod {
    starts: Vec<u32>,
    counts: Vec<u16>,
}

impl CompactLod {
    pub fn counts(&self) -> &[u16] {
        &self.counts
    }
    pub fn starts(&self) -> &[u32] {
        &self.starts
    }

    fn children(&self, parent: usize) -> std::ops::Range<usize> {
        let start = self.starts[parent] as usize;
        start..start + self.counts[parent] as usize
    }

    /// Use the same priority queue and chunk boundaries as the list path.
    /// A parent is expanded once, so its old start can be replaced immediately.
    pub fn chunk(&mut self, splats: &mut GsplatArray, log: impl Fn(&str)) {
        assert_eq!(splats.len(), self.starts.len());
        assert_eq!(splats.len(), self.counts.len());
        assert!(splats.children.is_empty());
        if self.starts.is_empty() {
            return;
        }
        let mut order = chunk_tree::chunk_order(
            splats,
            0,
            log,
            self,
            |_, tree, p| tree.children(p),
            |_, tree, p, range| {
                debug_assert_eq!(range.len(), tree.counts[p] as usize);
                tree.starts[p] = if range.is_empty() {
                    0
                } else {
                    u32::try_from(range.start).unwrap()
                };
            },
        );
        // Child starts already use the new numbering. Move their parent rows once.
        permute_rows(splats, &mut order, |a, b| {
            self.starts.swap(a, b);
            self.counts.swap(a, b);
        });
    }
}

// Consume a complete destination-to-source permutation. Every column moves
// with the same row. Completed positions are marked by the identity mapping.
fn permute_rows(splats: &mut GsplatArray, order: &mut [usize], mut extra: impl FnMut(usize, usize)) {
    assert_eq!(splats.len(), order.len());
    assert!(splats.children.is_empty());
    let sh1 = !splats.sh1.is_empty();
    let sh2 = !splats.sh2.is_empty();
    let sh3 = !splats.sh3.is_empty();
    for len in [splats.sh1.len(), splats.sh2.len(), splats.sh3.len()] {
        assert!(len == 0 || len == order.len());
    }
    for first in 0..order.len() {
        let mut dest = first;
        while order[dest] != first {
            let src = order[dest];
            assert_ne!(src, dest, "duplicate permutation index");
            order[dest] = dest;
            splats.splats.swap(dest, src);
            if sh1 { splats.sh1.swap(dest, src); }
            if sh2 { splats.sh2.swap(dest, src); }
            if sh3 { splats.sh3.swap(dest, src); }
            extra(dest, src);
            dest = src;
        }
        order[dest] = dest;
    }
}

/// Build a tree alongside the reordered attributes. None leaves the input
/// untouched so a caller with existing edges can use the generic entry point.
pub fn compute_compact_lod(splats: &mut GsplatArray, lod_base: f32, log: impl Fn(&str)) -> Option<CompactLod> {
    if splats.has_children() || splats.len() == 0 {
        return None;
    }
    let leaves = splats.len();
    let nodes = leaves.checked_add(leaves - 1)?;
    u32::try_from(nodes).ok()?;
    // Respect both the original permutation's usize width and Vec's byte limit.
    if nodes > isize::MAX as usize / std::mem::size_of::<usize>() {
        return None;
    }
    Some(super::build(
        splats,
        &log,
        |_| Vec::<[u32; 2]>::with_capacity(leaves - 1),
        |s, pairs, pair| {
            let parent = s.merge_attributes(&pair, 0.0);
            debug_assert_eq!(parent, leaves + pairs.len());
            debug_assert!(pair.iter().all(|&c| c < parent));
            pairs.push(pair.map(|c| u32::try_from(c).unwrap()));
            parent
        },
        |s, n, pairs| finalize(s, n, pairs, lod_base, &log),
    ))
}

// Parent IDs increase in topological order. A dropped parent returns the maximum
// of its two returned child weights, exactly as in recurse_to_output.
fn prune(splats: &GsplatArray, n: usize, pairs: &[[u32; 2]], base: f32) -> Vec<bool> {
    let weight = |i| {
        let s = splats.get(i);
        s.area() * s.opacity()
    };
    let mut keep = Vec::with_capacity(pairs.len());
    let mut scores: Vec<f32> = Vec::with_capacity(pairs.len());
    for (i, pair) in pairs.iter().enumerate() {
        let mut largest = f32::NEG_INFINITY;
        for &child in pair {
            let c = child as usize;
            largest = largest.max(if c < n { weight(c) } else { scores[c - n] });
        }
        let own = weight(n + i);
        let retained = i + 1 == pairs.len() || own >= largest * base;
        keep.push(retained);
        scores.push(if retained { own } else { largest });
    }
    keep
}

fn finalize(
    splats: &mut GsplatArray,
    n: usize,
    mut pairs: Vec<[u32; 2]>,
    base: f32,
    log: &impl Fn(&str),
) -> CompactLod {
    assert_eq!(pairs.len(), n - 1, "Bhatt merge did not produce a single root");
    let keep = prune(splats, n, &pairs, base);
    let k = n + keep.iter().filter(|&&v| v).count();
    log(&format!("Output set: {} / {}", k, splats.len()));
    log(&format!("LoD growth factor: {}", k as f32 / n as f32));
    let root = splats.len() - 1;
    let mut order = Vec::with_capacity(splats.len());
    order.push(root);
    let mut limit = splats.get(root).feature_size();
    let mut frontier = vec![root];
    let mut todo = Vec::new();
    let mut promoted = Vec::new();
    // Match recurse_indices: visit a whole sibling group in old-ID order,
    // recurse depth-first and defer nodes smaller than the current threshold.
    while !frontier.is_empty() {
        todo.extend(frontier.drain(..).rev());
        while let Some(p) = todo.pop() {
            if p < n {
                continue;
            }
            if splats.get(p).feature_size() < limit {
                frontier.push(p);
                continue;
            }
            let start = order.len();
            promoted.extend(pairs[p - n]);
            while let Some(child) = promoted.pop() {
                let c = child as usize;
                if c < n || keep[c - n] {
                    order.push(c);
                } else {
                    promoted.extend(pairs[c - n]);
                }
            }
            let group = &mut order[start..];
            group.sort_unstable();
            let count = u16::try_from(group.len()).expect("Bhatt child count exceeds RAD u16");
            // Each retained parent is expanded once. Dropped pairs are read
            // only by their nearest retained ancestor. Reuse the parent's row.
            pairs[p - n] = [u32::try_from(start).unwrap(), u32::from(count)];
            todo.extend(group.iter().rev().copied().filter(|&i| i >= n));
        }
        limit /= 4.0;
    }
    drop((frontier, todo, promoted));
    assert_eq!(order.len(), k);
    let mut tree = CompactLod {
        starts: Vec::with_capacity(k),
        counts: Vec::with_capacity(k),
    };
    for &p in &order {
        let [start, count] = if p < n { [0, 0] } else { pairs[p - n] };
        tree.starts.push(start);
        tree.counts.push(u16::try_from(count).unwrap());
    }
    drop(pairs);
    order.extend(
        keep.into_iter()
            .enumerate()
            .filter_map(|(i, saved)| (!saved).then_some(n + i)),
    );
    assert_eq!(order.len(), splats.len());
    // The K child rows are already in output order. Only the M attribute rows move.
    permute_rows(splats, &mut order, |_, _| {});
    splats.truncate(k);
    log(&format!("Truncated to output_count={}", k));
    log(&format!(
        "Average children per interior splat: {}",
        (k - 1) as f64 / (k - n) as f64
    ));
    log(&format!("Root #children: {}", tree.counts[0]));
    tree
}

#[cfg(test)]
mod tests;
