import * as THREE from "three";
import { expect, test, vi } from "vitest";
import { SplatAccumulator } from "../../src/SplatAccumulator.js";
import {
  SplatEdit,
  SplatEditSdf,
  SplatEditsSdfTexture,
} from "../../src/SplatEdit.js";
import type {
  CovSplatGenerator,
  FrameUpdateContext,
} from "../../src/SplatGenerator.js";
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
    const splatEditsSdfTexture = new SplatEditsSdfTexture(0);
    const accumulator = new SplatAccumulator({ splatEditsSdfTexture });
    const previous = new SplatAccumulator();
    const scene = new THREE.Scene();
    const camera = new THREE.Camera();
    const timer = new THREE.Timer();
    const renderSize = new THREE.Vector2();

    return {
      splatEditsSdfTexture,
      accumulator,
      scene,
      prepareGenerate: (overrideAccumulator?: SplatAccumulator) =>
        (overrideAccumulator ?? accumulator).prepareGenerate({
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

  test("global SplatEdits are omitted if they are invisible", () => {
    const { scene, prepareGenerate } = setup();

    const splatMesh = new SplatMesh();
    const spyConstructGenerator = vi.spyOn(splatMesh, "constructGenerator");
    scene.add(splatMesh);

    const globalEdit = new SplatEdit();
    globalEdit.visible = false;
    scene.add(globalEdit);

    const parent = new THREE.Object3D();
    parent.add(new SplatEdit());
    parent.visible = false;
    scene.add(parent);

    prepareGenerate();
    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeNull();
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

  test("SplatMesh version is incremented if number of SDFs grow", () => {
    const { scene, splatEditsSdfTexture, prepareGenerate } = setup();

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
    // SplatEdits allocate a minimum of 16, so increase by at least 16.
    for (let i = 0; i < 16; i++) {
      localEdit.add(new SplatEditSdf());
    }

    prepareGenerate();
    expect(spyConstructGenerator).not.toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);
    expect(splatMesh.version).not.toBe(version);
    expect(splatEditsSdfTexture.numSdfs).toBe(17);
    const editSdfRecord = splatEditsSdfTexture.lookupEdit(localEdit);
    expect(editSdfRecord).toBeDefined();
    expect(editSdfRecord?.sdfCount).toBe(17);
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

  test("updates a SplatMesh with edits even when not visible in scene graph", () => {
    const { scene, prepareGenerate } = setup();

    const parent = new THREE.Object3D();
    const splatMesh = new SplatMesh();
    splatMesh.edits = [new SplatEdit()];
    const spyConstructGenerator = vi.spyOn(splatMesh, "constructGenerator");
    parent.add(splatMesh);
    scene.add(parent);

    parent.visible = false;

    // Initial generate
    prepareGenerate();
    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);
  });

  test("SplatMesh generator is not recreated when updated by different SparkRenderer/SplatAccumulator", () => {
    const { scene, prepareGenerate } = setup();

    const parent = new THREE.Object3D();
    const splatMesh = new SplatMesh();
    splatMesh.edits = [new SplatEdit()];
    const spyConstructGenerator = vi.spyOn(splatMesh, "constructGenerator");
    parent.add(splatMesh);
    scene.add(parent);

    // Initial generate
    prepareGenerate();
    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);
    spyConstructGenerator.mockReset();

    // Simulate a second spark renderer letting its accumulator update.
    const separateAccumulator = new SplatAccumulator();
    prepareGenerate(separateAccumulator);

    expect(spyConstructGenerator).not.toHaveBeenCalled();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);
  });

  test("reused SplatEdits are packed only once in SplatEditsSdfTexture", () => {
    const { scene, splatEditsSdfTexture, prepareGenerate } = setup();

    const splatEdit = new SplatEdit({ sdfs: [new SplatEditSdf()] });

    const splatMesh = new SplatMesh();
    splatMesh.edits = [splatEdit];
    const spyConstructGenerator = vi.spyOn(splatMesh, "constructGenerator");
    scene.add(splatMesh);

    const secondSplatMesh = new SplatMesh();
    secondSplatMesh.edits = [splatEdit];
    scene.add(secondSplatMesh);

    // Initial generate
    prepareGenerate();
    expect(spyConstructGenerator).toHaveBeenCalledOnce();
    expect(splatMesh.rgbaDisplaceEdits).toBeDefined();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);
    expect(splatEditsSdfTexture.numSdfs).toBe(1);
  });

  test("SplatEditSdfs are assigned to the nearest SplatEdit/SplatMesh instance", () => {
    const { scene, splatEditsSdfTexture, prepareGenerate } = setup();

    // Scene
    //  - SplatMesh
    //    - SplatEdit (A)
    //      - SplatEditSdf
    //    - SplatMesh (B)
    //      - SplatEdit
    //        - SplatEditSdf
    //    - SplatMesh (C, editable = false)
    //      - SplatEdit
    //        - SplatEditSdf
    const splatMesh = new SplatMesh();
    const spyUpdate = vi.spyOn(splatMesh, "update");
    scene.add(splatMesh);

    const splatEditA = new SplatEdit();
    const splatEditSdfA = new SplatEditSdf();
    splatEditA.add(splatEditSdfA);
    splatMesh.add(splatEditA);

    const splatMeshB = new SplatMesh();
    const splatEditB = new SplatEdit();
    const splatEditSdfB = new SplatEditSdf();
    splatEditB.add(splatEditSdfB);
    splatMeshB.add(splatEditB);
    splatMesh.add(splatMeshB);

    const splatMeshC = new SplatMesh({ editable: false });
    const splatEditC = new SplatEdit();
    const splatEditSdfC = new SplatEditSdf();
    splatEditC.add(splatEditSdfC);
    splatMeshC.add(splatEditC);
    splatMesh.add(splatMeshC);

    prepareGenerate();
    expect(spyUpdate).toHaveBeenCalledOnce();
    const lastCall = spyUpdate.mock.lastCall as [FrameUpdateContext];
    const localEdits = lastCall[0].localEdits;
    expect(localEdits.get(splatMesh)).toHaveLength(1);
    expect(localEdits.get(splatMeshB)).toHaveLength(1);
    expect(localEdits.get(splatMeshC)).toBeUndefined();
    expect(splatEditsSdfTexture.numSdfs).toBe(2);
  });

  test("ignores SplatEdits for SplatMesh that has edits defined directly", () => {
    const { scene, prepareGenerate } = setup();

    // Scene
    //  - SplatMesh (edits = [SplatEdit])
    //    - SplatEdit
    //      - SplatEditSdf
    const splatMesh = new SplatMesh();
    splatMesh.edits = [new SplatEdit({ sdfs: [new SplatEditSdf()] })];
    const spyUpdate = vi.spyOn(splatMesh, "update");
    scene.add(splatMesh);

    const ignoredSplatEdit = new SplatEdit({ sdfs: [new SplatEditSdf()] });
    splatMesh.add(ignoredSplatEdit);

    prepareGenerate();
    expect(spyUpdate).toHaveBeenCalledOnce();
    const lastCall = spyUpdate.mock.lastCall as [FrameUpdateContext];
    const localEdits = lastCall[0].localEdits;
    expect(localEdits.get(splatMesh)).toHaveLength(1);
    expect(localEdits.get(splatMesh)).toEqual(
      expect.arrayContaining(splatMesh.edits),
    );
  });

  test("ignores SplatEditSdfs for SplatEdit that has sdfs defined directly", () => {
    const { scene, splatEditsSdfTexture, prepareGenerate } = setup();
    const spyUpdate = vi.spyOn(splatEditsSdfTexture, "update");

    // Scene
    //  - SplatMesh
    //    - SplatEdit (sdfs = [SplatEditSdf])
    //      - SplatEditSdf
    const splatMesh = new SplatMesh();
    scene.add(splatMesh);

    const splatEdit = new SplatEdit({ sdfs: [new SplatEditSdf()] });
    splatMesh.add(splatEdit);

    const ignoredSplatEditSdf = new SplatEditSdf();
    splatEdit.add(ignoredSplatEditSdf);

    prepareGenerate();
    const lastCall = spyUpdate.mock.lastCall as Parameters<
      SplatEditsSdfTexture["update"]
    >;
    const edits = lastCall[0];
    expect(edits).toHaveLength(1);
    expect(edits[0].edit).toBe(splatEdit);
    expect(edits[0].sdfs).toHaveLength(1);
    expect(edits[0].sdfs).toEqual(
      expect.arrayContaining(splatEdit.sdfs as SplatEditSdf[]),
    );
  });

  test("ignores (locally) invisible SplatEdits for SplatMesh", () => {
    const { scene, prepareGenerate } = setup();

    // Scene
    //  - SplatMesh
    //    - SplatEdit
    //    - SplatEdit (visible = false)
    //    - Object3D (visible = false)
    //      - SplatEdit (visible = true)
    //    - Object3D
    //      - SplatEdit (visible = false)
    //      - SplatEdit

    const splatMesh = new SplatMesh();
    const spyUpdate = vi.spyOn(splatMesh, "update");
    scene.add(splatMesh);

    const directVisibleEdit = new SplatEdit();
    splatMesh.add(directVisibleEdit);
    const directInvisibleEdit = new SplatEdit();
    directInvisibleEdit.visible = false;
    splatMesh.add(directVisibleEdit);

    const invisibleNode = new THREE.Object3D();
    invisibleNode.visible = false;
    invisibleNode.add(new SplatEdit());
    splatMesh.add(invisibleNode);

    const visibleNode = new THREE.Object3D();
    splatMesh.add(visibleNode);

    const indirectVisibleEdit = new SplatEdit();
    visibleNode.add(indirectVisibleEdit);
    const indirectInvisibleEdit = new SplatEdit();
    indirectInvisibleEdit.visible = false;
    visibleNode.add(indirectInvisibleEdit);

    prepareGenerate();
    expect(spyUpdate).toHaveBeenCalledOnce();
    const lastCall = spyUpdate.mock.lastCall as [FrameUpdateContext];
    const localEdits = lastCall[0].localEdits;
    expect(localEdits.get(splatMesh)).toHaveLength(2);
    expect(localEdits.get(splatMesh)).toEqual(
      expect.arrayContaining([directVisibleEdit, indirectVisibleEdit]),
    );
  });

  test("ignores (locally) invisible SplatEdits for SplatMesh when SplatMesh itself is explicitly invisible", () => {
    const { scene, prepareGenerate } = setup();

    // Scene
    //  - SplatMesh (visible = false)
    //    - SplatEdit

    const splatMesh = new SplatMesh();
    splatMesh.visible = false;
    const spyUpdate = vi.spyOn(splatMesh, "update");
    scene.add(splatMesh);

    const splatEdit = new SplatEdit();
    splatMesh.add(splatEdit);

    prepareGenerate();
    expect(spyUpdate).toHaveBeenCalledOnce();
    const lastCall = spyUpdate.mock.lastCall as [FrameUpdateContext];
    const localEdits = lastCall[0].localEdits;
    expect(localEdits.get(splatMesh)).toHaveLength(0);
  });

  test("applies SplatEditSdfs directly to edits of SplatMesh", () => {
    const { scene, splatEditsSdfTexture, prepareGenerate } = setup();
    const spyUpdate = vi.spyOn(splatEditsSdfTexture, "update");

    // Scene
    //  - SplatMesh (edits = [SplatEdit])
    //    - SplatEditSdf
    //    - Object3D
    //      - SplatEditSdf
    const splatMesh = new SplatMesh();
    splatMesh.edits = [new SplatEdit()];
    scene.add(splatMesh);

    const splatEditSdf = new SplatEditSdf();
    splatMesh.add(splatEditSdf);

    const node = new THREE.Object3D();
    splatMesh.add(node);
    const indirectSplatEditSdf = new SplatEditSdf();
    node.add(indirectSplatEditSdf);

    prepareGenerate();
    expect(spyUpdate).toHaveBeenCalledOnce();
    const lastCall = spyUpdate.mock.lastCall as Parameters<
      SplatEditsSdfTexture["update"]
    >;
    const edits = lastCall[0];
    expect(edits).toHaveLength(1);
    expect(edits[0].edit).toBe(splatMesh.edits[0]);
    expect(edits[0].sdfs).toHaveLength(2);
    expect(edits[0].sdfs).toEqual(
      expect.arrayContaining([splatEditSdf, indirectSplatEditSdf]),
    );
  });

  test("editFilter excludes a global SplatEdit from one SplatMesh only", () => {
    const { scene, prepareGenerate } = setup();

    const timeOfDay = new SplatEdit();
    const eyeLight = new SplatEdit();
    scene.add(timeOfDay);
    scene.add(eyeLight);

    const dust = new SplatMesh({
      editFilter: (edit) => edit !== eyeLight,
    });
    scene.add(dust);

    const other = new SplatMesh();
    scene.add(other);

    prepareGenerate();
    expect(dust.rgbaDisplaceEdits?.numEdits).toBe(1);
    expect(other.rgbaDisplaceEdits?.numEdits).toBe(2);
  });

  test("editFilter leaves local SplatEdits alone and can be cleared", () => {
    const { scene, prepareGenerate } = setup();

    const splatMesh = new SplatMesh();
    splatMesh.add(new SplatEdit());
    scene.add(splatMesh);

    scene.add(new SplatEdit());

    splatMesh.editFilter = () => false;
    prepareGenerate();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(1);

    splatMesh.editFilter = null;
    prepareGenerate();
    expect(splatMesh.rgbaDisplaceEdits?.numEdits).toBe(2);
  });
});
