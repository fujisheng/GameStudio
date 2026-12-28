#!/usr/bin/env node
/**
 * Generate Windows & desktop brand icon assets from the official GameStudio
 * source icon (`apps/desktop-electron/assets/icon-1024.png`, read-only).
 *
 * Outputs under `apps/desktop-electron/assets/`:
 *   - `icon.ico` : 7-entry multi-size ICO (16, 24, 32, 48, 64, 128 DIB BGRA32 + 256 PNG)
 *   - `icon.png` : 512x512 PNG
 *   - `tray.png` : 32x32 PNG
 */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO_ROOT = path.resolve(APP_DIR, "../..");

export const WINDOWS_ICON_SIZES = [16, 24, 32, 48, 64, 128, 256];

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function parseIcoDirectory(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 6) {
    throw new Error(`Invalid ICO: too short (${buf.length} bytes)`);
  }
  const reserved = buf.readUInt16LE(0);
  const type = buf.readUInt16LE(2);
  const count = buf.readUInt16LE(4);
  if (reserved !== 0 || type !== 1 || count <= 0) {
    throw new Error(`Invalid ICO header: reserved=${reserved}, type=${type}, count=${count}`);
  }
  const headerEnd = 6 + count * 16;
  if (buf.length < headerEnd) {
    throw new Error(`Invalid ICO: truncated directory (${buf.length} < ${headerEnd})`);
  }
  const entries = [];
  for (let i = 0; i < count; i += 1) {
    const off = 6 + i * 16;
    const widthByte = buf.readUInt8(off);
    const heightByte = buf.readUInt8(off + 1);
    const planes = buf.readUInt16LE(off + 4);
    const bpp = buf.readUInt16LE(off + 6);
    const size = buf.readUInt32LE(off + 8);
    const dataOffset = buf.readUInt32LE(off + 12);
    if (dataOffset + size > buf.length || size <= 0) {
      throw new Error(
        `Invalid ICO entry ${i}: offset=${dataOffset}, size=${size}, fileLen=${buf.length}`,
      );
    }
    const payload = buf.subarray(dataOffset, dataOffset + size);
    const isPng = payload.length >= 8 && payload.subarray(0, 8).equals(PNG_SIG);
    entries.push({
      width: widthByte === 0 ? 256 : widthByte,
      height: heightByte === 0 ? 256 : heightByte,
      planes,
      bpp,
      size,
      dataOffset,
      isPng,
    });
  }
  return entries;
}

function encodeDibBgra32(size, rgbaBuffer) {
  const expectedRgba = size * size * 4;
  if (rgbaBuffer.length !== expectedRgba) {
    throw new Error(`Expected ${expectedRgba} RGBA bytes for ${size}x${size}, got ${rgbaBuffer.length}`);
  }
  const headerSize = 40;
  const pixelBytes = size * size * 4;
  const maskRowStride = Math.ceil(size / 32) * 4;
  const maskBytes = maskRowStride * size;
  const dib = Buffer.alloc(headerSize + pixelBytes + maskBytes);

  // BITMAPINFOHEADER (40 bytes)
  dib.writeUInt32LE(headerSize, 0); // biSize
  dib.writeInt32LE(size, 4); // biWidth
  dib.writeInt32LE(size * 2, 8); // biHeight (XOR + AND masks combined)
  dib.writeUInt16LE(1, 12); // biPlanes
  dib.writeUInt16LE(32, 14); // biBitCount
  dib.writeUInt32LE(0, 16); // biCompression = BI_RGB
  dib.writeUInt32LE(pixelBytes + maskBytes, 20); // biSizeImage

  // Bottom-up BGRA pixel rows (AND mask stays zeroed for 32-bit alpha icons)
  for (let y = 0; y < size; y += 1) {
    const srcRow = (size - 1 - y) * size * 4;
    const dstRow = headerSize + y * size * 4;
    for (let x = 0; x < size; x += 1) {
      const si = srcRow + x * 4;
      const di = dstRow + x * 4;
      dib[di] = rgbaBuffer[si + 2]; // B
      dib[di + 1] = rgbaBuffer[si + 1]; // G
      dib[di + 2] = rgbaBuffer[si]; // R
      dib[di + 3] = rgbaBuffer[si + 3]; // A
    }
  }
  return dib;
}

