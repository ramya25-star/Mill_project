// Makes the Purchase Order PDF in the app and shares it (WhatsApp etc.).
// The page layout itself lives in shared/poPdfLayout.js (the server uses it too).
import { jsPDF } from 'jspdf';
import { PDFDocument } from 'pdf-lib';
import { Capacitor } from '@capacitor/core';
import { buildPoPdf as buildLayout } from '../../shared/poPdfLayout.js';
import { dataUrlToUint8Array, extractMimeFromDataUrl } from '../../shared/poAttachments.js';
import { mergePoWithAttachments } from '../../shared/mergePoPdf.js';

// The app's brand colour lives in a CSS variable; fall back to the default orange.
const brandColor = () => {
  try {
    const hex = getComputedStyle(document.documentElement).getPropertyValue('--primary-orange').trim();
    const m = /^#?([0-9a-f]{6})$/i.exec(hex);
    if (m) return [0, 2, 4].map(i => parseInt(m[1].slice(i, i + 2), 16));
  } catch { /* not in a browser */ }
  return undefined;
};

export const buildPoPdf = (po) => buildLayout(po, { jsPDF, brand: brandColor() });

const uint8ToBase64 = (bytes) => {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
};

export const downloadPdfBytes = (bytes, fileName) => {
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
};

/**
 * Builds the PO PDF and appends any attached images / PDF documents in upload order.
 * Returns a jsPDF-compatible wrapper ({ bytes, save, output }).
 */
export async function buildCombinedPoPdf(po, attachments = [], resolveUrlFn) {
  const baseDoc = buildPoPdf(po);
  if (!Array.isArray(attachments) || attachments.length === 0) {
    return baseDoc;
  }

  const poBytes = new Uint8Array(baseDoc.output('arraybuffer'));
  const resolvedItems = [];

  for (const att of attachments) {
    if (!att || !att.file) continue;
    try {
      let bytes = null;
      let mimeType = att.mimeType || '';
      if (typeof att.file === 'string' && att.file.startsWith('data:')) {
        bytes = dataUrlToUint8Array(att.file);
        mimeType = mimeType || extractMimeFromDataUrl(att.file);
      } else if (typeof att.file === 'string') {
        const url = typeof resolveUrlFn === 'function' ? await resolveUrlFn(att.file) : att.file;
        if (url) {
          const resp = await fetch(url);
          if (resp.ok) {
            bytes = new Uint8Array(await resp.arrayBuffer());
            mimeType = mimeType || (resp.headers.get('content-type') || '').split(';')[0].trim();
          }
        }
      }
      if (bytes && bytes.length > 0) {
        resolvedItems.push({ bytes, name: att.name, mimeType });
      }
    } catch (err) {
      console.warn(`[buildCombinedPoPdf] Could not load attachment "${att.name}":`, err?.message || err);
    }
  }

  if (resolvedItems.length === 0) {
    return baseDoc;
  }

  const combinedBytes = await mergePoWithAttachments(poBytes, resolvedItems, { PDFDocument });
  return {
    bytes: combinedBytes,
    save(fileName) {
      downloadPdfBytes(combinedBytes, fileName);
    },
    output(type) {
      if (type === 'blob') return new Blob([combinedBytes], { type: 'application/pdf' });
      if (type === 'arraybuffer') return combinedBytes.buffer;
      if (type === 'datauristring') return `data:application/pdf;base64,${uint8ToBase64(combinedBytes)}`;
      return combinedBytes;
    }
  };
}

const isCancel = (err) => /cancel|abort/i.test(`${err?.name} ${err?.message}`);

/**
 * Shares the PDF through the phone's share sheet (pick WhatsApp, then the supplier).
 * On a computer without file sharing, downloads the PDF and opens the supplier's
 * WhatsApp chat so it can be attached.
 *
 * @returns {Promise<'shared'|'downloaded'|'cancelled'>}
 */
export async function sharePoPdf(doc, { fileName, text, phone }) {
  const title = fileName.replace(/\.pdf$/i, '');

  if (Capacitor.isNativePlatform()) {
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import('@capacitor/filesystem'),
      import('@capacitor/share')
    ]);
    const base64 = doc.output('datauristring').split(',')[1];
    const { uri } = await Filesystem.writeFile({ path: fileName, data: base64, directory: Directory.Cache });
    try {
      await Share.share({ title, text, files: [uri], dialogTitle: 'Send PO' });
      return 'shared';
    } catch (err) {
      if (isCancel(err)) return 'cancelled';
      throw err;
    }
  }

  const blob = doc.output('blob');
  const file = new File([blob], fileName, { type: 'application/pdf' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title, text });
      return 'shared';
    } catch (err) {
      if (isCancel(err)) return 'cancelled';
      // fall through to download (e.g. share blocked by the browser)
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);

  const digits = String(phone || '').replace(/\D/g, '');
  window.open(`https://api.whatsapp.com/send?${digits ? `phone=${digits}&` : ''}text=${encodeURIComponent(text)}`, '_blank');
  return 'downloaded';
}
