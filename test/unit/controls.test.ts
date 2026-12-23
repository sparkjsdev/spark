import * as THREE from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PointerControls } from "../../src/controls.js";

const FRAME_MS = 16;
const START = { left: [150, 200], right: [250, 200] } as const;

// The canvas and document only have to deliver the listeners' events.
class FakeCanvas extends EventTarget {
  clientWidth = 400;
  clientHeight = 400;
  getBoundingClientRect = () => ({ left: 0, top: 0 });
  setPointerCapture = () => {};
  releasePointerCapture = () => {};
}

describe("PointerControls", () => {
  let canvas: FakeCanvas;
  let camera: THREE.PerspectiveCamera;
  let controls: PointerControls;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["performance"] });
    vi.stubGlobal("document", new EventTarget());
    vi.stubGlobal("navigator", { userAgent: "" });
    canvas = new FakeCanvas();
    camera = new THREE.PerspectiveCamera();
    controls = new PointerControls({
      canvas: canvas as unknown as HTMLCanvasElement,
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function touch(type: string, pointerId: number, x: number, y: number) {
    const event = Object.assign(new Event(type), {
      pointerId,
      pointerType: "touch",
      button: 0,
      clientX: x,
      clientY: y,
    });
    (type === "pointerdown" ? canvas : document).dispatchEvent(event);
  }

  function frames(count: number) {
    for (let i = 0; i < count; ++i) {
      vi.advanceTimersByTime(FRAME_MS);
      controls.update(FRAME_MS / 1000, camera);
    }
  }

  // Spread two fingers by 5 px each per frame, ending with them on the canvas.
  function pinchOut(steps: number) {
    for (let i = 1; i <= steps; ++i) {
      touch("pointermove", 1, START.left[0] - 5 * i, START.left[1]);
      touch("pointermove", 2, START.right[0] + 5 * i, START.right[1]);
      frames(1);
    }
  }

  function release() {
    touch("pointerup", 1, ...START.left);
    touch("pointerup", 2, ...START.right);
  }

  it("stays put after a pinch that was held still before release", () => {
    touch("pointerdown", 1, ...START.left);
    touch("pointerdown", 2, ...START.right);
    pinchOut(10);
    frames(60);

    const held = camera.position.clone();
    expect(held.z).toBeLessThan(-0.5);
    release();
    frames(60);

    expect(camera.position.distanceTo(held)).toBeCloseTo(0);
  });

  it("does not rotate after a pinch whose first finger moved before the second landed", () => {
    touch("pointerdown", 1, START.left[0] - 10, START.left[1]);
    touch("pointermove", 1, ...START.left);
    frames(1);
    touch("pointerdown", 2, ...START.right);
    pinchOut(10);

    const pinched = camera.quaternion.clone();
    release();
    frames(60);

    expect(camera.quaternion.angleTo(pinched)).toBeCloseTo(0);
  });

  it("keeps gliding after a pinch released in motion", () => {
    touch("pointerdown", 1, ...START.left);
    touch("pointerdown", 2, ...START.right);
    pinchOut(10);
    // The last move and the release rarely share a frame.
    frames(1);

    const released = camera.position.clone();
    release();
    frames(60);

    expect(camera.position.z).toBeLessThan(released.z - 0.1);
  });
});
