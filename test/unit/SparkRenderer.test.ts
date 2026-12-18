import * as THREE from "three";
import { describe, expect, test, vi } from "vitest";
import { PackedSplats } from "../../src/PackedSplats";
import { SparkRenderer } from "../../src/SparkRenderer";
import { SplatGenerator } from "../../src/SplatGenerator";
import { SplatMesh } from "../../src/SplatMesh";
import { Dyno, dynoBlock } from "../../src/dyno/base";
import { Gsplat } from "../../src/dyno/splats";
import { computeMaxSplats } from "../../src/utils";

const stubRendererProperties = new WeakMap();
const stubTexture = {
  width: 1,
  height: 1,
  depth: 1,
} as unknown as THREE.Texture;
const stubRenderer = {
  info: { render: { frame: 0 } },
  xr: { enabled: false, isPresenting: false },
  copyTextureToTexture: () => {},
  getContext: () => ({
    getExtension: () => null,
    getParameter: () => null,
    bindBuffer: () => null,
    pixelStorei: () => null,
    texSubImage2D: () => null,
  }),
  getRenderTarget: () => null,
  getActiveCubeFace: () => 0,
  getActiveMipmapLevel: () => 0,
  initTexture: (texture: THREE.Texture) => {
    stubRendererProperties.set(texture, { __webglTexture: 1 });
  },
  setRenderTarget: () => {},
  getDrawingBufferSize: (size: THREE.Vector2) => size.set(1, 1),
  getCurrentViewport: (viewport: THREE.Vector4) => viewport.set(0, 0, 1, 1),
  initRenderTarget: (target: THREE.RenderTarget) => {
    target.textures = [stubTexture, stubTexture];
  },
  readRenderTargetPixelsAsync: async () => {},
  state: {
    activeTexture: () => null,
    bindTexture: () => null,
    unbindTexture: () => null,
  },
  render: () => {},
  properties: stubRendererProperties,
} as unknown as THREE.WebGLRenderer;

function splatGenerator(numSplats: number) {
  const generator = dynoBlock({ index: "int" }, { gsplat: Gsplat }, () => ({
    gsplat: new Dyno({
      outTypes: { gsplat: Gsplat },
      statements: ({ outputs }) => [
        `${outputs.gsplat}.flags = GSPLAT_FLAG_ACTIVE;`,
      ],
    }).outputs.gsplat,
  }));
  return new SplatGenerator({ numSplats, generator });
}

type Sort = { mappingVersion: number; version: number };

// Runs every pending promise step. Nothing the renderer does here waits on a
// timer, so one turn of the event loop is enough.
const flushPromises = () => new Promise((resolve) => setTimeout(resolve, 0));

// A renderer on a still scene, with each sort held at the sort worker.
async function setup(...meshes: THREE.Object3D[]) {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  const spark = new SparkRenderer({ renderer: stubRenderer, enableLod: false });
  spark.readPause = 0;
  scene.add(spark, camera, ...meshes);

  const sorts: Sort[] = [];
  const replies: (() => void)[] = [];
  spark.sortWorker = {
    // Called right after the sort's readback, so current is what it read.
    call: (_: string, args: { numSplats: number }) => {
      const { mappingVersion, version } = spark.current;
      sorts.push({ mappingVersion, version });
      return new Promise((resolve) =>
        replies.push(() => resolve({ ...args, activeSplats: args.numSplats })),
      );
    },
    dispose() {},
  } as unknown as typeof spark.sortWorker;

  const frame = async () => {
    stubRenderer.info.render.frame += 1;
    spark.onBeforeRender(stubRenderer, scene, camera);
    await flushPromises();
  };
  // Finishes the held sort and renders frames until a frame starts no sort.
  const finishSorts = async () => {
    do {
      replies.shift()?.();
      await flushPromises();
      await frame();
    } while (spark.sorting);
  };

  await finishSorts();
  sorts.length = 0;
  return { spark, scene, camera, sorts, frame, finishSorts };
}

async function setupLod(numLodSplats = 4) {
  const mesh = new SplatMesh({
    packedSplats: new PackedSplats({
      lodSplats: new PackedSplats({
        packedArray: new Uint32Array(computeMaxSplats(numLodSplats) * 4),
        numSplats: numLodSplats,
        extra: { lodTree: new Uint32Array(4) },
      }),
    }),
  });
  const { spark, camera, frame } = await setup(mesh);
  const lodWorker = {
    tryExclusive: (run: (worker: unknown) => unknown) => run(lodWorker),
    call: async () => ({
      lodId: 1,
      keyIndices: {
        [mesh.uuid]: {
          lodId: 1,
          numSplats: 0,
          indices: new Uint32Array(16384),
        },
      },
    }),
    dispose() {},
  };
  spark.lodWorker = lodWorker as unknown as SparkRenderer["lodWorker"];
  spark.enableLod = true;
  spark.enableDriveLod = true;
  return { spark, camera, frame, mesh };
}

