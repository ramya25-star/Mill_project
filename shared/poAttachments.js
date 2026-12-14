// Pure helpers for normalizing and classifying order attachments across
// the React client and Node backend.

export const ALLOWED_PO_ATTACHMENT_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg'];

export const isAllowedAttachmentFile = (name = '', mimeType = '') => {
  const mime = String(mimeType || '').toLowerCase();
  if (mime === 'application/pdf' || mime === 'image/png' || mime === 'image/jpeg' || mime === 'image/jpg') {
    return true;
  }
  const ext = String(name || '').trim().split('.').pop().toLowerCase();
  return ALLOWED_PO_ATTACHMENT_EXTENSIONS.includes(ext);
};

export const getOrderAttachments = (order) => {
  if (!order || typeof order !== 'object') return [];
  if (Array.isArray(order.attachments) && order.attachments.length > 0) {
    return order.attachments
      .map((att, idx) => {
        if (!att) return null;
        if (typeof att === 'string') {
          return { file: att, name: `Attachment_${idx + 1}`, mimeType: '' };
        }
        const file = att.file || att.url || att.data || att.ref || '';
        if (!file) return null;
        return {
          file,
          name: att.name || att.fileName || `Attachment_${idx + 1}`,
          mimeType: att.mimeType || att.type || ''
        };
      })
      .filter(Boolean);
  }
  if (order.image) {
    return [{
      file: order.image,
      name: order.imageName || 'Attachment',
      mimeType: order.imageMimeType || ''
    }];
  }
  return [];
};

export const dataUrlToUint8Array = (dataUrl) => {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const meta = dataUrl.slice(5, commaIdx);
  const raw = dataUrl.slice(commaIdx + 1);
  if (/;base64/i.test(meta)) {
    if (typeof Buffer !== 'undefined') {
      return new Uint8Array(Buffer.from(raw, 'base64'));
    }
    const bin = atob(raw);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  const decoded = decodeURIComponent(raw);
  const bytes = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) bytes[i] = decoded.charCodeAt(i);
  return bytes;
};

export const extractMimeFromDataUrl = (dataUrl) => {
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:')) return '';
  const match = /^data:([^;,]+)/i.exec(dataUrl);
  return match ? match[1].toLowerCase() : '';
};

export const classifyAttachmentBytes = (bytes, name = '', mimeType = '') => {
  if (bytes && bytes.length >= 4) {
    // %PDF
    if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) return 'pdf';
    // PNG
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'png';
    // JPEG
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  }
  const mime = String(mimeType || '').toLowerCase();
  if (mime === 'application/pdf') return 'pdf';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/jpeg' || mime === 'image/jpg') return 'jpeg';

  const ext = String(name || '').trim().split('.').pop().toLowerCase();
  if (ext === 'pdf') return 'pdf';
  if (ext === 'png') return 'png';
  if (ext === 'jpg' || ext === 'jpeg') return 'jpeg';
  return 'unsupported';
};
