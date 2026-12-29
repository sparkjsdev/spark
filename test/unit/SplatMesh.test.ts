import * as THREE from "three";
import { describe, expect, test, vi } from "vitest";
import { ExtSplats } from "../../src/ExtSplats.js";
import { PackedSplats } from "../../src/PackedSplats.js";
import { PagedSplats } from "../../src/PagedSplats.js";
import { UrlPagedSplatsFetcher } from "../../src/PagedSplatsFetcher.js";
import { SplatMesh } from "../../src/SplatMesh.js";

const url = "https://assets.invalid/scene.spz";
const requestHeader = { Authorization: "Bearer token" };
const credentials = { withCredentials: true, requestHeader };

describe("SplatMesh credentials", () => {
  test.each([
    ["PackedSplats", PackedSplats, {}],
    ["ExtSplats", ExtSplats, { extSplats: true }],
  ])("reach its %s", async (_, Splats, options) => {
    const reinitialize = vi
      .spyOn(Splats.prototype, "reinitialize")
      .mockImplementation(() => {});
    await new SplatMesh({ url, ...credentials, ...options }).initialized;
    expect(reinitialize).toHaveBeenCalledWith(
      expect.objectContaining(credentials),
    );
  });

  test("reach the PagedSplats it builds", () => {
    const { paged } = new SplatMesh({ url, paged: true, ...credentials });
    expect(paged?.fetchSource).toBeInstanceOf(UrlPagedSplatsFetcher);
    const urlFetchSource = paged?.fetchSource as UrlPagedSplatsFetcher;
    expect(urlFetchSource.withCredentials).toBe(true);
    expect(urlFetchSource.requestHeader).toEqual(requestHeader);
  });

  test("leave a PagedSplats passed in unchanged", () => {
    const paged = new PagedSplats({ rootUrl: url });
    const mesh = new SplatMesh({ url, paged, ...credentials });
    expect(mesh.paged).toBe(paged);
    expect(paged.fetchSource).toBeInstanceOf(UrlPagedSplatsFetcher);
    const urlFetchSource = paged.fetchSource as UrlPagedSplatsFetcher;
    expect(urlFetchSource.withCredentials).toBeUndefined();
    expect(urlFetchSource.requestHeader).toBeUndefined();
  });
});

describe("SplatMesh.initialized", () => {
  const sources = [
    ["PackedSplats", PackedSplats, "packedSplats"],
    ["ExtSplats", ExtSplats, "extSplats"],
  ] as const;

  test.each(sources)(
    "waits for a %s that is still loading",
    async (_, Splats, option) => {
      let finishLoading = () => {};
      const loading = new Promise<void>((resolve) => {
        finishLoading = resolve;
      });
      const splats = new Splats({ construct: () => loading });
      const mesh = new SplatMesh({ [option]: splats });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(mesh.isInitialized).toBe(false);

      finishLoading();
      await mesh.initialized;
      expect(splats.isInitialized).toBe(true);
    },
  );

  test.each(sources)(
    "rejects when a %s fails to load",
    async (_, Splats, option) => {
      const error = new Error("Not found");
      const splats = new Splats({ construct: () => Promise.reject(error) });
      const mesh = new SplatMesh({ [option]: splats });
      await expect(mesh.initialized).rejects.toBe(error);
    },
  );
});

describe("SplatMesh.getBoundingBox", () => {
  test.each([
    ["PackedSplats", PackedSplats, "packedSplats"],
    ["ExtSplats", ExtSplats, "extSplats"],
  ] as const)(
    "covers a mesh whose %s holds only LoD splats",
    async (_, Splats, option) => {
      const lodSplats = new Splats();
      for (const center of [
        new THREE.Vector3(-1, -2, -3),
        new THREE.Vector3(1, 2, 3),
      ]) {
        lodSplats.pushSplat(
          center,
          new THREE.Vector3(0.1, 0.1, 0.1),
          new THREE.Quaternion(),
          1,
          new THREE.Color(),
        );
      }
      const mesh = new SplatMesh({ [option]: new Splats({ lodSplats }) });
      await mesh.initialized;

      const box = mesh.getBoundingBox();
      expect(box.min.toArray()).toEqual([-1, -2, -3]);
      expect(box.max.toArray()).toEqual([1, 2, 3]);
    },
  );
  test("finds splats pushed into a mesh built without options", async () => {
    const mesh = new SplatMesh();
    for (const center of [
      new THREE.Vector3(-1, -2, -3),
      new THREE.Vector3(1, 2, 3),
    ]) {
      mesh.pushSplat(
        center,
        new THREE.Vector3(0.1, 0.1, 0.1),
        new THREE.Quaternion(),
        1,
        new THREE.Color(),
      );
    }
    await mesh.initialized;

    let count = 0;
    mesh.forEachSplat(() => count++);
    expect(count).toBe(2);
    const box = mesh.getBoundingBox();
    expect(box.min.toArray()).toEqual([-1, -2, -3]);
    expect(box.max.toArray()).toEqual([1, 2, 3]);
  });
});
