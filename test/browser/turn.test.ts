import { expect, test } from "./harness.fixture.js";

// Generated splats are stored relative to the camera position, their
// view-dependent color reads that position, and the default radial sort orders
// them by distance from it. None of that depends on where the camera looks, so
// a turn in place must draw from the splats and the order it already has, and
// draw exactly what a new generation and sort at that pose would.
test("draws a turn in place from the splats and order it already has", async ({
  harnessPage,
}) => {
  const result = await harnessPage.evaluate(async () => {
    const h = window.harness;
    const spark = h.createSpark();
    const camera = h.createCamera({ fov: 60, position: [0.4, 0.3, 7] });
    const mesh = h.addSplatMesh({
      url: "/test/browser/fixtures/furry-logo-pedestal.spz",
      quaternion: [1, 0, 0, 0],
    });
    await h.settle();
    const start = h.getPixels();
    const generated = spark.current;
    const sorted = spark.lastSortTime;
    const version = mesh.version;

    // Far enough, in steps, to have asked for a new sort before.
    for (const yaw of [5, 11]) {
      h.setTransform(camera, { rotation: [-3, yaw, 4] });
      await h.settle();
    }
    const turned = h.getPixels();
    const reused =
      spark.current === generated &&
      spark.lastSortTime === sorted &&
      mesh.version === version;

    // Generate and sort from scratch at the same pose.
    mesh.updateVersion();
    await h.settle();
    const regenerated =
      spark.current !== generated && spark.lastSortTime !== sorted;

    return {
      viewDependent: mesh.packedSplats?.hasRgbDir() ?? false,
      reused,
      regenerated,
      turnChangedImage: turned !== start,
      matchesNewGeneration: turned === h.getPixels(),
    };
  });

  expect(result).toEqual({
    viewDependent: true,
    reused: true,
    regenerated: true,
    turnChangedImage: true,
    matchesNewGeneration: true,
  });
});
