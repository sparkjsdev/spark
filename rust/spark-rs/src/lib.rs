
use std::cell::RefCell;
use js_sys::{Array, Float32Array, Object, Reflect, Uint8Array, Uint16Array, Uint32Array};
use spark_lib::decoder::{ChunkReceiver, MultiDecoder, SplatEncoding, SplatFileType, SplatGetter};
#[cfg(all(feature = "spz", feature = "gsplat"))]
use spark_lib::spz::SpzEncoder;
#[cfg(feature = "gsplat")]
use spark_lib::gsplat::{GsplatSH1,GsplatSH2,GsplatSH3};
#[cfg(feature = "gsplat")]
use spark_lib::gsplat::GsplatArray as GsplatArrayInner;
#[cfg(feature = "csplat")]
use spark_lib::csplat::CsplatArray as CsplatArrayInner;
use spark_lib::tsplat::TsplatArray;
use tsify::{Tsify, Ts};
use wasm_bindgen::prelude::*;

use crate::decoder::ChunkDecoder;
#[cfg(feature = "gsplat")]
use crate::ext_splats::{ExtSplatsData, ExtSplatsResult};
#[cfg(feature = "csplat")]
use crate::packed_splats::{PackedSplatsData, PackedSplatsResult};

mod raycast;
use raycast::{raycast_packed_ellipsoids, raycast_ext_ellipsoids, RaycastEdits};

mod sort;
use sort::{sort_internal, SortBuffers, sort32_internal, Sort32Buffers};

#[cfg(feature = "gsplat")]
mod transform;
#[cfg(feature = "gsplat")]
use transform::{transform_gsplatarray, TransformOptions};

mod decoder;
mod serde_utils;
#[cfg(feature = "csplat")]
mod packed_splats;
#[cfg(feature = "gsplat")]
mod ext_splats;

mod lod_tree;

#[wasm_bindgen(start)]
pub fn wasm_start() {
    console_error_panic_hook::set_once();
}

#[wasm_bindgen]
pub fn simd_enabled() -> bool {
    cfg!(target_feature = "simd128")
}

thread_local! {
    static SORT_BUFFERS: RefCell<SortBuffers> = RefCell::new(SortBuffers::default());
    static SORT32_BUFFERS: RefCell<Sort32Buffers> = RefCell::new(Sort32Buffers::default());
}

macro_rules! stub_fn {
    ($pred:meta, $name:ident) => {
        #[cfg(not($pred))]
        #[wasm_bindgen(variadic)]
        pub fn $name(_args: &JsValue) -> Result<Object, JsValue> {
            Err(JsValue::from(&format!("'{}' is disabled in this build, it requires: {}", stringify!($name), stringify!($pred))))
        }
    };
}

#[wasm_bindgen]
pub fn sort_splats(
    num_splats: u32, readback: Uint16Array, ordering: Uint32Array,
) -> u32 {
    let max_splats = readback.length() as usize;

    let active_splats = SORT_BUFFERS.with_borrow_mut(|buffers| {
        buffers.ensure_size(max_splats);
        let sub_readback = readback.subarray(0, num_splats);
        sub_readback.copy_to(&mut buffers.readback[..num_splats as usize]);

        let active_splats = match sort_internal(buffers, num_splats as usize) {
            Ok(active_splats) => active_splats,
            Err(err) => {
                wasm_bindgen::throw_str(&err.to_string());
            }
        };

        if active_splats > 0 {
            // Copy out ordering result
            let subarray = &buffers.ordering[..active_splats as usize];
            ordering.subarray(0, active_splats).copy_from(subarray);
        }
        active_splats
    });

    active_splats
}

