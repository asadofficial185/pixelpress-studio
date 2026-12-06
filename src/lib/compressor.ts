export type ImageMimeType = "image/webp" | "image/jpeg" | "image/png";

export interface LoadedImage {
  img: HTMLImageElement;
  width: number;
  height: number;
  objectUrl: string;
}

export interface RenderResult {
  blob: Blob;
  width: number;
  height: number;
  quality: number;
}

export interface TargetSizeResult extends RenderResult {
  iterations: number;
  hitTarget: boolean;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function mimeToExt(mimeType: string): string {
  if (mimeType === "image/jpeg") return "jpg";
  if (mimeType === "image/webp") return "webp";
  if (mimeType === "image/png") return "png";
  return "img";
}

export function loadImageFromBlob(file: Blob): Promise<LoadedImage> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      resolve({
        img,
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        objectUrl,
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error("Could not decode image file"));
    };
    img.src = objectUrl;
  });
}

export function resolveDimensions(
  origW: number,
  origH: number,
  opts: {
    width?: number;
    height?: number;
    lockAspect?: boolean;
    preventUpscale?: boolean;
  }
): { width: number; height: number } {
  let w = Number(opts.width) || origW;
  let h = Number(opts.height) || origH;

  if (opts.lockAspect) {
    if (opts.width && !opts.height) {
      h = Math.round((w * origH) / origW);
    } else if (!opts.width && opts.height) {
      w = Math.round((h * origW) / origH);
    }
  }

  if (opts.preventUpscale && (w > origW || h > origH)) {
    const ratio = Math.min(origW / w, origH / h);
    w = Math.max(1, Math.round(w * ratio));
    h = Math.max(1, Math.round(h * ratio));
  }

  return {
    width: Math.max(1, Math.round(w)),
    height: Math.max(1, Math.round(h)),
  };
}

export function renderToBlob(
  img: HTMLImageElement,
  opts: {
    width: number;
    height: number;
    mimeType: ImageMimeType;
    quality: number;
    bgColor?: string;
  }
): Promise<RenderResult> {
  const targetW = Math.max(1, Math.round(opts.width));
  const targetH = Math.max(1, Math.round(opts.height));
  const mimeType = opts.mimeType || "image/webp";
  const quality = Math.min(1, Math.max(0.01, Number(opts.quality) || 0.8));

  let srcCanvas: HTMLImageElement | HTMLCanvasElement = img;
  let curW = img.naturalWidth || img.width;
  let curH = img.naturalHeight || img.height;

  while (curW * 0.5 > targetW && curH * 0.5 > targetH) {
    const nextW = Math.max(targetW, Math.floor(curW * 0.5));
    const nextH = Math.max(targetH, Math.floor(curH * 0.5));
    const stepCanvas = document.createElement("canvas");
    stepCanvas.width = nextW;
    stepCanvas.height = nextH;
    const stepCtx = stepCanvas.getContext("2d");
    if (stepCtx) {
      stepCtx.imageSmoothingEnabled = true;
      stepCtx.imageSmoothingQuality = "high";
      stepCtx.drawImage(srcCanvas, 0, 0, nextW, nextH);
    }
    srcCanvas = stepCanvas;
    curW = nextW;
    curH = nextH;
  }

  const outCanvas = document.createElement("canvas");
  outCanvas.width = targetW;
  outCanvas.height = targetH;
  const ctx = outCanvas.getContext("2d");
  if (!ctx) {
    return Promise.reject(new Error("2D Canvas context unavailable"));
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";

  if (mimeType === "image/jpeg") {
    ctx.fillStyle = opts.bgColor || "#ffffff";
    ctx.fillRect(0, 0, targetW, targetH);
  }

  ctx.drawImage(srcCanvas, 0, 0, targetW, targetH);

  return new Promise((resolve, reject) => {
    outCanvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error(`Canvas encoding failed for ${mimeType}`));
          return;
        }
        resolve({ blob, width: targetW, height: targetH, quality });
      },
      mimeType,
      mimeType === "image/png" ? undefined : quality
    );
  });
}

export async function compressToTargetBytes(
  img: HTMLImageElement,
  opts: {
    origWidth: number;
    origHeight: number;
    mimeType: ImageMimeType;
    targetBytes: number;
    bgColor?: string;
    autoDownscale?: boolean;
  }
): Promise<TargetSizeResult> {
  const targetBytes = Math.max(1024, Math.round(opts.targetBytes));
  const mimeType = opts.mimeType || "image/webp";
  const baseW = opts.origWidth;
  const baseH = opts.origHeight;
  let steps = 0;

  async function searchQualityAtScale(scale: number): Promise<RenderResult> {
    const w = Math.max(16, Math.round(baseW * scale));
    const h = Math.max(16, Math.round(baseH * scale));

    if (mimeType === "image/png") {
      steps += 1;
      return renderToBlob(img, {
        width: w,
        height: h,
        mimeType,
        quality: 1,
        bgColor: opts.bgColor,
      });
    }

    let low = 0.05;
    let high = 1.0;
    let bestUnder: RenderResult | null = null;
    let smallestAttempt: RenderResult | null = null;

    for (let i = 0; i < 8; i++) {
      const mid = (low + high) / 2;
      steps += 1;
      const attempt = await renderToBlob(img, {
        width: w,
        height: h,
        mimeType,
        quality: mid,
        bgColor: opts.bgColor,
      });

      if (!smallestAttempt || attempt.blob.size < smallestAttempt.blob.size) {
        smallestAttempt = attempt;
      }

      if (attempt.blob.size <= targetBytes) {
        bestUnder = attempt;
        low = mid;
      } else {
        high = mid;
      }
    }

    return bestUnder || (smallestAttempt as RenderResult);
  }

  let result = await searchQualityAtScale(1.0);

  if (result.blob.size > targetBytes && opts.autoDownscale) {
    let sLow = 0.1;
    let sHigh = 0.95;
    let bestScaled = result;

    for (let j = 0; j < 7; j++) {
      const sMid = (sLow + sHigh) / 2;
      const scaledRes = await searchQualityAtScale(sMid);
      if (scaledRes.blob.size <= targetBytes) {
        bestScaled = scaledRes;
        sLow = sMid;
      } else {
        if (scaledRes.blob.size < bestScaled.blob.size) {
          bestScaled = scaledRes;
        }
        sHigh = sMid;
      }
    }
    result = bestScaled;
  }

  return {
    blob: result.blob,
    width: result.width,
    height: result.height,
    quality: result.quality,
    iterations: steps,
    hitTarget: result.blob.size <= targetBytes,
  };
}

