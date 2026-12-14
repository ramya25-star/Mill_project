// Merges the generated PO PDF with uploaded image/PDF attachments in exact
// upload order, using pdf-lib in both the browser and Node.js.
import { classifyAttachmentBytes } from './poAttachments.js';

const A4_WIDTH = 595.28;
const A4_HEIGHT = 841.89;
const IMAGE_MARGIN = 20;

/**
 * @param {Uint8Array|ArrayBuffer|Buffer} poPdfBytes
 * @param {Array<{ bytes: Uint8Array|ArrayBuffer|Buffer, name?: string, mimeType?: string, kind?: string }>} attachmentItems
 * @param {{ PDFDocument: any }} deps
 * @returns {Promise<Uint8Array>}
 */
export async function mergePoWithAttachments(poPdfBytes, attachmentItems = [], { PDFDocument } = {}) {
  const poBytes = poPdfBytes instanceof Uint8Array ? poPdfBytes : new Uint8Array(poPdfBytes);
  if (!Array.isArray(attachmentItems) || attachmentItems.length === 0) {
    return poBytes;
  }
  if (!PDFDocument) {
    throw new Error('PDFDocument dependency is required to merge PO attachments.');
  }

  const mergedPdf = await PDFDocument.load(poBytes);

  for (const item of attachmentItems) {
    if (!item || !item.bytes) continue;
    const bytes = item.bytes instanceof Uint8Array ? item.bytes : new Uint8Array(item.bytes);
    if (bytes.length === 0) continue;

    const kind = item.kind || classifyAttachmentBytes(bytes, item.name, item.mimeType);
    if (kind === 'unsupported') continue;

    try {
      if (kind === 'pdf') {
        const srcPdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
        const pageIndices = srcPdf.getPageIndices();
        if (pageIndices.length > 0) {
          const copiedPages = await mergedPdf.copyPages(srcPdf, pageIndices);
          for (const page of copiedPages) {
            mergedPdf.addPage(page);
          }
        }
      } else if (kind === 'png' || kind === 'jpeg') {
        const embedded = kind === 'png'
          ? await mergedPdf.embedPng(bytes)
          : await mergedPdf.embedJpg(bytes);
        const { width: imgW, height: imgH } = embedded.scale(1);
        if (!imgW || !imgH) continue;

        // Match portrait or landscape A4 so wide scans fit larger without cropping
        const isLandscape = imgW > imgH * 1.1;
        const pageW = isLandscape ? A4_HEIGHT : A4_WIDTH;
        const pageH = isLandscape ? A4_WIDTH : A4_HEIGHT;
        const availW = pageW - IMAGE_MARGIN * 2;
        const availH = pageH - IMAGE_MARGIN * 2;
        const scale = Math.min(availW / imgW, availH / imgH);
        const drawW = imgW * scale;
        const drawH = imgH * scale;

        const page = mergedPdf.addPage([pageW, pageH]);
        page.drawImage(embedded, {
          x: (pageW - drawW) / 2,
          y: (pageH - drawH) / 2,
          width: drawW,
          height: drawH
        });
      }
    } catch (err) {
      // Never corrupt the original PO PDF if a single legacy/broken attachment fails to decode
      console.warn(`[mergePoWithAttachments] Skipping attachment "${item.name || 'unnamed'}":`, err?.message || err);
    }
  }

  return mergedPdf.save();
}