#[wasm_bindgen]
pub fn sort32_splats(
    num_splats: u32, readback: Uint32Array, ordering: Uint32Array,
) -> u32 {
    let max_splats = readback.length() as usize;

    let active_splats = SORT32_BUFFERS.with_borrow_mut(|buffers| {
        buffers.ensure_size(max_splats);
        let sub_readback = readback.subarray(0, num_splats);
        sub_readback.copy_to(&mut buffers.readback[..num_splats as usize]);

        let active_splats = match sort32_internal(buffers, max_splats, num_splats as usize) {
            Ok(active_splats) => active_splats,
            Err(err) => {
                wasm_bindgen::throw_str(&err.to_string());
            }
        };

        if active_splats > 0 {
            // Copy out ordering result
            let subarray = &buffers.ordering[..active_splats as usize];
            ordering.subarray(0, active_splats).copy_from(subarray);
        }
        active_splats
    });

    active_splats
}

#[wasm_bindgen(unchecked_return_type = "ChunkDecoderTS<PackedSplatsResult>")]
#[cfg(feature = "csplat")]
pub fn decode_to_packedsplats(
    file_type: Option<String>, path_name: Option<String>, encoding: JsValue,
    sh1_codes: Option<Uint32Array>, sh2_codes: Option<Uint32Array>, sh3_codes: Option<Uint32Array>,
) -> Result<ChunkDecoder, JsValue> {
    let encoding = if encoding.is_falsy() {
        SplatEncoding::default()
    } else {
        serde_wasm_bindgen::from_value(encoding)?
    };

    let file_type = if let Some(file_type) = file_type {
        match SplatFileType::from_enum_str(&file_type) {
            Ok(file_type) => Some(file_type),
            Err(err) => { return Err(JsValue::from(err.to_string())); },
        }
    } else {
        None
    };

    let mut splats = PackedSplatsData::new(encoding);
    splats.set_sh_codes(sh1_codes, sh2_codes, sh3_codes);

    let decoder = MultiDecoder::new(splats, file_type, path_name.as_deref());
    let on_finish = |receiver: Box<dyn ChunkReceiver>| {
        let decoder: Box<MultiDecoder<PackedSplatsData>> = receiver.into_any().downcast().unwrap();
        let file_type = decoder.file_type;
        let mut object = decoder.into_splats().into_splat_object();
        object.extra.file_type = file_type;
        Ok(serde_wasm_bindgen::to_value(&object).unwrap())
    };

    let decoder = ChunkDecoder::new(Box::new(decoder), Box::new(on_finish));
    Ok(decoder)
}
stub_fn!(feature = "csplat", decode_to_packedsplats);

#[wasm_bindgen(unchecked_return_type = "ChunkDecoderTS<ExtSplatsResult>")]
#[cfg(feature = "gsplat")]
pub fn decode_to_extsplats(
    file_type: Option<String>, path_name: Option<String>,
    sh1_codes: Option<Uint32Array>, sh2_codes: Option<Uint32Array>, sh3_codes: Option<Array>,
) -> Result<ChunkDecoder, JsValue> {
    let file_type = if let Some(file_type) = file_type {
        match SplatFileType::from_enum_str(&file_type) {
            Ok(file_type) => Some(file_type),
            Err(err) => { return Err(JsValue::from(err.to_string())); },
        }
    } else {
        None
    };

    let mut splats = ExtSplatsData::new();
    splats.set_sh_codes(sh1_codes, sh2_codes, sh3_codes);

    let decoder = MultiDecoder::new(splats, file_type, path_name.as_deref());
    let on_finish = |receiver: Box<dyn ChunkReceiver>| {
        let decoder: Box<MultiDecoder<ExtSplatsData>> = receiver.into_any().downcast().unwrap();
        let file_type = decoder.file_type;
        let mut object = decoder.into_splats().into_splat_object();
        object.extra.file_type = file_type;
        Ok(serde_wasm_bindgen::to_value(&object).unwrap())
    };

    let decoder = ChunkDecoder::new(Box::new(decoder), Box::new(on_finish));
    Ok(decoder)
}
stub_fn!(feature = "gsplat", decode_to_extsplats);

#[wasm_bindgen]
#[allow(non_snake_case)]
#[cfg(feature = "gsplat")]
pub struct GsplatArray {
    pub numSplats: usize,
    pub maxShDegree: usize,
    inner: GsplatArrayInner,
}