function loadSharp() {
  return require("sharp");
}

export async function buildMultiSizeIcoBuffer(sourcePngPath) {
  const sharp = loadSharp();
  const images = [];

  for (const size of WINDOWS_ICON_SIZES) {
    if (size === 256) {
      const pngBuf = await sharp(sourcePngPath)
        .resize(size, size, { fit: "contain", kernel: "lanczos3" })
        .png({ compressionLevel: 9 })
        .toBuffer();
      images.push({ size, payload: pngBuf });
    } else {
      const rgbaBuf = await sharp(sourcePngPath)
        .resize(size, size, { fit: "contain", kernel: "lanczos3" })
        .ensureAlpha()
        .raw()
        .toBuffer();
      images.push({ size, payload: encodeDibBgra32(size, rgbaBuf) });
    }
  }

  const headerSize = 6;
  const dirEntrySize = 16;
  const dirSize = headerSize + images.length * dirEntrySize;
  const totalBytes = images.reduce((acc, item) => acc + item.payload.length, dirSize);
  const out = Buffer.alloc(totalBytes);

  // ICONDIR header
  out.writeUInt16LE(0, 0); // reserved
  out.writeUInt16LE(1, 2); // type = ICO
  out.writeUInt16LE(images.length, 4);

  let dataOffset = dirSize;
  for (let i = 0; i < images.length; i += 1) {
    const { size, payload } = images[i];
    const entryOff = headerSize + i * dirEntrySize;
    out.writeUInt8(size >= 256 ? 0 : size, entryOff);
    out.writeUInt8(size >= 256 ? 0 : size, entryOff + 1);
    out.writeUInt8(0, entryOff + 2); // color palette count
    out.writeUInt8(0, entryOff + 3); // reserved
    out.writeUInt16LE(1, entryOff + 4); // planes
    out.writeUInt16LE(32, entryOff + 6); // bits per pixel
    out.writeUInt32LE(payload.length, entryOff + 8);
    out.writeUInt32LE(dataOffset, entryOff + 12);
    payload.copy(out, dataOffset);
    dataOffset += payload.length;
  }

  return out;
}

export async function generateDesktopIcons(opts = {}) {
  const sourcePng = opts.sourcePng ?? path.join(APP_DIR, "assets", "icon-1024.png");
  const outputDir = opts.outputDir ?? path.join(APP_DIR, "assets");
  if (!fs.existsSync(sourcePng)) {
    throw new Error(`Source icon not found: ${sourcePng}`);
  }
  fs.mkdirSync(outputDir, { recursive: true });
  const sharp = loadSharp();

  const icoBuffer = await buildMultiSizeIcoBuffer(sourcePng);
  const entries = parseIcoDirectory(icoBuffer);
  const icoPath = path.join(outputDir, "icon.ico");
  fs.writeFileSync(icoPath, icoBuffer);

  const iconPngPath = path.join(outputDir, "icon.png");
  await sharp(sourcePng)
    .resize(512, 512, { fit: "contain", kernel: "lanczos3" })
    .png({ compressionLevel: 9 })
    .toFile(iconPngPath);

  const trayPngPath = path.join(outputDir, "tray.png");
  await sharp(sourcePng)
    .resize(32, 32, { fit: "contain", kernel: "lanczos3" })
    .png({ compressionLevel: 9 })
    .toFile(trayPngPath);

  return { icoPath, iconPngPath, trayPngPath, entries };
}

const isCli =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  generateDesktopIcons()
    .then((res) => {
      console.log(JSON.stringify({ ok: true, ...res }, null, 2));
    })
    .catch((err) => {
      console.error("[generate-icons] failed:", err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
