import * as THREE from 'three';

/**
 * Renders the "Your view" thumbnail from the chosen seat into a small offscreen
 * WebGLRenderTarget and reads the pixels back asynchronously to avoid frame stalls.
 */
export function createSeatViewRenderer(renderer, scene) {
  const width = 320;
  const height = 180;
  const renderTarget = new THREE.WebGLRenderTarget(width, height, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    format: THREE.RGBAFormat,
    type: THREE.UnsignedByteType,
    depthBuffer: true,
    samples: 0,
  });

  const previewCam = new THREE.PerspectiveCamera(62, width / height, 0.25, 700);
  const offCanvas = document.createElement('canvas');
  offCanvas.width = width;
  offCanvas.height = height;
  const ctx = offCanvas.getContext('2d');
  const imgData = ctx.createImageData(width, height);
  const pixelBuf = new Uint8Array(width * height * 4);
  let activeJobId = 0;

  async function captureFromPose(eyePos, lookAtPos) {
    const jobId = ++activeJobId;
    previewCam.position.copy(eyePos);
    previewCam.lookAt(lookAtPos);
    previewCam.updateMatrixWorld(true);

    const prevTarget = renderer.getRenderTarget();
    const prevXr = renderer.xr.enabled;
    renderer.xr.enabled = false;
    renderer.setRenderTarget(renderTarget);
    renderer.clear();
    renderer.render(scene, previewCam);
    renderer.setRenderTarget(prevTarget);
    renderer.xr.enabled = prevXr;

    if (typeof renderer.readRenderTargetPixelsAsync === 'function') {
      const pixels = await renderer.readRenderTargetPixelsAsync(renderTarget, 0, 0, width, height, pixelBuf);
      if (jobId !== activeJobId) return null;
      flipAndDraw(pixels);
    } else {
      renderer.readRenderTargetPixels(renderTarget, 0, 0, width, height, pixelBuf);
      if (jobId !== activeJobId) return null;
      flipAndDraw(pixelBuf);
    }

    return offCanvas.toDataURL('image/jpeg', 0.86);
  }

  function flipAndDraw(src) {
    const dst = imgData.data;
    const rowBytes = width * 4;
    for (let y = 0; y < height; y++) {
      const srcRow = (height - 1 - y) * rowBytes;
      const dstRow = y * rowBytes;
      for (let x = 0; x < rowBytes; x += 4) {
        dst[dstRow + x] = src[srcRow + x];
        dst[dstRow + x + 1] = src[srcRow + x + 1];
        dst[dstRow + x + 2] = src[srcRow + x + 2];
        dst[dstRow + x + 3] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  return {
    captureFromPose,
  };
}
