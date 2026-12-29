/**
 * Every picture the site serves is resized and compressed here, with the same
 * codecs squoosh.app uses (published for Node as jSquash):
 *
 *   resize   Lanczos3 in linear light, which keeps film grain and fine bright
 *            detail from darkening the way ordinary resizing does.
 *   WebP     quality 85, slowest and best effort, with sharp chroma. Measured on
 *            these scans against the uncompressed resize, it lands at the size
 *            the old JPEGs were (Pillow, quality 84) with clearly less error in
 *            every colour channel. MozJPEG was tried too, and lost to both.
 *   MozJPEG  only the link-preview card: not every app that shows one reads WebP.
 *
 * sharp only reads files: it turns a picture the right way up and converts its
 * colours to sRGB.
 *
 * First time on a new Mac: npm install --prefix scripts
 */
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import resize, { initResize } from '@jsquash/resize';
import encodeJpeg, { init as initJpeg } from '@jsquash/jpeg/encode.js';
import encodeWebp, { init as initWebp } from '@jsquash/webp/encode.js';

export { sharp };
export const QUALITY = 85;
// For a source that is already a compressed web copy at its final size. There
// is no resize to hide a second compression in, so barely compress.
export const RECODE_QUALITY = 92;

// The codecs speak ImageData, which Node does not have.
globalThis.ImageData ??= class ImageData {
    constructor(data, width, height) { Object.assign(this, { data, width, height }); }
};
const wasm = async (file) => WebAssembly.compile(await readFile(new URL(import.meta.resolve(`@jsquash/${file}`))));
await initResize(await wasm('resize/lib/resize/pkg/squoosh_resize_bg.wasm'));
await initJpeg(await wasm('jpeg/codec/enc/mozjpeg_enc.wasm'));
await initWebp(await wasm('webp/codec/enc/webp_enc_simd.wasm'));

/** Upright, sRGB pixels from any JPEG, PNG or TIFF (a path or a Buffer). */
export async function readPicture(input, crop) {
    let image = sharp(input, { limitInputPixels: false }).rotate();
    if (crop) image = image.extract(crop);
    const { data, info } = await image.toColourspace('srgb').flatten({ background: '#fff' }).ensureAlpha()
        .raw({ depth: 'uchar' }).toBuffer({ resolveWithObject: true });
    // A copy: the resizer reads the whole buffer behind the pixels, not this view.
    return new ImageData(new Uint8ClampedArray(data), info.width, info.height);
}

/** Never enlarges. */
export async function scaleTo(picture, width, height = Math.round(picture.height * width / picture.width)) {
    if (width >= picture.width) return picture;
    return resize(picture, { width, height: Math.max(1, height) });
}

export const toWebp = async (picture, quality = QUALITY) =>
    Buffer.from(await encodeWebp(picture, { quality, method: 6, use_sharp_yuv: 1 }));
export const toJpeg = async (picture, quality = 88) => Buffer.from(await encodeJpeg(picture, { quality }));
