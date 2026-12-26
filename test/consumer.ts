import type { PagedSplats } from "@sparkjsdev/spark";

export async function decode(page: PagedSplats): Promise<Uint32Array> {
  const chunk = await page.fetchDecodeChunk(0);
  return "packedArray" in chunk ? chunk.packedArray : chunk.extArrays[0];
}
