import * as THREE from "three";
import { describe, expect, test, vi } from "vitest";
import { PackedSplats } from "../../src/PackedSplats.js";
import { SplatLoader } from "../../src/SplatLoader.js";
import { DEFAULT_SPLAT_ENCODING } from "../../src/defines.js";

const url = "https://assets.invalid/scene.spz";
const requestHeader = { Authorization: "Bearer token" };

// Returns the loader a load goes through, as it was when the load started.
function spyOnLoad() {
  const load = vi
    .spyOn(SplatLoader.prototype, "loadInternalAsync")
    .mockResolvedValue(undefined as never);
  return () => load.mock.contexts[0] as SplatLoader;
}

describe("PackedSplats credentials", () => {
  test("sets both options on its loader", async () => {
    const loader = spyOnLoad();
    await new PackedSplats({ url, withCredentials: true, requestHeader })
      .initialized;
    expect(loader().withCredentials).toBe(true);
    expect(loader().requestHeader).toEqual(requestHeader);
  });

  test("keeps the loader defaults when the options are unset", async () => {
    const loader = spyOnLoad();
    await new PackedSplats({ url }).initialized;
    expect(loader().withCredentials).toBe(false);
    expect(loader().requestHeader).toEqual({});
  });
});

describe("PackedSplats with a custom splatEncoding", () => {
  test("reads back the splats set by setSplat and pushSplat", () => {
    const splats = new PackedSplats({
      splatEncoding: {
        ...DEFAULT_SPLAT_ENCODING,
        rgbMin: -1,
        rgbMax: 3,
        lnScaleMin: -6,
        lnScaleMax: 2,
        lodOpacity: true,
      },
    });
    const splat = [
      new THREE.Vector3(1, 2, 3),
      new THREE.Vector3(0.01, 0.1, 1),
      new THREE.Quaternion(),
      0.5,
      new THREE.Color(0.25, 0.5, 2),
    ] as const;
    splats.setSplat(0, ...splat);
    splats.pushSplat(...splat);

    for (const index of [0, 1]) {
      const { center, scales, opacity, color } = splats.getSplat(index);
      expect(center.toArray()).toEqual([1, 2, 3]);
      expect(scales.x).toBeCloseTo(0.01, 3);
      expect(scales.y).toBeCloseTo(0.1, 2);
      expect(scales.z).toBeCloseTo(1, 1);
      expect(opacity).toBeCloseTo(0.5, 2);
      expect(color.r).toBeCloseTo(0.25, 1);
      expect(color.g).toBeCloseTo(0.5, 1);
      expect(color.b).toBeCloseTo(2, 1);
    }
  });
});
