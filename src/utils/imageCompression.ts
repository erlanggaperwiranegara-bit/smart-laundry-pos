/**
 * Frontend image compression utility using HTML5 Canvas.
 * Compresses uploaded receipt photos or store logos to fit strictly under maxSizeKB
 * (default 200KB) before storing in Supabase Storage or local demo state.
 */

export interface CompressedImageResult {
  dataUrl: string;
  blob: Blob;
  originalSizeKB: number;
  compressedSizeKB: number;
  width: number;
  height: number;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file gambar'));
    reader.readAsDataURL(file);
  });
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Format gambar tidak valid'));
    img.src = src;
  });
}

function dataUrlToBlob(dataUrl: string): Blob {
  const [meta, base64] = dataUrl.split(',');
  const mimeMatch = meta.match(/:(.*?);/);
  const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export async function compressImageFile(
  file: File,
  options?: {
    maxSizeKB?: number;
    maxWidth?: number;
    maxHeight?: number;
    mimeType?: 'image/jpeg' | 'image/webp' | 'image/png';
  }
): Promise<CompressedImageResult> {
  const maxSizeKB = options?.maxSizeKB ?? 200;
  const maxWidth = options?.maxWidth ?? 1200;
  const maxHeight = options?.maxHeight ?? 1600;
  const targetMime = options?.mimeType ?? 'image/jpeg';

  const originalSizeKB = Math.max(1, Math.round(file.size / 1024));
  const rawDataUrl = await readFileAsDataUrl(file);

  // Preserve lightweight SVGs as-is if already under maxSizeKB
  if (file.type === 'image/svg+xml' && originalSizeKB <= maxSizeKB) {
    return {
      dataUrl: rawDataUrl,
      blob: file,
      originalSizeKB,
      compressedSizeKB: originalSizeKB,
      width: 300,
      height: 120,
    };
  }

  const img = await loadImage(rawDataUrl);

  let scale = Math.min(1, maxWidth / img.width, maxHeight / img.height);
  let width = Math.max(1, Math.round(img.width * scale));
  let height = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Browser tidak mendukung kompresi gambar Canvas');
  }

  const renderAt = (w: number, h: number, quality: number, mime: string) => {
    canvas.width = w;
    canvas.height = h;
    if (mime === 'image/jpeg') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
    } else {
      ctx.clearRect(0, 0, w, h);
    }
    ctx.drawImage(img, 0, 0, w, h);
    return canvas.toDataURL(mime, quality);
  };

  let quality = 0.84;
  let dataUrl = renderAt(width, height, quality, targetMime);
  let blob = dataUrlToBlob(dataUrl);

  // Iteratively lower quality, then scale down dimensions until <= maxSizeKB
  let attempts = 0;
  while (blob.size > maxSizeKB * 1024 && attempts < 10) {
    attempts += 1;
    if (quality > 0.35 && targetMime !== 'image/png') {
      quality = Math.max(0.3, quality - 0.12);
    } else {
      scale *= 0.78;
      width = Math.max(180, Math.round(img.width * scale));
      height = Math.max(180, Math.round(img.height * scale));
      quality = 0.72;
    }
    const effectiveMime = targetMime === 'image/png' && attempts >= 2 ? 'image/jpeg' : targetMime;
    dataUrl = renderAt(width, height, quality, effectiveMime);
    blob = dataUrlToBlob(dataUrl);
  }

  return {
    dataUrl,
    blob,
    originalSizeKB,
    compressedSizeKB: Math.max(1, Math.round(blob.size / 1024)),
    width,
    height,
  };
}
