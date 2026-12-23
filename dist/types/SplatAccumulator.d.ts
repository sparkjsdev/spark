import * as THREE from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { Readback } from "./Readback.js";
import { SplatEditsSdfTexture } from "./SplatEdit.js";
import { type CovSplatGenerator, type GsplatGenerator, SplatGenerator } from "./SplatGenerator.js";
import { SplatMesh } from "./SplatMesh.js";
import { DynoProgram, DynoProgramTemplate, DynoUsampler2DArray } from "./dyno.js";
export type GeneratorMapping = {
    node: SplatGenerator;
    generator?: GsplatGenerator;
    covGenerator?: CovSplatGenerator;
    version: number;
    mappingVersion?: number;
    base: number;
    count: number;
};
export declare class SplatAccumulator {
    time: number;
    deltaTime: number;
    readonly viewToWorld: THREE.Matrix4;
    readonly viewOrigin: THREE.Vector3;
    readonly viewDirection: THREE.Vector3;
    private static readonly viewCenterUniform;
    private static readonly viewDirUniform;
    private static readonly sortRadialUniform;
    private static readonly sortFloat32Uniform;
    maxSplats: number;
    numSplats: number;
    target: THREE.WebGLArrayRenderTarget | null;
    mapping: GeneratorMapping[];
    version: number;
    mappingVersion: number;
    readonly extSplats: boolean;
    readonly covSplats: boolean;
    readback: Readback | null;
    readbackSplats: DynoUsampler2DArray<"extSplats", THREE.DataArrayTexture>[];
    private readonly splatEditsSdfTexture;
    constructor({ extSplats, covSplats, splatEditsSdfTexture, }?: {
        extSplats?: boolean;
        covSplats?: boolean;
        splatEditsSdfTexture?: SplatEditsSdfTexture;
    });
    trim(splatCount: number, keepContents: boolean, renderer: THREE.WebGLRenderer): void;
    dispose(): void;
    getTextures(): THREE.DataArrayTexture[];
    static emptyTexture: THREE.DataArrayTexture;
    static emptyTextures: THREE.DataArrayTexture[];
    generateMapping(splatCounts: number[]): {
        maxSplats: number;
        mapping: {
            base: number;
            count: number;
        }[];
    };
    ensureGenerate({ maxSplats }: {
        maxSplats: number;
    }): boolean;
    private saveRenderState;
    private resetRenderState;
    prepareProgramMaterial(generator?: GsplatGenerator, covGenerator?: CovSplatGenerator): {
        program: DynoProgram;
        material: THREE.RawShaderMaterial;
    };
    static programExtTemplate: DynoProgramTemplate;
    static programTemplate: DynoProgramTemplate;
    static generatorProgram: WeakMap<CovSplatGenerator | GsplatGenerator, DynoProgram>;
    static fullScreenQuad: FullScreenQuad;
    generate({ generator, covGenerator, base, count, renderer, }: {
        generator?: GsplatGenerator;
        covGenerator?: CovSplatGenerator;
        base: number;
        count: number;
        renderer: THREE.WebGLRenderer;
    }): {
        nextBase: number;
    };
    prepareGenerate({ renderer, scene, timer, camera, sortRadial, sortPrecision, renderSize, previous, lodInstances, }: {
        renderer: THREE.WebGLRenderer;
        scene: THREE.Scene;
        timer: THREE.Timer;
        camera: THREE.Camera;
        sortRadial: boolean;
        sortPrecision: 16 | 32;
        renderSize: THREE.Vector2;
        previous: SplatAccumulator;
        lodInstances?: Map<SplatMesh, {
            numSplats: number;
            texture: THREE.DataTexture;
        }>;
    }): {
        sameMapping: boolean;
        version: number;
        mappingVersion: number;
        visibleGenerators: SplatGenerator[];
        generate: () => void;
        readback: () => Promise<Uint32Array<ArrayBuffer>>;
    };
    /**
     * This method traverses the scene graph and collects everything necessary
     * for splat generating. This includes the individual SplatGenerators as
     * well as the SplatEdits needed for SplatMeshes.
     *
     * @param node Current node being visited
     * @param camera The camera to do layer mask tests against
     * @param visibleGlobal Whether the path to the current node is globally visible
     * @param visibleLocal Whether the path from the splatMesh or splatEdit to the current node is (locally) visible
     * @param splatMesh The closest SplatMesh ancestor
     * @param splatEdit The closest SplatEdit ancestor
     * @param output Output structure holding the result
     */
    private gatherGenerators;
    checkVersions(otherMapping: GeneratorMapping[]): {
        splatsUpdated: boolean;
        mappingUpdated: boolean;
    };
    mappingChanged(): boolean;
}
