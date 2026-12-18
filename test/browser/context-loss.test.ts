import { expect, test } from "./harness.fixture.js";

// Losing the WebGL context rejects the depth readback of the sort that is
// started under it. Once the context is back, the renderer has to sort and
// draw again.
test("draws again after the WebGL context is lost and restored", async ({
  harnessPage,
}) => {
  const result = await harnessPage.evaluate(async () => {
    const h = window.harness;
    const spark = h.createSpark();
    const camera = h.createCamera({ fov: 60, position: [0.4, 0.3, 7] });
    h.addSplatMesh({
      url: "/test/browser/fixtures/furry-logo-pedestal.spz",
      quaternion: [1, 0, 0, 0],
    });
    await h.settle();
    const before = h.getPixels();

    const canvas = h.renderer.domElement;
    const context = h.renderer.getContext().getExtension("WEBGL_lose_context");
    if (!context) throw new Error("WEBGL_lose_context is not available");
    const lost = new Promise((resolve) =>
      canvas.addEventListener("webglcontextlost", resolve, { once: true }),
    );
    const restored = new Promise((resolve) =>
      canvas.addEventListener("webglcontextrestored", resolve, { once: true }),
    );

    context.loseContext();
    await lost;
    // A move asks for a sort, whose readback fails without a context.
    h.setTransform(camera, { position: [0.4, 0.3, 6] });
    camera.updateMatrixWorld();
    const sortFailed = await spark.update({ scene: h.scene, camera }).then(
      () => false,
      () => true,
    );

    context.restoreContext();
    await restored;
    h.setTransform(camera, { position: [0.4, 0.3, 7] });
    await h.settle({ timeoutMs: 10_000 });
    return { sortFailed, drawsAsBefore: h.getPixels() === before };
  });

  expect(result).toEqual({ sortFailed: true, drawsAsBefore: true });
});