export function generateSampleImageFile(): Promise<File> {
  const w = 1600;
  const h = 1000;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    return Promise.reject(new Error("2D Canvas context unavailable"));
  }

  const sky = ctx.createLinearGradient(0, 0, 0, h * 0.72);
  sky.addColorStop(0, "#0F2027");
  sky.addColorStop(0.45, "#2C5364");
  sky.addColorStop(0.85, "#E07A5F");
  sky.addColorStop(1, "#F2CC8F");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  const sun = ctx.createRadialGradient(1180, 320, 20, 1180, 320, 280);
  sun.addColorStop(0, "rgba(255, 250, 220, 0.98)");
  sun.addColorStop(0.28, "rgba(255, 210, 130, 0.7)");
  sun.addColorStop(1, "rgba(255, 160, 100, 0)");
  ctx.fillStyle = sun;
  ctx.fillRect(850, 20, 660, 620);

  const layers = [
    { color: "#3D405B", baseY: 560, amp: 130, freq: 0.0042, seed: 1.1 },
    { color: "#2A2D43", baseY: 660, amp: 110, freq: 0.0055, seed: 2.7 },
    { color: "#181B2C", baseY: 770, amp: 85, freq: 0.0072, seed: 4.3 },
  ];
  layers.forEach((layer) => {
    ctx.beginPath();
    ctx.moveTo(0, h);
    for (let x = 0; x <= w; x += 8) {
      const y =
        layer.baseY +
        Math.sin(x * layer.freq + layer.seed) * layer.amp +
        Math.cos(x * layer.freq * 2.3 + layer.seed) * (layer.amp * 0.35);
      ctx.lineTo(x, y);
    }
    ctx.lineTo(w, h);
    ctx.closePath();
    ctx.fillStyle = layer.color;
    ctx.fill();
  });

  const water = ctx.createLinearGradient(0, 790, 0, h);
  water.addColorStop(0, "rgba(4, 170, 109, 0.28)");
  water.addColorStop(1, "rgba(15, 23, 42, 0.92)");
  ctx.fillStyle = water;
  ctx.fillRect(0, 790, w, h - 790);

  ctx.fillStyle = "rgba(255, 255, 255, 0.14)";
  ctx.strokeStyle = "rgba(255, 255, 255, 0.45)";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.roundRect(90, 90, 620, 220, 20);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#6366F1";
  ctx.beginPath();
  ctx.roundRect(124, 126, 84, 84, 14);
  ctx.fill();

  ctx.fillStyle = "#FFFFFF";
  ctx.font = "bold 40px Segoe UI, Arial, sans-serif";
  ctx.fillText("PP", 140, 182);
  ctx.font = "bold 36px Segoe UI, Arial, sans-serif";
  ctx.fillText("Sample HD Test Picture", 232, 166);
  ctx.font = "24px Consolas, monospace";
  ctx.fillStyle = "#E0E7FF";
  ctx.fillText("1600 x 1000 px • Gradients + Sharp Edges", 232, 212);
  ctx.fillText("Drag split slider to inspect detail!", 124, 272);

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;
  let rng = 1337;
  for (let i = 0; i < data.length; i += 4) {
    rng = (rng * 1664525 + 1013904223) | 0;
    const noise = ((rng >> 24) & 7) - 3;
    data[i] = Math.min(255, Math.max(0, data[i] + noise));
    data[i + 1] = Math.min(255, Math.max(0, data[i + 1] + noise));
    data[i + 2] = Math.min(255, Math.max(0, data[i + 2] + noise));
  }
  ctx.putImageData(imgData, 0, 0);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Failed to generate sample image"));
        return;
      }
      resolve(new File([blob], "sample-landscape-hd.png", { type: "image/png" }));
    }, "image/png");
  });
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export async function createZipBlob(
  entries: Array<{ name: string; blob: Blob }>
): Promise<Blob> {
  const encoder = new TextEncoder();
  const localParts: BlobPart[] = [];
  const centralParts: ArrayBuffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = new Uint8Array(await entry.blob.arrayBuffer());
    const crc = crc32(dataBytes);
    const size = dataBytes.length;

    const localHeader = new ArrayBuffer(30 + nameBytes.length);
    const lv = new DataView(localHeader);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    new Uint8Array(localHeader, 30).set(nameBytes);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new ArrayBuffer(46 + nameBytes.length);
    const cv = new DataView(centralHeader);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    new Uint8Array(centralHeader, 46).set(nameBytes);

    centralParts.push(centralHeader);
    offset += localHeader.byteLength + size;
  }

  const centralSize = centralParts.reduce((acc, buf) => acc + buf.byteLength, 0);
  const endRecord = new ArrayBuffer(22);
  const ev = new DataView(endRecord);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return new Blob([...localParts, ...centralParts, endRecord], {
    type: "application/zip",
  });
}
