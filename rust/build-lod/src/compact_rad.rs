//! Overlay the final child columns on the existing attribute getter.
//! Other CLI paths continue to use their original getter, including Csplat.
use spark_lib::{
    bhatt_lod::CompactLod,
    decoder::{SplatEncoding, SplatGetter},
};

pub(super) struct Getter<T> {
    pub splats: T,
    pub ranges: Option<CompactLod>,
}

macro_rules! attributes {
    ($($name:ident),*) => {$(
        fn $name(&mut self, base: usize, count: usize, out: &mut [f32]) {
            self.splats.$name(base, count, out);
        }
    )*};
}

impl<T: SplatGetter> SplatGetter for Getter<T> {
    fn num_splats(&self) -> usize {
        self.splats.num_splats()
    }
    fn max_sh_degree(&self) -> usize {
        self.splats.max_sh_degree()
    }
    fn flag_antialias(&self) -> bool {
        self.splats.flag_antialias()
    }
    fn has_lod_tree(&self) -> bool {
        self.ranges.is_some() || self.splats.has_lod_tree()
    }
    fn get_encoding(&mut self) -> Option<SplatEncoding> {
        self.splats.get_encoding()
    }
    attributes!(
        get_center,
        get_opacity,
        get_rgb,
        get_scale,
        get_quat,
        get_sh1,
        get_sh2,
        get_sh3
    );

    fn get_child_count(&mut self, base: usize, count: usize, out: &mut [u16]) {
        if let Some(tree) = &self.ranges {
            out[..count].copy_from_slice(&tree.counts()[base..base + count]);
        } else {
            self.splats.get_child_count(base, count, out);
        }
    }
    fn get_child_start(&mut self, base: usize, count: usize, out: &mut [usize]) {
        if let Some(tree) = &self.ranges {
            for (dst, &start) in out[..count].iter_mut().zip(&tree.starts()[base..base + count]) {
                *dst = start as usize;
            }
        } else {
            self.splats.get_child_start(base, count, out);
        }
    }
}

#[cfg(test)]
mod tests {
    use spark_lib::{
        bhatt_lod::{compute_compact_lod, compute_lod_tree},
        chunk_tree::chunk_tree,
        decoder::ChunkReceiver,
        gsplat::{Gsplat, GsplatArray},
        rad::{RadDecoder, RadEncoder},
        tsplat::TsplatArray,
    };

    #[test]
    fn ordered_edges_survive_a_rad_chunk_boundary() {
        let mut s = GsplatArray::new();
        for i in 0..65537 {
            let center = [(i % 256) as f32, (i / 256) as f32, (i % 13) as f32].into();
            let g = Gsplat::new(center, 0.5, [0.5; 3].into(), [0.25; 3].into(), Default::default());
            s.push_splat(g, None, None, None);
        }
        let mut reference = s.clone_subset(0, s.len());
        compute_lod_tree(&mut reference, 1.75, |_| {});
        chunk_tree(&mut reference, 0, |_| {});
        let mut ranges = compute_compact_lod(&mut s, 1.75, |_| {}).unwrap();
        ranges.chunk(&mut s, |_| {});
        assert_eq!(s.children.capacity(), 0);

        s.encode_lod_opacity();
        let expected = reference.children;
        assert!(expected.iter().flatten().any(|&j| j >= 65536));
        let mut enc = RadEncoder::new(super::Getter {
            splats: s,
            ranges: Some(ranges),
        });
        enc.resolve_encoding();
        let mut data = Vec::new();
        enc.encode(&mut data).unwrap();
        let mut dec = RadDecoder::new(GsplatArray::new());
        for part in data.chunks(4093) {
            dec.push(part).unwrap();
        }
        dec.finish().unwrap();
        let out = dec.into_splats();
        assert_eq!(out.len(), expected.len());
        assert!(out.children == expected);
        assert_eq!(out.children.iter().filter(|v| v.is_empty()).count(), 65537);
        println!(
            "nodes={} leaves=65537 rad_bytes={} exact_edges=true",
            out.len(),
            data.len()
        );
    }
}
