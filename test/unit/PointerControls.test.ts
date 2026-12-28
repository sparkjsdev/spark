import { afterEach, expect, test, vi } from "vitest";
import { PointerControls } from "../../src/controls.js";

afterEach(() => {
  vi.unstubAllGlobals();
});

test.each([
  ["left", 0, "rotating"],
  ["right", 2, "sliding"],
] as const)(
  "handles a %s double press while the pointer is locked",
  (_, button, action) => {
    // Browsers throw this for any capture during pointer lock.
    const setPointerCapture = vi.fn(() => {
      throw new DOMException("Pointer is locked", "InvalidStateError");
    });
    // One event target stands in for both the canvas and the document.
    const canvas = Object.assign(new EventTarget(), {
      getBoundingClientRect: () => ({ left: 0, top: 0 }),
      setPointerCapture,
      releasePointerCapture: () => {},
    }) as unknown as HTMLCanvasElement;
    vi.stubGlobal("document", canvas);
    const controls = new PointerControls({ canvas });

    const mouse = { pointerId: 1, pointerType: "mouse", button };
    const fire = (type: string) =>
      canvas.dispatchEvent(
        Object.assign(new Event(type), mouse, { clientX: 0, clientY: 0 }),
      );

    fire("pointerdown");
    expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(1);
    fire("pointerup");
    fire("pointerdown");
    expect(controls[action]).not.toBeNull();
    expect(controls.doublePressed).toBeDefined();

    fire("pointerup");
    expect(controls[action]).toBeNull();
  },
);