#[cfg(feature = "gsplat")]
impl GsplatArray {
    pub fn new(inner: GsplatArrayInner) -> Self {
        Self {
            numSplats: inner.len(),
            maxShDegree: inner.max_sh_degree,
            inner,
        }
    }
}


#[wasm_bindgen]
#[cfg(feature = "gsplat")]
impl GsplatArray {
    pub fn len(&self) -> usize {
        self.inner.len()
    }

    pub fn has_lod(&self) -> bool {
        self.inner.has_lod_tree()
    }

    // pub fn quick_lod(&mut self, lod_base: f32, merge_filter: bool) {
    //     spark_lib::quick_lod::compute_lod_tree(&mut self.inner, lod_base, merge_filter, |s| web_sys::console::log_1(&JsValue::from(s)));
    //     // spark_lib::quick_lod::compute_lod_tree(&mut self.inner, lod_base, merge_filter, |_s| {});
    // }

    #[cfg(feature = "tiny_lod")]
    pub fn tiny_lod(&mut self, lod_base: f32, merge_filter: bool) {
        // let log = |s: &str| web_sys::console::log_1(&JsValue::from(s));
        let log = |_s: &str| {};
        self.inner.remove_invalid();
        spark_lib::tiny_lod::compute_lod_tree(&mut self.inner, lod_base, merge_filter, log);
        self.inner.encode_lod_opacity();
        spark_lib::chunk_tree::chunk_tree(&mut self.inner, 0, log);
    }

    #[cfg(feature = "bhatt_lod")]
    pub fn bhatt_lod(&mut self, lod_base: f32) {
        // let log = |s: &str| web_sys::console::log_1(&JsValue::from(s));
        let log = |_s: &str| {};
        self.inner.remove_invalid();
        spark_lib::bhatt_lod::compute_lod_tree(&mut self.inner, lod_base, log);
        self.inner.encode_lod_opacity();
        spark_lib::chunk_tree::chunk_tree(&mut self.inner, 0, log);
    }

