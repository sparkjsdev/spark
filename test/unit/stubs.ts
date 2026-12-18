import type * as THREE from "three";

const stubRendererProperties = new WeakMap();
const stubTexture = {
  width: 1,
  height: 1,
  depth: 1,
} as unknown as THREE.Texture;

export const stubRenderer = {
  info: { render: { frame: 0 } },
  xr: { enabled: false, isPresenting: false },
  copyTextureToTexture: () => {},
  getContext: () => ({
    getExtension: () => null,
    getParameter: () => null,
    bindBuffer: () => null,
    pixelStorei: () => null,
    texSubImage2D: () => null,
  }),
  getRenderTarget: () => null,
  getActiveCubeFace: () => 0,
  getActiveMipmapLevel: () => 0,
  initTexture: (texture: THREE.Texture) => {
    stubRendererProperties.set(texture, { __webglTexture: 1 });
  },
  setRenderTarget: () => {},
  getDrawingBufferSize: (size: THREE.Vector2) => size.set(1, 1),
  getCurrentViewport: (viewport: THREE.Vector4) => viewport.set(0, 0, 1, 1),
  initRenderTarget: (target: THREE.RenderTarget) => {
    target.textures = [stubTexture, stubTexture];
  },
  readRenderTargetPixelsAsync: async () => {},
  state: {
    activeTexture: () => null,
    bindTexture: () => null,
    unbindTexture: () => null,
  },
  render: () => {},
  properties: stubRendererProperties,
} as unknown as THREE.WebGLRenderer;
