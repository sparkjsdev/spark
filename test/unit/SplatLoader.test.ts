import { gzipSync } from "fflate";
import { describe, expect, test } from "vitest";
import { getSplatFileType } from "../../src/SplatLoader.js";
import { SplatFileType } from "../../src/defines.js";

// Place `bytes` in the middle of a larger buffer and return a view of just
// those bytes, the way a caller slicing a bundle or a Node Buffer would.
function viewAtOffset(bytes: Uint8Array, offset = 7): Uint8Array {
  const backing = new Uint8Array(offset + bytes.length + 5).fill(0xee);
  backing.set(bytes, offset);
  return backing.subarray(offset, offset + bytes.length);
}

const ascii = (s: string) => new TextEncoder().encode(s);
const PLY = ascii("ply\nformat binary_little_endian 1.0\nend_header\n");
const RAD = ascii("RAD0rest-of-file");
const NGSP = new Uint8Array([0x4e, 0x47, 0x53, 0x50, 4, 0, 0, 0]);
const SPZ_GZIP = gzipSync(new Uint8Array([...NGSP, 0, 0, 0, 0]));

describe("getSplatFileType", () => {
  test.each([
    ["PLY", PLY, SplatFileType.PLY],
    ["RAD", RAD, SplatFileType.RAD],
    ["SPZ v4", NGSP, SplatFileType.SPZ],
    ["gzipped SPZ", SPZ_GZIP, SplatFileType.SPZ],
  ])("detects %s from a standalone array", (_name, bytes, expected) => {
    expect(getSplatFileType(bytes)).toBe(expected);
  });

  test.each([
    ["PLY", PLY, SplatFileType.PLY],
    ["RAD", RAD, SplatFileType.RAD],
    ["SPZ v4", NGSP, SplatFileType.SPZ],
    ["gzipped SPZ", SPZ_GZIP, SplatFileType.SPZ],
  ])(
    "detects %s from a view into a larger buffer",
    (_name, bytes, expected) => {
      expect(getSplatFileType(viewAtOffset(bytes))).toBe(expected);
    },
  );

  test("returns undefined for input shorter than a magic number", () => {
    expect(getSplatFileType(new Uint8Array([0x70, 0x6c]))).toBeUndefined();
    expect(
      getSplatFileType(viewAtOffset(new Uint8Array([0x70]))),
    ).toBeUndefined();
  });
});
