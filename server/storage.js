// File storage on Amazon S3. Attachments (request documents, LR copies, proof of
// receipt) used to be stored as base64 text inside the SQLite database; with S3
// enabled they are uploaded here instead and only a short reference such as
// "s3:uploads/2026/09/<uuid>.pdf" is kept in the record.
//
// S3 is optional: when S3_BUCKET is not set everything keeps working the old way
// (files stay inline in the database), so local development needs no AWS account.
//
// Credentials come from the standard AWS chain. On EC2, attach an IAM role to the
// instance and no keys are needed anywhere. S3_ENDPOINT is only for tests against
// an S3-compatible emulator.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { S3Client, PutObjectCommand, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { currentTenantCode, isDefaultTenant } from './tenantContext.js';
import { dataUrlToUint8Array, extractMimeFromDataUrl } from '../shared/poAttachments.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const { S3_BUCKET, S3_REGION, AWS_REGION, S3_ENDPOINT } = process.env;

export const s3Enabled = !!S3_BUCKET;

let client;
export const getS3Client = () => {
  if (!client) {
    client = new S3Client({
      region: S3_REGION || AWS_REGION || 'ap-southeast-2',
      ...(S3_ENDPOINT ? { endpoint: S3_ENDPOINT, forcePathStyle: true } : {})
    });
  }
  return client;
};

export const getBucket = () => S3_BUCKET;

// Only these types can be stored. The Content-Type saved with the object comes from
// this table (never from the client), so an upload can't be served back as HTML.
const TYPES = {
  pdf: { contentType: 'application/pdf', magic: [[0x25, 0x50, 0x44, 0x46]] },
  png: { contentType: 'image/png', magic: [[0x89, 0x50, 0x4e, 0x47]] },
  jpg: { contentType: 'image/jpeg', magic: [[0xff, 0xd8, 0xff]] },
  jpeg: { contentType: 'image/jpeg', magic: [[0xff, 0xd8, 0xff]] },
  doc: { contentType: 'application/msword', magic: [[0xd0, 0xcf, 0x11, 0xe0]] },
  xls: { contentType: 'application/vnd.ms-excel', magic: [[0xd0, 0xcf, 0x11, 0xe0]] },
  docx: { contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: [[0x50, 0x4b, 0x03, 0x04]] },
  xlsx: { contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: [[0x50, 0x4b, 0x03, 0x04]] }
};

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // base64 in a 15 MB JSON body tops out near 11 MB

const DATA_URL = /^data:[^;,]*(?:;[^;,]*)*;base64,/i;

// Validates a base64 data URL + file name and returns { buffer, ext, contentType }
// or { error } describing what is wrong.
export const parseUpload = (dataUrl, name) => {
  if (typeof dataUrl !== 'string' || !DATA_URL.test(dataUrl)) return { error: 'File must be sent as a base64 data URL.' };
  if (typeof name !== 'string' || !name.trim()) return { error: 'File name is required.' };
  const ext = name.trim().split('.').pop().toLowerCase();
  const type = TYPES[ext];
  if (!type) return { error: 'Only PDF, Word, Excel, JPG and PNG files are allowed.' };

  const buffer = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  if (buffer.length === 0) return { error: 'File is empty.' };
  if (buffer.length > MAX_FILE_BYTES) return { error: `File is too large (limit ${MAX_FILE_BYTES / 1024 / 1024} MB).` };

  const looksRight = type.magic.some((sig) => sig.every((byte, i) => buffer[i] === byte));
  if (!looksRight) return { error: 'File content does not match its file type.' };
  return { buffer, ext: ext === 'jpeg' ? 'jpg' : ext, contentType: type.contentType };
};

// The default company keeps the original "uploads/..." keys; every other
// company's files live under "uploads/t/<code>/..." so they never mix (and
// stay inside the uploads/ prefix the server's AWS permission allows).
const REF = /^s3:(uploads\/(?:t\/[a-z0-9]{3,20}\/)?\d{4}\/\d{2}\/[0-9a-f-]{36}\.[a-z0-9]{2,4})$/;

