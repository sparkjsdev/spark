import type { SplatTransformer } from "../SplatGenerator.js";
import type { SplatMesh } from "../SplatMesh.js";
import { type DynoVal } from "../dyno.js";
export declare function makeDepthColorModifier(splatToView: SplatTransformer, minDepth: DynoVal<"float">, maxDepth: DynoVal<"float">, reverse: DynoVal<"bool">): import("../dyno.js").DynoBlock<{
    gsplat: {
        type: "Gsplat";
    };
}, {
    gsplat: {
        type: "Gsplat";
    };
}>;
export declare function setDepthColor(splats: SplatMesh, minDepth: number, maxDepth: number, reverse?: boolean): {
    minDepth: import("../dyno.js").DynoConst<"float">;
    maxDepth: import("../dyno.js").DynoConst<"float">;
    reverse: import("../dyno.js").DynoConst<"bool">;
};