    #[cfg(feature = "csplat")]
    pub fn to_packedsplats(&self, encoding: JsValue) -> Result<Ts<PackedSplatsResult>, JsValue> {
        let encoding = if encoding.is_falsy() {
            None
        } else {
            Some(serde_wasm_bindgen::from_value(encoding)?)
        };
        let splats = match PackedSplatsData::new_from_tsplat_array(&self.inner, encoding) {
            Err(err) => { return Err(JsValue::from(err.to_string())); },
            Ok(splats) => splats,
        };
        splats.into_splat_object().into_ts().map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[cfg(feature = "csplat")]
    pub fn to_packedsplats_lod(&self, encoding: JsValue) -> Result<Ts<PackedSplatsResult>, JsValue> {
        let encoding = if encoding.is_falsy() {
            None
        } else {
            Some(serde_wasm_bindgen::from_value(encoding)?)
        };
        let splats = match PackedSplatsData::new_from_tsplat_array_lod(&self.inner, encoding) {
            Err(err) => { return Err(JsValue::from(err.to_string())); },
            Ok(splats) => splats,
        };
        splats.into_splat_object().into_ts().map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[cfg(feature = "gsplat")]
    pub fn to_extsplats(&self) -> Result<Ts<ExtSplatsResult>, JsValue> {
        let splats = match ExtSplatsData::new_from_tsplat_array(&self.inner) {
            Err(err) => { return Err(JsValue::from(err.to_string())); },
            Ok(splats) => splats,
        };
        splats.into_splat_object().into_ts().map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[cfg(feature = "gsplat")]
    pub fn to_extsplats_lod(&self) -> Result<Ts<ExtSplatsResult>, JsValue> {
        let splats = match ExtSplatsData::new_from_tsplat_array_lod(&self.inner) {
            Err(err) => { return Err(JsValue::from(err.to_string())); },
            Ok(splats) => splats,
        };
        splats.into_splat_object().into_ts().map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn inject_rgba8(&mut self, rgba: Uint8Array) {
        self.inner.inject_rgba8(&rgba.to_vec());
    }

    pub fn transform(&mut self, transform: JsValue) -> Result<(), JsValue> {
        let transform_options: TransformOptions = serde_wasm_bindgen::from_value(transform)?;
        transform_gsplatarray(&mut self.inner, transform_options);
        Ok(())
    }

    pub fn concat(&mut self, other: &mut GsplatArray) -> Result<(), JsValue> {
        for i in 0..other.inner.len() {
            let sh1 = if other.maxShDegree >= 1 { other.inner.sh1[i].clone() } else { GsplatSH1::default() };
            let sh2 = if other.maxShDegree >= 2 { other.inner.sh2[i].clone() } else { GsplatSH2::default() };
            let sh3 = if other.maxShDegree >= 3 { other.inner.sh3[i].clone() } else { GsplatSH3::default() };
            self.inner.push_splat(other.inner.get(i).clone(), Some(sh1), Some(sh2), Some(sh3));
        }
        Ok(())
    }

    #[cfg(feature = "spz")]
    pub fn encode_to_spz(mut self, max_sh: u32, fractional_bits: u8, version: Option<u32>) -> Result<Uint8Array, JsValue> {
        self.inner.clamp_sh_degree(max_sh as usize);
        self.maxShDegree = self.inner.max_sh_degree;
        let mut encoder = SpzEncoder::new(self.inner).with_max_sh(max_sh as usize).with_fractional_bits(fractional_bits);
        if let Some(version) = version {
            encoder = encoder.with_version(version);
        }
        let encoded = match encoder.encode() {
            Err(err) => { return Err(JsValue::from(err.to_string())); },
            Ok(encoded) => encoded
        };
        Ok(Uint8Array::from(encoded.as_slice()))
    }
}

#[wasm_bindgen(unchecked_return_type = "ChunkDecoderTS<GsplatArray>")]
#[cfg(feature = "gsplat")]
pub fn decode_to_gsplatarray(file_type: Option<String>, path_name: Option<String>) -> Result<ChunkDecoder, JsValue> {
    let file_type = if let Some(file_type) = file_type {
        match SplatFileType::from_enum_str(&file_type) {
            Ok(file_type) => Some(file_type),
            Err(err) => { return Err(JsValue::from(err.to_string())); },
        }
    } else {
        None
    };

    let splats = GsplatArrayInner::new();
    let decoder = MultiDecoder::new(splats, file_type, path_name.as_deref());
    let on_finish = |receiver: Box<dyn ChunkReceiver>| {
        let decoder: Box<MultiDecoder<GsplatArrayInner>> = receiver.into_any().downcast().unwrap();
        let gsplats = GsplatArray::new(decoder.into_splats());
        Ok(JsValue::from(gsplats))
    };

    let decoder = ChunkDecoder::new(Box::new(decoder), Box::new(on_finish));
    Ok(decoder)
}
stub_fn!(feature = "gsplat", decode_to_gsplatarray);

#[wasm_bindgen]
#[cfg(all(feature = "csplat", feature = "gsplat"))]
pub fn packedsplats_to_gsplatarray(num_splats: u32, packed: Uint32Array, extra: Option<Object>, encoding: JsValue) -> Result<GsplatArray, JsValue> {
    let encoding = if encoding.is_falsy() {
        SplatEncoding::default()
    } else {
        serde_wasm_bindgen::from_value(encoding)?
    };
    let mut receiver = match PackedSplatsData::from_js_arrays(packed, num_splats as usize, extra.as_ref(), encoding) {
        Ok(receiver) => receiver,
        Err(err) => { return Err(JsValue::from(err.to_string())); }
    };
    let splats = match receiver.to_gsplat_array() {
        Ok(inner) => inner,
        Err(err) => { return Err(JsValue::from(err.to_string())); }
    };
    Ok(GsplatArray::new(splats))
}
stub_fn!(all(feature = "csplat", feature = "gsplat"), packedsplats_to_gsplatarray);

#[wasm_bindgen]
#[allow(non_snake_case)]
#[cfg(feature = "csplat")]
pub struct CsplatArray {
    pub numSplats: usize,
    pub maxShDegree: usize,
    inner: CsplatArrayInner,
}

#[cfg(feature = "csplat")]
impl CsplatArray {
    pub fn new(inner: CsplatArrayInner) -> Self {
        Self {
            numSplats: inner.len(),
            maxShDegree: inner.max_sh_degree,
            inner,
        }
    }
}

#[wasm_bindgen]
#[cfg(feature = "csplat")]
impl CsplatArray {
    pub fn len(&self) -> usize {
        self.inner.len()
    }

    pub fn has_lod(&self) -> bool {
        self.inner.has_children()
    }

    #[cfg(feature = "tiny_lod")]
    pub fn tiny_lod(&mut self, lod_base: f32, merge_filter: bool) {
        // let log = |s: &str| web_sys::console::log_1(&JsValue::from(s));
        let log = |_s: &str| {};
        self.inner.remove_invalid();
        spark_lib::tiny_lod::compute_lod_tree(&mut self.inner, lod_base, merge_filter, log);
        self.inner.encode_lod_opacity();
        spark_lib::chunk_tree::chunk_tree(&mut self.inner, 0, log);
    }

    #[cfg(feature = "bhatt_lod")]
    pub fn bhatt_lod(&mut self, lod_base: f32) {
        // let log = |s: &str| web_sys::console::log_1(&JsValue::from(s));
        let log = |_s: &str| {};
        self.inner.remove_invalid();
        spark_lib::bhatt_lod::compute_lod_tree(&mut self.inner, lod_base, log);
        self.inner.encode_lod_opacity();
        spark_lib::chunk_tree::chunk_tree(&mut self.inner, 0, log);
    }

    pub fn to_packedsplats(&self) -> Result<Ts<PackedSplatsResult>, JsValue> {
        let encoding = self.inner.encoding.clone();
        let splats = match PackedSplatsData::new_from_tsplat_array(&self.inner, encoding) {
            Err(err) => { return Err(JsValue::from(err.to_string())); },
            Ok(splats) => splats,
        };
        splats.into_splat_object().into_ts().map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn to_packedsplats_lod(&self) -> Result<Ts<PackedSplatsResult>, JsValue> {
        let encoding = self.inner.encoding.clone();
        let splats = match PackedSplatsData::new_from_tsplat_array_lod(&self.inner, encoding) {
            Err(err) => { return Err(JsValue::from(err.to_string())); },
            Ok(splats) => splats,
        };
        splats.into_splat_object().into_ts().map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[cfg(feature = "gsplat")]
    pub fn to_extsplats(&self) -> Result<Ts<ExtSplatsResult>, JsValue> {
        let splats = match ExtSplatsData::new_from_tsplat_array(&self.inner) {
            Err(err) => { return Err(JsValue::from(err.to_string())); },
            Ok(splats) => splats,
        };
        splats.into_splat_object().into_ts().map_err(|e| JsValue::from_str(&e.to_string()))
    }

    #[cfg(feature = "gsplat")]
    pub fn to_extsplats_lod(&self) -> Result<Ts<ExtSplatsResult>, JsValue> {
        let splats = match ExtSplatsData::new_from_tsplat_array_lod(&self.inner) {
            Err(err) => { return Err(JsValue::from(err.to_string())); },
            Ok(splats) => splats,
        };
        splats.into_splat_object().into_ts().map_err(|e| JsValue::from_str(&e.to_string()))
    }

    pub fn inject_rgba8(&mut self, rgba: Uint8Array) {
        self.inner.inject_rgba8(&rgba.to_vec());
    }
}

#[wasm_bindgen(unchecked_return_type = "ChunkDecoderTS<CsplatArray>")]
#[cfg(feature = "csplat")]
pub fn decode_to_csplatarray(file_type: Option<String>, path_name: Option<String>, encoding: JsValue) -> Result<ChunkDecoder, JsValue> {
    let file_type = if let Some(file_type) = file_type {
        match SplatFileType::from_enum_str(&file_type) {
            Ok(file_type) => Some(file_type),
            Err(err) => { return Err(JsValue::from(err.to_string())); },
        }
    } else {
        None
    };

    let encoding = if encoding.is_falsy() {
        None
    } else {
        Some(serde_wasm_bindgen::from_value(encoding)?)
    };
    let splats = CsplatArrayInner::new_encoding(encoding);
    let decoder = MultiDecoder::new(splats, file_type, path_name.as_deref());
    let on_finish = |receiver: Box<dyn ChunkReceiver>| {
        let decoder: Box<MultiDecoder<CsplatArrayInner>> = receiver.into_any().downcast().unwrap();
        let gsplats = CsplatArray::new(decoder.into_splats());
        Ok(JsValue::from(gsplats))
    };

    let decoder = ChunkDecoder::new(Box::new(decoder), Box::new(on_finish));
    Ok(decoder)
}
stub_fn!(feature = "csplat", decode_to_csplatarray);

#[wasm_bindgen]
#[cfg(feature = "csplat")]
pub fn packedsplats_to_csplatarray(num_splats: u32, packed: Uint32Array, extra: Option<Object>, encoding: JsValue) -> Result<CsplatArray, JsValue> {
    let encoding = if encoding.is_falsy() {
        SplatEncoding::default()
    } else {
        serde_wasm_bindgen::from_value(encoding)?
    };
    let mut receiver = match PackedSplatsData::from_js_arrays(packed, num_splats as usize, extra.as_ref(), encoding) {
        Ok(receiver) => receiver,
        Err(err) => { return Err(JsValue::from(err.to_string())); }
    };
    let splats = match receiver.to_csplat_array() {
        Ok(inner) => inner,
        Err(err) => { return Err(JsValue::from(err.to_string())); }
    };
    Ok(CsplatArray::new(splats))
}

#[wasm_bindgen]
#[cfg(feature = "gsplat")]
pub fn extsplats_to_gsplatarray(num_splats: u32, ext1: Uint32Array, ext2: Uint32Array, extra: Option<Object>) -> Result<GsplatArray, JsValue> {
    let mut receiver = match ExtSplatsData::from_js_arrays([ext1, ext2], num_splats as usize, extra.as_ref()) {
        Ok(receiver) => receiver,
        Err(err) => { return Err(JsValue::from(err.to_string())); }
    };
    let splats = match receiver.to_gsplat_array() {
        Ok(inner) => inner,
        Err(err) => { return Err(JsValue::from(err.to_string())); }
    };
    Ok(GsplatArray::new(splats))
}
stub_fn!(feature = "gsplat", extsplats_to_gsplatarray);

#[wasm_bindgen]
#[cfg(all(feature = "csplat", feature = "tiny_lod"))]
pub fn tiny_lod_packedsplats(num_splats: u32, packed: Uint32Array, extra: Option<Object>, lod_base: f32, merge_filter: bool, rgba: Option<Uint8Array>, encoding: JsValue) -> Result<Ts<PackedSplatsResult>, JsValue> {
    let mut gs = packedsplats_to_csplatarray(num_splats, packed, extra, encoding)?;
    if let Some(rgba) = rgba {
        gs.inject_rgba8(rgba);
    }
    gs.tiny_lod(lod_base, merge_filter);
    gs.to_packedsplats_lod()
}
stub_fn!(all(feature = "csplat", feature = "tiny_lod"), tiny_lod_packedsplats);

#[wasm_bindgen]
#[cfg(all(feature = "csplat", feature = "bhatt_lod"))]
pub fn bhatt_lod_packedsplats(num_splats: u32, packed: Uint32Array, extra: Option<Object>, lod_base: f32, rgba: Option<Uint8Array>, encoding: JsValue) -> Result<Ts<PackedSplatsResult>, JsValue> {
    let mut gs = packedsplats_to_csplatarray(num_splats, packed, extra, encoding)?;
    if let Some(rgba) = rgba {
        gs.inject_rgba8(rgba);
    }
    gs.bhatt_lod(lod_base);
    gs.to_packedsplats_lod()
}
stub_fn!(all(feature = "csplat", feature = "bhatt_lod"), bhatt_lod_packedsplats);

#[wasm_bindgen]
#[cfg(all(feature = "gsplat", feature = "tiny_lod"))]
pub fn tiny_lod_extsplats(num_splats: u32, ext1: Uint32Array, ext2: Uint32Array, extra: Option<Object>, lod_base: f32, merge_filter: bool, rgba: Option<Uint8Array>) -> Result<Ts<ExtSplatsResult>, JsValue> {
    let mut gs = extsplats_to_gsplatarray(num_splats, ext1, ext2, extra)?;
    if let Some(rgba) = rgba {
        gs.inject_rgba8(rgba);
    }
    gs.tiny_lod(lod_base, merge_filter);
    gs.to_extsplats_lod()
}
stub_fn!(all(feature = "gsplat", feature = "tiny_lod"), tiny_lod_extsplats);

#[wasm_bindgen]
#[cfg(all(feature = "gsplat", feature = "bhatt_lod"))]
pub fn bhatt_lod_extsplats(num_splats: u32, ext1: Uint32Array, ext2: Uint32Array, extra: Option<Object>, lod_base: f32, rgba: Option<Uint8Array>) -> Result<Ts<ExtSplatsResult>, JsValue> {
    let mut gs = extsplats_to_gsplatarray(num_splats, ext1, ext2, extra)?;
    if let Some(rgba) = rgba {
        gs.inject_rgba8(rgba);
    }
    gs.bhatt_lod(lod_base);
    gs.to_extsplats_lod()
}
stub_fn!(all(feature = "gsplat", feature = "bhatt_lod"), bhatt_lod_extsplats);

const RAYCAST_BUFFER_COUNT: usize = 65536;

thread_local! {
    static RAYCAST_BUFFERS: RefCell<(Vec<u32>, Vec<u32>, Vec<f32>)> = RefCell::new((vec![0; RAYCAST_BUFFER_COUNT * 4], vec![0; RAYCAST_BUFFER_COUNT * 4], vec![0.0; RAYCAST_BUFFER_COUNT]));
}

#[wasm_bindgen]
pub fn get_raycast_buffer() -> Uint32Array {
    RAYCAST_BUFFERS.with_borrow_mut(|(buffer, _, _)| {
        unsafe { Uint32Array::view(buffer) }
    })
}

#[wasm_bindgen]
pub fn get_raycast_buffer2() -> Uint32Array {
    RAYCAST_BUFFERS.with_borrow_mut(|(_, buffer, _)| {
        unsafe { Uint32Array::view(buffer) }
    })
}

// Edits to apply before raycasting, or None if there are none (empty `edits`).
// See RaycastEdits for the layout.
fn raycast_edits<'a>(
    object_to_world: &[f32], world_to_object: &[f32], edits: &'a [u32], sdfs: &'a [u32],
) -> Option<RaycastEdits<'a>> {
    if edits.is_empty() {
        return None;
    }
    Some(RaycastEdits {
        object_to_world: object_to_world.try_into().expect("object_to_world must have 16 elements"),
        world_to_object: world_to_object.try_into().expect("world_to_object must have 16 elements"),
        edits,
        sdfs,
    })
}

#[wasm_bindgen]
pub fn raycast_packed_buffer(
    origin_x: f32, origin_y: f32, origin_z: f32,
    dir_x: f32, dir_y: f32, dir_z: f32,
    min_opacity: f32, near: f32, far: f32,
    count: u32,
    ln_scale_min: f32, ln_scale_max: f32, lod_opacity: bool,
    object_to_world: &[f32], world_to_object: &[f32], edits: &[u32], sdfs: &[u32],
) -> Float32Array {
    let edits = raycast_edits(object_to_world, world_to_object, edits, sdfs);
    RAYCAST_BUFFERS.with_borrow_mut(|(buffer, _, distances)| {
        let encoding = SplatEncoding {
            ln_scale_min,
            ln_scale_max,
            lod_opacity,
            ..Default::default()
        };

        distances.clear();
        let subbuffer = &buffer[0..(4 * count as usize)];
        raycast_packed_ellipsoids(
            subbuffer, distances,
            [origin_x, origin_y, origin_z], [dir_x, dir_y, dir_z],
            min_opacity, near, far, &encoding, edits.as_ref(),
        );

        unsafe { Float32Array::view(distances) }
    })
}

#[wasm_bindgen]
pub fn raycast_ext_buffers(
    origin_x: f32, origin_y: f32, origin_z: f32,
    dir_x: f32, dir_y: f32, dir_z: f32,
    min_opacity: f32, near: f32, far: f32,
    count: u32,
    object_to_world: &[f32], world_to_object: &[f32], edits: &[u32], sdfs: &[u32],
) -> Float32Array {
    let edits = raycast_edits(object_to_world, world_to_object, edits, sdfs);
    RAYCAST_BUFFERS.with_borrow_mut(|(buffer, buffer2, distances)| {
        distances.clear();
        let subbuffer = &buffer[0..(4 * count as usize)];
        let subbuffer2 = &buffer2[0..(4 * count as usize)];
        raycast_ext_ellipsoids(
            subbuffer, subbuffer2, distances,
            [origin_x, origin_y, origin_z], [dir_x, dir_y, dir_z],
            min_opacity, near, far, edits.as_ref(),
        );

        unsafe { Float32Array::view(distances) }
    })
}

#[wasm_bindgen]
pub fn raycast_packed_splats(
    origin_x: f32, origin_y: f32, origin_z: f32,
    dir_x: f32, dir_y: f32, dir_z: f32,
    min_opacity: f32, near: f32, far: f32,
    num_splats: u32, packed_splats: Uint32Array,
    ln_scale_min: f32, ln_scale_max: f32, lod_opacity: bool,
) -> Float32Array {
    let mut distances = Vec::<f32>::new();
    let encoding = SplatEncoding {
        ln_scale_min,
        ln_scale_max,
        lod_opacity,
        ..Default::default()
    };

    RAYCAST_BUFFERS.with_borrow_mut(|(buffer, _, _)| {
        let mut base = 0;
        while base < num_splats {
            let chunk_size = (RAYCAST_BUFFER_COUNT as u32).min(num_splats - base);
            let subarray = packed_splats.subarray(4 * base, 4 * (base + chunk_size));
            let subbuffer = &mut buffer[0..(4 * chunk_size as usize)];
            subarray.copy_to(subbuffer);

            raycast_packed_ellipsoids(
                subbuffer, &mut distances,
                [origin_x, origin_y, origin_z], [dir_x, dir_y, dir_z],
                min_opacity, near, far, &encoding, None,
            );

            base += chunk_size;
        }
    });

    let output = Float32Array::new_with_length(distances.len() as u32);
    output.copy_from(&distances);
    output
}

#[wasm_bindgen]
#[cfg(feature = "rad")]
pub fn decode_rad_header(bytes: Uint8Array) -> Result<JsValue, JsValue> {
    let bytes = bytes.to_vec();
    let meta_chunks_start = match spark_lib::rad::decode_rad_header(&bytes) {
        Ok(meta_chunks_start) => meta_chunks_start,
        Err(err) => { return Err(JsValue::from(err.to_string())); }
    };
    if let Some((meta, chunks_start)) = meta_chunks_start {
        let object = js_sys::Object::new();
        Reflect::set(&object, &JsValue::from_str("meta"), &serde_wasm_bindgen::to_value(&meta)?)?;
        Reflect::set(&object, &JsValue::from_str("chunksStart"), &JsValue::from_f64(chunks_start as f64))?;
        Ok(JsValue::from(object))
    } else {
        Ok(JsValue::null())
    }
}
stub_fn!(feature = "rad", decode_rad_header);
