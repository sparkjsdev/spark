import * as THREE from "three";
import { expect, test, vi } from "vitest";
import { SplatAccumulator } from "../../src/SplatAccumulator.js";
import { SplatEdit, SplatEditSdf } from "../../src/SplatEdit.js";
import type { CovSplatGenerator } from "../../src/SplatGenerator.js";
import { SplatMesh } from "../../src/SplatMesh.js";
import { dynoBlock } from "../../src/dyno/base.js";
import { CovSplat } from "../../src/dyno/splats.js";
import { stubRenderer } from "./stubs.js";

function covGenerator(): CovSplatGenerator {
  return dynoBlock({ index: "int" }, { covsplat: CovSplat }, () => ({}));
}

test.each([false, true])(
  "covSplats accumulator with extSplats %s builds a program for a covSplats mesh",
  (extSplats) => {
    const accumulator = new SplatAccumulator({ extSplats, covSplats: true });
    const { program } = accumulator.prepareProgramMaterial(
      undefined,
      covGenerator(),
    );
    expect(program).toBeTruthy();
  },
);

test.describe("global and local SplatEdit updates", () => {
  function setup() {
    const accumulator = new SplatAccumulator();
    const previous = new SplatAccumulator();
    const scene = new THREE.Scene();
    const camera = new THREE.Camera();
    const timer = new THREE.Timer();
    const renderSize = new THREE.Vector2();

    return {
      accumulator,
      scene,
      prepareGenerate: () =>
        accumulator.prepareGenerate({
          renderer: stubRenderer,
          scene,
          camera,
          sortRadial: true,
          timer,
          renderSize,
          previous,
        }),
    };
  }

  test("global SplatEdits are applied to a SplatMesh", () => {
    const { scene, prepareGenerate } = setup();

    const splatMesh = new SplatMesh();
    const spyConstructGenerator = vi.spyOn(splatMesh, "constructGenerator");
    scene.add(splatMesh);

    const globalEdit = new SplatEdit();
    scene.add(globalEdit);

    prepareGenerate();
    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);
  });

  test("local SplatEdits are applied to a SplatMesh", () => {
    const { scene, prepareGenerate } = setup();

    const splatMesh = new SplatMesh();
    const spyConstructGenerator = vi.spyOn(splatMesh, "constructGenerator");
    const localEdit = new SplatEdit();
    splatMesh.add(localEdit);
    scene.add(splatMesh);

    prepareGenerate();
    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);
  });

  test("explicitly defined local SplatEdits are applied to a SplatMesh", () => {
    const { scene, prepareGenerate } = setup();

    const splatMesh = new SplatMesh();
    const spyConstructGenerator = vi.spyOn(splatMesh, "constructGenerator");
    splatMesh.edits = [new SplatEdit()];
    scene.add(splatMesh);

    prepareGenerate();
    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);
  });

  test("no SplatEdits are applied to a SplatMesh that is not editable", () => {
    const { scene, prepareGenerate } = setup();

    const splatMesh = new SplatMesh();
    splatMesh.editable = false;
    const spyConstructGenerator = vi.spyOn(splatMesh, "constructGenerator");
    const localEdit = new SplatEdit();
    splatMesh.add(localEdit);
    scene.add(splatMesh);

    const globalEdit = new SplatEdit();
    scene.add(globalEdit);

    prepareGenerate();
    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeNull();
  });

  test("SplatMesh generator is recreated if all SplatEdits are removed", () => {
    const { scene, prepareGenerate } = setup();

    const splatMesh = new SplatMesh();
    const spyConstructGenerator = vi.spyOn(splatMesh, "constructGenerator");
    splatMesh.edits = [new SplatEdit()];
    scene.add(splatMesh);

    // Initial generate
    prepareGenerate();

    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    spyConstructGenerator.mockReset();

    // Clear splat edits and regenerate
    splatMesh.edits = [];
    prepareGenerate();

    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeNull();
  });

  test("SplatMesh generator and version are unchanged if SplatEdits remain unchanged", () => {
    const { scene, prepareGenerate } = setup();

    const splatMesh = new SplatMesh();
    const spyConstructGenerator = vi.spyOn(splatMesh, "constructGenerator");
    const localEdit = new SplatEdit();
    splatMesh.add(localEdit);
    scene.add(splatMesh);

    // Initial generate
    prepareGenerate();
    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);

    // Second prepareGenerate without changes
    const version = splatMesh.version;
    spyConstructGenerator.mockReset();
    prepareGenerate();
    expect(spyConstructGenerator).not.toHaveBeenCalled();
    expect(splatMesh.version).toBe(version);
  });

  test("SplatMesh generator is recreated if SplatEdits dyno grows (re-allocated)", () => {
    const { scene, prepareGenerate } = setup();

    const splatMesh = new SplatMesh();
    const spyConstructGenerator = vi.spyOn(splatMesh, "constructGenerator");
    const localEdit = new SplatEdit();
    splatMesh.add(localEdit);
    scene.add(splatMesh);

    // Initial generate
    prepareGenerate();
    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);

    // Increase number of splat edits to force re-allocation of edits uniform
    const version = splatMesh.version;
    spyConstructGenerator.mockReset();
    // SplatEdits allocate a minimum of 16, so increase by at least 16.
    for (let i = 0; i < 16; i++) {
      splatMesh.add(new SplatEdit());
    }

    prepareGenerate();
    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(17);
    expect(splatMesh.version).not.toBe(version);
  });

  test("SplatMesh version is incremented if SDF data changes", () => {
    const { scene, prepareGenerate } = setup();

    const splatMesh = new SplatMesh();
    const spyConstructGenerator = vi.spyOn(splatMesh, "constructGenerator");
    const localEdit = new SplatEdit();
    const localEditSdf = new SplatEditSdf();
    localEdit.add(localEditSdf);
    splatMesh.add(localEdit);
    scene.add(splatMesh);

    // Initial generate
    prepareGenerate();
    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);

    // Increase number of splat edits to force re-allocation of edits uniform
    const version = splatMesh.version;
    spyConstructGenerator.mockReset();
    localEditSdf.radius += 1.0;

    prepareGenerate();
    expect(spyConstructGenerator).not.toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);
    expect(splatMesh.version).not.toBe(version);
  });

  test("SplatMesh version is not incremented if unrelated SDF data changes", () => {
    const { scene, prepareGenerate } = setup();

    const splatMesh = new SplatMesh();
    const spyConstructGenerator = vi.spyOn(splatMesh, "constructGenerator");
    const localEdit = new SplatEdit();
    const localEditSdf = new SplatEditSdf();
    localEdit.add(localEditSdf);
    splatMesh.add(localEdit);
    scene.add(splatMesh);

    const secondSplatMesh = new SplatMesh();
    const secondEditSdf = new SplatEditSdf();
    secondSplatMesh.edits = [
      new SplatEdit({
        sdfs: [secondEditSdf],
      }),
    ];
    scene.add(secondSplatMesh);

    // Initial generate
    prepareGenerate();
    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);

    // Adjust the second splat mesh's sdf
    const version = splatMesh.version;
    spyConstructGenerator.mockReset();
    secondEditSdf.radius += 1.0;

    prepareGenerate();
    expect(spyConstructGenerator).not.toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);
    expect(splatMesh.version).toBe(version);
  });
});