// A camera move during a sort asks for another sort. If a new mapping then
// appears, the new mapping must be sorted next.
test("a new mapping that appears during a sort is sorted next", async () => {
  const mesh = splatGenerator(64);
  const { spark, camera, sorts, frame, finishSorts } = await setup(mesh);
  const m0 = spark.display.mappingVersion;

  camera.position.x += 1;
  await frame();
  camera.position.x += 1;
  await frame();
  mesh.updateMappingVersion();
  await frame();

  await finishSorts();
  expect(sorts.map((s) => s.mappingVersion)).toEqual([m0, m0 + 1]);
});

// A LoD result can change a mesh mapping between frames, just before a sort
// ends. The new mapping must still be sorted next.
test("a new mapping that appears between frames, just before a sort ends, is sorted next", async () => {
  const mesh = splatGenerator(64);
  const { spark, camera, sorts, frame, finishSorts } = await setup(mesh);
  const m0 = spark.display.mappingVersion;

  camera.position.x += 1;
  await frame();
  camera.position.x += 1;
  await frame();
  mesh.updateMappingVersion();

  await finishSorts();
  expect(sorts.map((s) => s.mappingVersion)).toEqual([m0, m0 + 1]);
});

// Hiding a mesh during a sort changes the mapping without changing any mesh
// mapping version. The new mapping must still be sorted next.
test("a mesh hidden during a sort is sorted next", async () => {
  const mesh = splatGenerator(64);
  const other = splatGenerator(32);
  const { spark, camera, sorts, frame, finishSorts } = await setup(mesh, other);
  const m0 = spark.display.mappingVersion;

  camera.position.x += 1;
  await frame();
  camera.position.x += 1;
  await frame();
  other.visible = false;
  await frame();

  await finishSorts();
  expect(sorts.map((s) => s.mappingVersion)).toEqual([m0, m0 + 1]);
});

// A sort that fails reports its error, and the next frame sorts again.
test("a sort that fails is asked for again on the next frame", async () => {
  const mesh = splatGenerator(64);
  const { spark, camera, sorts, frame, finishSorts } = await setup(mesh);
  const scene = spark.parent as THREE.Scene;
  const worker = spark.sortWorker as unknown as { call: unknown };
  const call = worker.call;
  worker.call = () => Promise.reject(new Error("sort failed"));

  camera.position.x += 1;
  await expect(spark.update({ scene, camera })).rejects.toThrow("sort failed");
  expect(spark.sorting).toBe(false);

  worker.call = call;
  await frame();
  await finishSorts();
  expect(sorts).toHaveLength(1);
});

// A trap leaves the worker's WebAssembly instance unusable, so the sort that
// follows needs a new worker.
test("a sort worker that trapped is not used again", async () => {
  const mesh = splatGenerator(64);
  const { spark, camera } = await setup(mesh);
  const scene = spark.parent as THREE.Scene;
  const worker = {
    trapped: false,
    call() {
      worker.trapped = true;
      return Promise.reject(new Error("unreachable"));
    },
    dispose: vi.fn(),
  };
  spark.sortWorker = worker as unknown as typeof spark.sortWorker;

  camera.position.x += 1;
  await expect(spark.update({ scene, camera })).rejects.toThrow("unreachable");

  expect(worker.dispose).toHaveBeenCalledOnce();
  expect(spark.sortWorker).toBeNull();
});

// Hiding and showing a mesh during a sort must not lose the sort that a
// content change asked for. The camera stays still, as a move would ask again.
test("with a still camera, a mapping that changes back during a sort keeps its sort", async () => {
  const mesh = splatGenerator(64);
  const other = splatGenerator(32);
  const { spark, sorts, frame, finishSorts } = await setup(mesh, other);
  const v0 = spark.display.version;

  mesh.updateVersion();
  await frame();
  mesh.updateVersion();
  await frame();
  other.visible = false;
  await frame();
  other.visible = true;
  await frame();

  await finishSorts();
  expect(sorts.map((s) => s.version)).toEqual([v0 + 1, v0 + 2]);
});

// A content change during a sort is sorted when that sort ends.
test("a change during a sort is sorted after it", async () => {
  const mesh = splatGenerator(64);
  const { spark, sorts, frame, finishSorts } = await setup(mesh);
  const v0 = spark.display.version;

  mesh.updateVersion();
  await frame();
  mesh.updateVersion();
  await frame();

  await finishSorts();
  expect(sorts.map((s) => s.version)).toEqual([v0 + 1, v0 + 2]);
});

