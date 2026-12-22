import { expect, test } from "vitest";
import { SplatAccumulator } from "../../src/SplatAccumulator.js";
import type { CovSplatGenerator } from "../../src/SplatGenerator.js";
import { dynoBlock } from "../../src/dyno/base.js";
import { CovSplat } from "../../src/dyno/splats.js";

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
