import { readFile, readdir, writeFile } from "node:fs/promises";

// wasm-bindgen emits Symbol.dispose even for consumers targeting older libs.
const bindings = await readFile("rust/spark-rs/pkg/spark_rs.d.ts", "utf8");
await writeFile(
  "dist/types/spark-rs.d.ts",
  `/// <reference lib="esnext.disposable" />\n${bindings}`,
);

// tsc emits both type imports and inline import("spark-rs") return types.
for (const file of await readdir("dist/types")) {
  if (!file.endsWith(".d.ts")) continue;
  const path = `dist/types/${file}`;
  const source = await readFile(path, "utf8");
  const bundled = source.replace(
    /(\bfrom |\bimport\()(["'])spark-rs\2/g,
    '$1"./spark-rs.js"',
  );
  if (source !== bundled) await writeFile(path, bundled);
}
