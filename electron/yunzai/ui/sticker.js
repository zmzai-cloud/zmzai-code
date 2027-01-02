import { decodeSprite, maxSpriteBytes, pngWebpInfo } from './sprite.js';

// Only trust raster headers, never a clipboard MIME label, URL or file extension.
// Read the size before invoking the browser's decoder, including progressive JPEG.
function jpegInfo(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 2; i + 4 < bytes.length && bytes[i] === 255; ) {
    while (bytes[i] === 255) i++;
    const marker = bytes[i++];
    if (marker === 0xda || marker === 0xd9 || i + 2 > bytes.length) break;
    const length = view.getUint16(i);
    if (length < 2 || i + length > bytes.length) break;
    if (marker >= 0xc0 && marker <= 0xc2 && length >= 11)
      return { mime: 'image/jpeg', width: view.getUint16(i + 5), height: view.getUint16(i + 3) };
    i += length;
  }
  throw Error('请使用完整的 JPG 图片');
}

export function materialInfo(bytes) {
  if (!(bytes instanceof Uint8Array) || !bytes.length) throw Error('图片无效，请重新选择');
  if (bytes.length > maxSpriteBytes) throw Error('请使用 8 MB 以内的图片');
  const info = bytes[0] === 255 && bytes[1] === 216 ? jpegInfo(bytes) : pngWebpInfo(bytes);
  const { width, height } = info;
  if (!width || !height || Math.max(width, height) > 8192 || width * height > 16 * 1024 * 1024)
    throw Error('图片过大，请先缩小到 1600 万像素以内，最长边不超过 8192 像素');
  return info;
}

async function asPng(image, alpha) {
  // Limit the encoded result as well as decoded memory. A pair of transparent
  // edge pixels also keeps very small rounded images valid as native sprites.
  const scale = Math.min(1, 1024 / Math.max(image.width, image.height));
  const w = Math.max(1, Math.round(image.width * scale));
  const h = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w + 4;
  canvas.height = h + 4;
  const ctx = canvas.getContext('2d');
  try {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(image, 2, 2, w, h);
    let rounded = true;
    if (alpha) {
      const pixels = ctx.getImageData(2, 2, w, h).data;
      for (let i = 3; i < pixels.length; i += 4)
        if (pixels[i] < 16) {
          rounded = false;
          break;
        }
    }
    if (rounded) {
      ctx.globalCompositeOperation = 'destination-in';
      ctx.roundRect(2, 2, w, h, Math.min(w, h) * 0.2);
      ctx.fill();
    }
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw Error('图片转换失败，请重新选择');
    return { bytes: new Uint8Array(await blob.arrayBuffer()), rounded };
  } finally {
    canvas.width = canvas.height = 0;
    image.close();
  }
}

// Use the existing strict path for transparent sprites and atlases. Never
// flatten an invalid atlas (or an animated image) into a generic portrait.
export async function prepareSticker(bytes) {
  const { width, height, mime, atlas, alpha } = materialInfo(bytes);
  const large = Math.max(width, height) > 2048;
  if (atlas || (alpha && !large)) {
    try {
      return { bytes, sprite: await decodeSprite(bytes) };
    } catch (err) {
      if (atlas || err.code !== 'OPAQUE_SPRITE') throw err;
    }
  }
  const image = await createImageBitmap(new Blob([bytes], { type: mime })).catch(() => {
    throw Error('图片无法解码，请使用 PNG、JPG 或 WebP');
  });
  const converted = await asPng(image, alpha && large);
  return { ...converted, sprite: await decodeSprite(converted.bytes), resized: large };
}