test("a WebXR eye is sized by its viewport, not the shared render target", async () => {
  const { spark, camera, frame } = await setup();
  vi.spyOn(stubRenderer, "getRenderTarget").mockReturnValue({
    width: 200,
    height: 100,
    isXRRenderTarget: true,
    texture: { colorSpace: THREE.SRGBColorSpace },
  } as unknown as THREE.WebGLRenderTarget);
  // As after a Reflector renders in this eye
  vi.spyOn(stubRenderer, "getCurrentViewport").mockImplementation((viewport) =>
    viewport.set(0, 0, 200, 100),
  );
  camera.viewport = new THREE.Vector4(100, 0, 100, 100);

  await frame();

  expect(spark.renderSize).toEqual(new THREE.Vector2(100, 100));
});

test("a camera drawn with setViewport is sized by that viewport", async () => {
  const { spark, frame } = await setup();
  vi.spyOn(stubRenderer, "getCurrentViewport").mockImplementation((viewport) =>
    viewport.set(50, 0, 50, 40),
  );

  await frame();

  expect(spark.renderSize).toEqual(new THREE.Vector2(50, 40));
});

describe("a LoD tree that fails to initialize", () => {
  async function render(...lodTrees: unknown[]) {
    const { spark, frame } = await setup(
      ...lodTrees.map(
        (lodTree) =>
          new SplatMesh({
            packedSplats: new PackedSplats({
              lodSplats: new PackedSplats({
                packedArray: new Uint32Array(computeMaxSplats(4) * 4),
                extra: { lodTree },
              }),
            }),
          }),
      ),
    );
    const lodWorker = {
      tryExclusive: (run: (worker: unknown) => unknown) => run(lodWorker),
      call: async () => ({ lodId: 1, keyIndices: {}, chunks: [] }),
      dispose() {},
    };
    spark.lodWorker = lodWorker as unknown as SparkRenderer["lodWorker"];
    spark.enableLod = true;
    spark.enableDriveLod = true;
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    return { spark, frame, lodWorker, error };
  }

  test("is logged once and not tried again, and the others still initialize", async () => {
    const failing = {
      slice: vi.fn(() => {
        throw new RangeError("Array buffer allocation failed");
      }),
    };
    const { spark, frame, error } = await render(failing, new Uint32Array(4));

    await frame();
    await frame();

    expect(failing.slice).toHaveBeenCalledTimes(1);
    expect(error).toHaveBeenCalledTimes(1);
    expect(spark.lodIds.size).toBe(1);
  });

  test("is not logged when dispose() interrupts it", async () => {
    const { spark, frame, lodWorker, error } = await render(new Uint32Array(4));
    vi.spyOn(lodWorker, "call").mockImplementation(async () => {
      spark.dispose();
      throw new Error("Worker terminate");
    });

    await frame();

    expect(error).not.toHaveBeenCalled();
  });
});

test("the LoD pixel limit follows the camera projection, not its fov", async () => {
  const { spark, camera, frame } = await setupLod();
  const { near, far } = camera;
  const tan48 = Math.tan(THREE.MathUtils.degToRad(48));
  const t = near * tan48;
  camera.projectionMatrix.makePerspective(-t, t, t, -t, near, far);

  await frame();

  expect(spark.lastLod?.pixelScaleLimit).toBeCloseTo(2 * tan48);
});

test("a small change in the camera projection does not rerun LoD", async () => {
  const { spark, camera, frame } = await setupLod();
  // LoD reruns until the mesh stops changing, which takes two frames
  await frame();
  await frame();
  const lastLod = spark.lastLod;

  camera.projectionMatrix.elements[5] *= 1 + 1e-6;
  await frame();

  expect(spark.lastLod).toBe(lastLod);
});

test("lodMeshes to exclude a SplatMesh that has lodSplats with 0 splats", async () => {
  const { spark, frame } = await setupLod(0);

  await frame();

  expect(spark.lodMeshes).toHaveLength(0);
});

async function expectNoUnhandledRejection(run: () => Promise<void>) {
  const unhandled = vi.fn();
  process.on("unhandledRejection", unhandled);
  await run();
  await flushPromises();
  process.off("unhandledRejection", unhandled);
  expect(unhandled).not.toHaveBeenCalled();
}