const tenantPrefix = (code = currentTenantCode()) => (isDefaultTenant(code) ? '' : `t/${code.toLowerCase()}/`);
const LEGACY_KEY = /^uploads\/\d{4}\//;

// True when a stored file reference belongs to the current company.
export const refBelongsToTenant = (ref, code = currentTenantCode()) => {
  const key = keyFromRef(ref);
  if (!key) return false;
  const prefix = tenantPrefix(code);
  return prefix ? key.startsWith(`uploads/${prefix}`) : LEGACY_KEY.test(key);
};

export const keyFromRef = (ref) => {
  const match = typeof ref === 'string' ? REF.exec(ref) : null;
  return match ? match[1] : null;
};

export const uploadFile = async ({ buffer, ext, contentType }) => {
  const now = new Date();
  const key = `uploads/${tenantPrefix()}${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${crypto.randomUUID()}.${ext}`;
  await getS3Client().send(new PutObjectCommand({
    Bucket: S3_BUCKET,
    Key: key,
    Body: buffer,
    ContentType: contentType,
    ServerSideEncryption: 'AES256'
  }));
  return `s3:${key}`;
};

// Stores a binary buffer to S3 if configured, or locally in data/uploads/
export const saveMediaBuffer = async ({ buffer, mimeType, filename }) => {
  const ext = (filename || '').split('.').pop() || (mimeType === 'application/pdf' ? 'pdf' : (mimeType?.includes('png') ? 'png' : 'jpg'));
  const cleanExt = ext.toLowerCase().replace(/[^a-z0-9]/g, '');

  if (s3Enabled) {
    return uploadFile({ buffer, ext: cleanExt, contentType: mimeType || 'application/octet-stream' });
  }

  // Local fallback storage
  const uploadDir = path.join(__dirname, 'data', 'uploads', ...tenantPrefix().split('/').filter(Boolean));
  if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
  }
  const savedFilename = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}.${cleanExt}`;
  const filePath = path.join(uploadDir, savedFilename);
  fs.writeFileSync(filePath, buffer);
  return `local:uploads/${tenantPrefix()}${savedFilename}`;
};

// Short-lived link the browser can open directly; the bucket itself stays private.
export const presignedUrl = (key, expiresIn = 300) =>
  getSignedUrl(
    getS3Client(),
    new GetObjectCommand({ Bucket: S3_BUCKET, Key: key, ResponseContentDisposition: 'inline' }),
    { expiresIn }
  );

// Reads a stored file (data URL, s3:, or local:) back into bytes for server-side PDF merging.
export const readStoredFileBuffer = async (ref) => {
  if (typeof ref !== 'string' || !ref) return null;
  if (ref.startsWith('data:')) {
    const bytes = dataUrlToUint8Array(ref);
    if (!bytes || bytes.length === 0) return null;
    return { buffer: Buffer.from(bytes), mimeType: extractMimeFromDataUrl(ref) };
  }
  if (ref.startsWith('s3:')) {
    if (!s3Enabled) return null;
    const key = keyFromRef(ref);
    if (!key || !refBelongsToTenant(ref)) return null;
    const resp = await getS3Client().send(new GetObjectCommand({ Bucket: S3_BUCKET, Key: key }));
    const bytes = await resp.Body.transformToByteArray();
    return { buffer: Buffer.from(bytes), mimeType: resp.ContentType || '' };
  }
  if (ref.startsWith('local:')) {
    const rel = ref.slice('local:'.length).replace(/\\/g, '/').replace(/^\/+/, '');
    const expectedPrefix = `uploads/${tenantPrefix()}`;
    if (isDefaultTenant()) {
      if (!/^uploads\/[^/]+$/.test(rel)) return null;
    } else if (!rel.startsWith(expectedPrefix)) {
      return null;
    }
    const baseDir = path.resolve(__dirname, 'data');
    const absPath = path.resolve(baseDir, rel);
    if (!absPath.startsWith(baseDir + path.sep) || !fs.existsSync(absPath)) return null;
    return { buffer: fs.readFileSync(absPath), mimeType: '' };
  }
  return null;
};
