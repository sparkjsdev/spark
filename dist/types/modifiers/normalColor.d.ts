import type { SplatTransformer } from "../SplatGenerator.js";
import type { SplatMesh } from "../SplatMesh.js";
export declare function makeNormalColorModifier(splatToView: SplatTransformer): import("../dyno.js").DynoBlock<{
    gsplat: {
        type: "Gsplat";
    };
}, {
    gsplat: {
        type: "Gsplat";
    };
}>;
export declare function setWorldNormalColor(splats: SplatMesh): void;