describe("trimming accumulators", () => {
  test("reduces accumulator capacity to fit lower splat count", async () => {
    // Accumulator textures grow in rows of 2048, so create two splat meshes with different sizes,
    // such that one is above 2048 (requiring 2 rows) and one is below 2048 (requiring 1 row)
    const highSplatCountMesh = splatGenerator(2222);
    const lowSplatCountMesh = splatGenerator(64);
    const { spark, scene, camera, finishSorts } =
      await setup(highSplatCountMesh);

    // Move camera to generate into a second accumulator
    camera.position.x += 1;
    await finishSorts();

    expect(spark.current.numSplats).toBe(2222);
    expect(spark.current.maxSplats).toBe(4096);

    // Swap which splats are in the scene
    scene.remove(highSplatCountMesh);
    scene.add(lowSplatCountMesh);
    // Process two full sorts so that spark.current is the same instance again
    await finishSorts();
    lowSplatCountMesh.updateVersion();
    await finishSorts();

    // Accumulators still have increased capacity despite lower splat count
    expect(spark.current.numSplats).toBe(64);
    expect(spark.current.maxSplats).toBe(4096);
    expect(spark.accumulators.map((acc) => acc.maxSplats)).toEqual([0, 4096]);

    spark.trimAccumulators();

    // Accumulators are now trimmed
    expect(spark.current.numSplats).toBe(64);
    expect(spark.current.maxSplats).toBe(2048);
    expect(spark.accumulators.map((acc) => acc.maxSplats)).toEqual([0, 2048]);
  });

  test("ensures enough capacity remains in display accumulator after trimming", async () => {
    const highSplatCountMesh = splatGenerator(6144);
    const mediumSplatCountMesh = splatGenerator(4096);
    const lowSplatCountMesh = splatGenerator(2048);
    const { spark, scene, camera, finishSorts, frame } =
      await setup(highSplatCountMesh);

    // Move camera to generate into a second accumulator
    camera.position.x += 1;
    await finishSorts();

    // Change scene to display the medium splat count
    scene.remove(highSplatCountMesh);
    scene.add(mediumSplatCountMesh);
    await finishSorts();

    // Change scene to low splat count
    scene.remove(mediumSplatCountMesh);
    scene.add(lowSplatCountMesh);
    await frame();

    // Accumulators have capacity of the high splat count
    expect(spark.current.numSplats).toBe(2048);
    expect(spark.current.maxSplats).toBe(6144);
    expect(spark.display.numSplats).toBe(4096);
    expect(spark.display.maxSplats).toBe(6144);

    spark.trimAccumulators();

    // Accumulators are now trimmed
    expect(spark.current.numSplats).toBe(2048);
    expect(spark.current.maxSplats).toBe(2048);
    // The display accumulator still has the needed capacity
    expect(spark.display.numSplats).toBe(4096);
    expect(spark.display.maxSplats).toBe(4096);
  });
});

describe("a disposed SparkRenderer", () => {
  test("disposes its LoD index textures", async () => {
    const { spark, frame, mesh } = await setupLod();
    await frame();
    const disposed = vi.fn();
    spark.lodInstances.get(mesh)?.texture.addEventListener("dispose", disposed);

    spark.dispose();

    expect(disposed).toHaveBeenCalledOnce();
  });

  test("does nothing when updated or rendered", async () => {
    const spark = new SparkRenderer({ renderer: stubRenderer });
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera();
    spark.dispose();

    await spark.update({ scene, camera });
    spark.onBeforeRender(stubRenderer, scene, camera);

    expect(spark.current.target).toBeNull();
    expect(spark.lodWorker).toBeNull();
  });

  test("creates no sort worker when disposed during the readback", async () => {
    const { spark, camera, frame } = await setup(splatGenerator(64));
    vi.spyOn(stubRenderer, "readRenderTargetPixelsAsync").mockImplementation(
      async () => spark.dispose(),
    );
    camera.position.x += 1;

    await expectNoUnhandledRejection(frame);

    expect(spark.sortWorker).toBeNull();
  });

  test("requests no render", () => {
    const onDirty = vi.fn();
    const spark = new SparkRenderer({ renderer: stubRenderer, onDirty });
    spark.dirty = false;
    spark.dispose();

    spark.setDirty();

    expect(onDirty).not.toHaveBeenCalled();
  });

  test("drops a LoD rejection that arrives after it", async () => {
    const spark = new SparkRenderer({ renderer: stubRenderer });
    const lodWorker = {
      tryExclusive: (run: (worker: unknown) => unknown) => run(lodWorker),
      call: async () => {
        spark.dispose();
        throw new Error("Worker terminate");
      },
      dispose() {},
    };
    spark.lodWorker = lodWorker as unknown as SparkRenderer["lodWorker"];
    spark.lodDirty = true;

    await expectNoUnhandledRejection(() =>
      spark.update({
        scene: new THREE.Scene(),
        camera: new THREE.PerspectiveCamera(),
      }),
    );
  });

  test("drops a sort rejection that arrives after it", async () => {
    const { spark, camera, frame } = await setup(splatGenerator(64));
    vi.spyOn(stubRenderer, "readRenderTargetPixelsAsync").mockImplementation(
      () => {
        spark.dispose();
        return Promise.reject();
      },
    );
    camera.position.x += 1;

    await expectNoUnhandledRejection(frame);
  });
});
