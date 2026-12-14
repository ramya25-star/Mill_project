// Integration and unit tests for:
//   1. Manual & existing supplier handling without duplicate DB records
//   2. Multi-attachment (images + PDFs + mixed + legacy) unified PO PDF merging
//   3. Booked status timestamp capture, immutability, backfill & IST duration labels
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PDFDocument } from 'pdf-lib';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'millmate-enhancements-'));
Object.assign(process.env, {
  DB_PATH: path.join(dir, 'alagiri.db'),
  PLATFORM_DB_PATH: path.join(dir, 'platform.db'),
  JWT_SECRET: 'enhancements-test-secret',
  PORT: '4188',
  WHATSAPP_DRY_RUN: '1',
  NODE_ENV: 'test',
  META_PO_TEMPLATE_NAME: 'po_dispatch_request_v2',
  META_DISPATCH_DAY_TEMPLATE_NAME: 'dispatchday_booking',
  META_OVERDUE_TEMPLATE_NAME: 'dispatch_overdue_reschedule',
  META_PENDING_TEMPLATE_NAME: 'dispatchdate_pending',
  META_SUMMARY_TEMPLATE_NAME: 'daily_summary',
  META_AVAILABILITY_TEMPLATE_NAME: 'availability_check',
  META_TEMPLATE_LANGUAGE: 'en'
});
delete process.env.META_APP_SECRET;
delete process.env.S3_BUCKET;
delete process.env.PUBLIC_BASE_URL;

// 1x1 valid PNG & minimal valid JPEG buffers
const TINY_PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BYTES.toString('base64')}`;

const TINY_JPG_BYTES = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAAMABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==',
  'base64'
);
const TINY_JPG_DATA_URL = `data:image/jpeg;base64,${TINY_JPG_BYTES.toString('base64')}`;

async function makeSamplePdfDataUrl(pageCount = 1, label = 'Sample') {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pageCount; i++) {
    const p = doc.addPage([400, 600]);
    p.drawText(`${label} - Page ${i + 1}`, { x: 40, y: 500, size: 16 });
  }
  const bytes = await doc.save();
  return {
    bytes,
    dataUrl: `data:application/pdf;base64,${Buffer.from(bytes).toString('base64')}`
  };
}

let server;
let dbModule;
let filesModule;
let storageModule;
let poAttachments;
let bookedDuration;
let adminToken;

const base = `http://localhost:${process.env.PORT}/api`;

const call = async (pathName, { method = 'GET', body, token } = {}) => {
  const res = await fetch(`${base}${pathName}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = null; }
  return { status: res.status, json, text };
};

before(async () => {
  ({ server } = await import('../index.js'));
  await new Promise(resolve => (server.listening ? resolve() : server.once('listening', resolve)));
  dbModule = await import('../db.js');
  filesModule = await import('../routes/files.js');
  storageModule = await import('../storage.js');
  poAttachments = await import('../../shared/poAttachments.js');
  bookedDuration = await import('../../shared/bookedDuration.js');

  const login = await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'Password123!' } });
  assert.equal(login.status, 200);
  adminToken = login.json.token;
});

after(async () => {
  await new Promise(resolve => server.close(resolve));
  dbModule.closeAllTenantDbs();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* ignore on Windows */ }
});

// -----------------------------------------------------------------------------
// FEATURE 1 TESTS: Manual & Existing Supplier Support Without Duplicate DB Records
// -----------------------------------------------------------------------------
test('Feature 1: Manual supplier persists across reload without creating duplicate supplier DB records', async () => {
  const beforeSuppliers = dbModule.db.prepare('SELECT COUNT(*) AS n FROM suppliers').get().n;

  const created = await call('/requests', {
    method: 'POST',
    token: adminToken,
    body: {
      id: 'REQ-F1-MANUAL',
      productName: 'Kraft Liner Roll',
      qty: 5,
      units: 'Kg',
      status: 'Pending',
      billTo: 'Alagiri Duplex Factory',
      shipTo: 'Alagiri Duplex Office',
      supplierId: '',
      suggestedSupplier: ''
    }
  });
  assert.equal(created.status, 201);

  // Admin assigns a manual supplier in Request Orders
  const updated = await call('/requests/REQ-F1-MANUAL', {
    method: 'PUT',
    token: adminToken,
    body: {
      supplierId: '',
      supplierName: 'Custom Cash Vendor',
      suggestedSupplier: 'Custom Cash Vendor',
      suggestedSupplierPhone: '+919876500123',
      isManualSupplier: true,
      poNumber: 'PO-2026-F1001',
      poDate: '2026-12-11T09:00:00.000Z',
      status: 'No Response'
    }
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.json.supplierName, 'Custom Cash Vendor');
  assert.equal(updated.json.suggestedSupplier, 'Custom Cash Vendor');
  assert.equal(updated.json.supplierId, '');

  // Re-fetch list (simulating browser refresh / reopening request)
  const listRes = await call('/requests', { token: adminToken });
  assert.equal(listRes.status, 200);
  const reloaded = listRes.json.find(r => r.id === 'REQ-F1-MANUAL');
  assert.equal(reloaded.suggestedSupplier, 'Custom Cash Vendor');
  assert.equal(reloaded.isManualSupplier, true);

  // Suppliers table count must NOT have increased
  const afterSuppliers = dbModule.db.prepare('SELECT COUNT(*) AS n FROM suppliers').get().n;
  assert.equal(afterSuppliers, beforeSuppliers, 'manual entry must not create duplicate supplier records');

  // Generated PO PDF endpoint works cleanly for manual supplier
  const pdfResp = await fetch(`${base}/files/po/REQ-F1-MANUAL.pdf`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(pdfResp.status, 200);
  const pdfBytes = new Uint8Array(await pdfResp.arrayBuffer());
  const parsedPdf = await PDFDocument.load(pdfBytes);
  assert.equal(parsedPdf.getPageCount(), 1);
});

// -----------------------------------------------------------------------------
// FEATURE 2 TESTS: PO + Image/PDF/Mixed Attachment Merging & Validation
// -----------------------------------------------------------------------------
test('Feature 2: Attachment validation accepts PDF/JPG/PNG and rejects unsupported formats', () => {
  assert.equal(poAttachments.isAllowedAttachmentFile('invoice.pdf', 'application/pdf'), true);
  assert.equal(poAttachments.isAllowedAttachmentFile('scan.jpg', 'image/jpeg'), true);
  assert.equal(poAttachments.isAllowedAttachmentFile('photo.PNG', 'image/png'), true);
  assert.equal(poAttachments.isAllowedAttachmentFile('notes.txt', 'text/plain'), false);
  assert.equal(poAttachments.isAllowedAttachmentFile('sheet.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), false);
  assert.equal(poAttachments.isAllowedAttachmentFile('doc.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'), false);
});

test('Feature 2: PO generation without attachments keeps 1-page layout; Scenario A (1 image, 3 images) appends pages in order', async () => {
  const noAttBuf = await filesModule.generatePoPdfBuffer({
    id: 'REQ-PO-NOATT',
    poNumber: 'PO-2026-NOATT',
    supplierId: 'sup-1',
    billTo: 'Alagiri Duplex Factory',
    items: [{ productName: 'Bearings', qty: 10, units: 'Nos' }]
  });
  const noAttDoc = await PDFDocument.load(noAttBuf);
  assert.equal(noAttDoc.getPageCount(), 1);

  const oneImgBuf = await filesModule.generatePoPdfBuffer({
    id: 'REQ-PO-1IMG',
    poNumber: 'PO-2026-1IMG',
    supplierId: 'sup-1',
    billTo: 'Alagiri Duplex Factory',
    items: [{ productName: 'Bearings', qty: 10, units: 'Nos' }],
    attachments: [{ file: TINY_PNG_DATA_URL, name: 'img1.png', mimeType: 'image/png' }]
  });
  const oneImgDoc = await PDFDocument.load(oneImgBuf);
  assert.equal(oneImgDoc.getPageCount(), 2);

  // Create a 200x100 PNG (landscape) via valid local file or 3 TINY_PNGs + JPG
  const threeImgBuf = await filesModule.generatePoPdfBuffer({
    id: 'REQ-PO-3IMG',
    poNumber: 'PO-2026-3IMG',
    supplierId: 'sup-1',
    billTo: 'Alagiri Duplex Factory',
    items: [{ productName: 'Bearings', qty: 10, units: 'Nos' }],
    attachments: [
      { file: TINY_PNG_DATA_URL, name: 'img1.png', mimeType: 'image/png' },
      { file: TINY_PNG_DATA_URL, name: 'img2.png', mimeType: 'image/png' },
      { file: TINY_PNG_DATA_URL, name: 'img3.png', mimeType: 'image/png' }
    ]
  });
  const threeImgDoc = await PDFDocument.load(threeImgBuf);
  assert.equal(threeImgDoc.getPageCount(), 4);
});

test('Feature 2: Scenario B (single & multiple PDFs) and Scenario C (mixed images + PDF + image) preserve page order via HTTP endpoint', async () => {
  const pdfTwoPages = await makeSamplePdfDataUrl(2, 'SpecSheet');
  const pdfOnePage = await makeSamplePdfDataUrl(1, 'Terms');

  // Store one attachment using local storage helper to verify stored ref retrieval too
  const localRef = await storageModule.saveMediaBuffer({
    buffer: TINY_PNG_BYTES,
    mimeType: 'image/png',
    filename: 'scan-local.png'
  });

  const mixedReq = await call('/requests', {
    method: 'POST',
    token: adminToken,
    body: {
      id: 'REQ-F2-MIXED',
      productName: 'Hydraulic Pump',
      qty: 2,
      units: 'Nos',
      status: 'No Response',
      poNumber: 'PO-2026-MIX01',
      poDate: '2026-12-11T09:00:00.000Z',
      billTo: 'Alagiri Duplex Factory',
      supplierId: 'sup-1',
  // 1 PO page + 1 PNG + 1 JPG + 1 local PNG + 2-page PDF + 1-page PDF + 1 PNG = 8 pages
      attachments: [
        { file: TINY_PNG_DATA_URL, name: 'photo1.png', mimeType: 'image/png' },
        { file: TINY_JPG_DATA_URL, name: 'photo-jpg.jpg', mimeType: 'image/jpeg' },
        { file: localRef, name: 'scan-local.png', mimeType: 'image/png' },
        { file: pdfTwoPages.dataUrl, name: 'specs.pdf', mimeType: 'application/pdf' },
        { file: pdfOnePage.dataUrl, name: 'terms.pdf', mimeType: 'application/pdf' },
        { file: TINY_PNG_DATA_URL, name: 'photo2.png', mimeType: 'image/png' }
      ],
      image: TINY_PNG_DATA_URL,
      imageName: 'photo1.png'
    }
  });
  assert.equal(mixedReq.status, 201);

  const pdfResp = await fetch(`${base}/files/po/REQ-F2-MIXED.pdf`, {
    headers: { Authorization: `Bearer ${adminToken}` }
  });
  assert.equal(pdfResp.status, 200);
  const combinedBytes = new Uint8Array(await pdfResp.arrayBuffer());
  const combinedDoc = await PDFDocument.load(combinedBytes);
  assert.equal(combinedDoc.getPageCount(), 8, '1 PO page + 1 PNG + 1 JPG + 1 local PNG + 2 PDF pages + 1 PDF page + 1 PNG = 8 pages');

  // Verify Scenario B's embedded PDF pages kept their exact original 400x600 page size in order (pages index 4, 5, 6)
  assert.equal(Math.round(combinedDoc.getPage(4).getWidth()), 400);
  assert.equal(Math.round(combinedDoc.getPage(4).getHeight()), 600);
  assert.equal(Math.round(combinedDoc.getPage(5).getWidth()), 400);
  assert.equal(Math.round(combinedDoc.getPage(6).getWidth()), 400);

  // Verify backward-compatible legacy order with single `image` only (no `attachments` array)
  const legacyBuf = await filesModule.generatePoPdfBuffer({
    id: 'REQ-LEGACY-IMG',
    poNumber: 'PO-LEGACY',
    supplierId: 'sup-1',
    billTo: 'Alagiri Duplex Factory',
    items: [{ productName: 'Valve', qty: 1, units: 'Nos' }],
    image: TINY_PNG_DATA_URL,
    imageName: 'legacy.png'
  });
  const legacyDoc = await PDFDocument.load(legacyBuf);
  assert.equal(legacyDoc.getPageCount(), 2);

  // Verify invalid/corrupt attachment doesn't corrupt the base PO PDF
  const corruptBuf = await filesModule.generatePoPdfBuffer({
    id: 'REQ-CORRUPT-ATT',
    poNumber: 'PO-CORRUPT',
    supplierId: 'sup-1',
    billTo: 'Alagiri Duplex Factory',
    items: [{ productName: 'Valve', qty: 1, units: 'Nos' }],
    attachments: [{ file: 'data:application/pdf;base64,Tm90QVBkZg==', name: 'broken.pdf' }]
  });
  const corruptDoc = await PDFDocument.load(corruptBuf);
  assert.equal(corruptDoc.getPageCount(), 1);
});

// -----------------------------------------------------------------------------
// FEATURE 3 TESTS: Booked Duration Calculation, Immutability, & Backfill
// -----------------------------------------------------------------------------
test('Feature 3: IST duration formatting matches Today, 1 Day Ago, 6/7/14/30 Days Ago and never invents missing dates', () => {
  const now = new Date('2026-12-11T08:30:00Z'); // 14:00 IST on 2026-12-11

  assert.equal(bookedDuration.formatBookedDuration({ booked_at: '2026-12-11T04:00:00Z' }, now), 'Today');
  // 18:00 UTC on Dec 10 = 23:30 IST on Dec 10 (yesterday in IST!)
  assert.equal(bookedDuration.formatBookedDuration({ booked_at: '2026-12-10T18:00:00Z' }, now), '1 Day Ago');
  assert.equal(bookedDuration.formatBookedDuration({ booked_at: '2026-12-05T06:00:00Z' }, now), '6 Days Ago');
  assert.equal(bookedDuration.formatBookedDuration({ booked_at: '2026-12-04T06:00:00Z' }, now), '7 Days Ago');
  assert.equal(bookedDuration.formatBookedDuration({ booked_at: '2026-11-27T06:00:00Z' }, now), '14 Days Ago');
  assert.equal(bookedDuration.formatBookedDuration({ booked_at: '2026-11-11T06:00:00Z' }, now), '30 Days Ago');

  // Missing booking timestamp returns null rather than using created_at / updated_at
  assert.equal(
    bookedDuration.formatBookedDuration({ status: 'Booked', created_at: '2026-11-01 00:00:00', updated_at: '2026-12-01 00:00:00' }, now),
    null
  );
});

test('Feature 3: Booked timestamp is recorded on Booked transition, preserved across edits, and backfilled only from real history', async () => {
  // 1. Create Acknowledged order
  const resCreate = await call('/requests', {
    method: 'POST',
    token: adminToken,
    body: {
      id: 'REQ-F3-BOOK',
      productName: 'Yellow Dye',
      qty: 400,
      units: 'Kg',
      status: 'Acknowledged',
      poNumber: 'PO-2026-511266',
      supplierId: 'sup-1',
      history: [{ status: 'Pending', timestamp: '2026-12-01T08:00:00Z', updatedBy: 'Employee' }]
    }
  });
  assert.equal(resCreate.status, 201);
  assert.equal(resCreate.json.bookedAt || null, null);

  // 2. Move to Booked
  const historicalBookedIso = '2026-12-04T09:15:00.000Z';
  const resBook = await call('/requests/REQ-F3-BOOK', {
    method: 'PUT',
    token: adminToken,
    body: {
      status: 'Booked',
      bookedAt: historicalBookedIso,
      history: [
        { status: 'Pending', timestamp: '2026-12-01T08:00:00Z', updatedBy: 'Employee' },
        { status: 'Booked', timestamp: historicalBookedIso, updatedBy: 'Johnson' }
      ]
    }
  });
  assert.equal(resBook.status, 200);
  assert.equal(resBook.json.bookedAt, historicalBookedIso);

  // 3. Edit unrelated details (dueDate, transportMode, expectedDispatchDate) -> bookedAt must NOT reset
  const resEdit = await call('/requests/REQ-F3-BOOK', {
    method: 'PUT',
    token: adminToken,
    body: {
      transportMode: 'Gokila Lorry',
      expectedDispatchDate: '2026-12-15'
    }
  });
  assert.equal(resEdit.status, 200);
  assert.equal(resEdit.json.bookedAt, historicalBookedIso, 'editing unrelated fields must not reset bookedAt');
  assert.equal(resEdit.json.transportMode, 'Gokila Lorry');

  // 4. Historical row backfill check: one Booked row with history, one without any Booked timestamp
  dbModule.db.prepare(`
    INSERT INTO requests (id, status, data, booked_at, created_at, updated_at)
    VALUES ('REQ-HIST-WITH', 'Booked', ?, NULL, '2026-10-01 10:00:00', '2026-12-01 10:00:00')
  `).run(JSON.stringify({
    id: 'REQ-HIST-WITH',
    status: 'Booked',
    history: [{ status: 'Booked', timestamp: '2026-11-20T09:00:00.000Z', updatedBy: 'Johnson' }]
  }));
  dbModule.db.prepare(`
    INSERT INTO requests (id, status, data, booked_at, created_at, updated_at)
    VALUES ('REQ-HIST-NONE', 'Booked', ?, NULL, '2026-10-01 10:00:00', '2026-12-01 10:00:00')
  `).run(JSON.stringify({ id: 'REQ-HIST-NONE', status: 'Booked', history: [] }));

  dbModule.initTenantSchema(dbModule.db);
  const rowWith = dbModule.db.prepare('SELECT booked_at FROM requests WHERE id = ?').get('REQ-HIST-WITH');
  const rowNone = dbModule.db.prepare('SELECT booked_at FROM requests WHERE id = ?').get('REQ-HIST-NONE');
  assert.equal(rowWith.booked_at, '2026-11-20T09:00:00.000Z');
  assert.equal(rowNone.booked_at, null, 'must never invent a booking timestamp from created_at/updated_at');
});

// -----------------------------------------------------------------------------
// FEATURE 4 & 5 TESTS: Acknowledged Dispatch Countdown & Booked Booking Age
// -----------------------------------------------------------------------------
test('Feature 4: Acknowledged countdown uses stored Dispatch Date only, handles today/future/overdue, and skips missing dates', () => {
  const now = new Date('2026-12-11T08:30:00Z'); // 14:00 IST on 2026-12-11

  // Today -> TODAY
  assert.deepEqual(
    bookedDuration.getDispatchCountdownInfo({ status: 'Acknowledged', dispatch_date: '2026-12-11' }, now),
    { diffDays: 0, numberText: 'TODAY', label: 'DISPATCH', tone: 'today' }
  );
  // Tomorrow -> 1 DAY LEFT
  assert.deepEqual(
    bookedDuration.getDispatchCountdownInfo({ status: 'Acknowledged', expectedDispatchDate: '2026-12-12' }, now),
    { diffDays: 1, numberText: '1', label: 'DAY LEFT', tone: 'soon' }
  );
  // 7, 14, 25 days left
  assert.deepEqual(
    bookedDuration.getDispatchCountdownInfo({ status: 'Acknowledged', dispatch_date: '2026-12-18' }, now),
    { diffDays: 7, numberText: '7', label: 'DAYS LEFT', tone: 'countdown' }
  );
  assert.deepEqual(
    bookedDuration.getDispatchCountdownInfo({ status: 'Acknowledged', dispatch_date: '2027-01-05' }, now),
    { diffDays: 25, numberText: '25', label: 'DAYS LEFT', tone: 'countdown' }
  );
  // Overdue (yesterday & 3 days ago)
  assert.deepEqual(
    bookedDuration.getDispatchCountdownInfo({ status: 'Acknowledged', dispatch_date: '2026-12-10' }, now),
    { diffDays: -1, numberText: '1', label: 'DAY OVERDUE', tone: 'overdue' }
  );
  assert.deepEqual(
    bookedDuration.getDispatchCountdownInfo({ status: 'Acknowledged', dispatch_date: '2026-12-08' }, now),
    { diffDays: -3, numberText: '3', label: 'DAYS OVERDUE', tone: 'overdue' }
  );
  // Missing dispatch date returns null (never falls back to created_at or booked_at)
  assert.equal(
    bookedDuration.getDispatchCountdownInfo({ status: 'Acknowledged', created_at: '2026-12-01', booked_at: '2026-12-05T00:00:00Z' }, now),
    null
  );
});

test('Feature 5: Booked age indicator returns structured large number + label from Booked timestamp only', () => {
  const now = new Date('2026-12-11T08:30:00Z'); // 14:00 IST on 2026-12-11

  assert.deepEqual(
    bookedDuration.getBookedAgeInfo({ status: 'Booked', booked_at: '2026-12-11T04:00:00Z' }, now),
    { days: 0, numberText: 'TODAY', label: 'BOOKED', eyebrow: 'STATUS' }
  );
  assert.deepEqual(
    bookedDuration.getBookedAgeInfo({ status: 'Booked', booked_at: '2026-12-10T18:00:00Z' }, now),
    { days: 1, numberText: '1', label: 'DAY AGO', eyebrow: 'BOOKED' }
  );
  assert.deepEqual(
    bookedDuration.getBookedAgeInfo({ status: 'Booked', booked_at: '2026-12-04T06:00:00Z' }, now),
    { days: 7, numberText: '7', label: 'DAYS AGO', eyebrow: 'BOOKED' }
  );
  assert.deepEqual(
    bookedDuration.getBookedAgeInfo({ status: 'Booked', booked_at: '2026-11-16T06:00:00Z' }, now),
    { days: 25, numberText: '25', label: 'DAYS AGO', eyebrow: 'BOOKED' }
  );
  // Ignores dispatch_date and created_at when booked_at/history is missing
  assert.equal(
    bookedDuration.getBookedAgeInfo({ status: 'Booked', dispatch_date: '2026-12-20', created_at: '2026-12-01 00:00:00' }, now),
    null
  );
});

// -----------------------------------------------------------------------------
// FEATURE 6 TESTS: User Management, Employee ID, Duplicate Validation, RBAC & Disable
// -----------------------------------------------------------------------------
test('Feature 6: User Management supports employeeId, username editing, duplicate prevention, disable/enable, password reset, and RBAC', async () => {
  // 1. Create employee with Employee ID
  const createRes = await call('/users', {
    method: 'POST',
    token: adminToken,
    body: {
      username: 'ramesh_f6',
      employeeId: 'EMP-0047',
      name: 'Ramesh Kumar',
      role: 'Employee',
      department: 'Store / Logistics',
      email: 'ramesh.f6@alagiri.test',
      phone: '9876500047'
    }
  });
  // Create Store / Logistics department first if not seeded yet
  if (createRes.status === 400 && /department/i.test(createRes.json?.error || '')) {
    const deptCreate = await call('/departments', {
      method: 'POST',
      token: adminToken,
      body: { name: 'Store / Logistics' }
    });
    assert.ok(deptCreate.status === 201 || deptCreate.status === 200);
    const retryCreate = await call('/users', {
      method: 'POST',
      token: adminToken,
      body: {
        username: 'ramesh_f6',
        employeeId: 'EMP-0047',
        name: 'Ramesh Kumar',
        role: 'Employee',
        department: 'Store / Logistics',
        email: 'ramesh.f6@alagiri.test',
        phone: '9876500047'
      }
    });
    assert.equal(retryCreate.status, 201);
    assert.ok(retryCreate.json.tempPassword && retryCreate.json.tempPassword.length >= 8);
  } else {
    assert.equal(createRes.status, 201);
    assert.ok(createRes.json.tempPassword && createRes.json.tempPassword.length >= 8);
  }

  // Verify employee is returned with employeeId and mustChangePassword
  const listRes = await call('/users', { token: adminToken });
  assert.equal(listRes.status, 200);
  const ramesh = listRes.json.find((u) => u.username === 'ramesh_f6');
  assert.ok(ramesh);
  assert.equal(ramesh.employeeId, 'EMP-0047');
  assert.equal(ramesh.disabled, false);
  assert.equal(ramesh.mustChangePassword, true);

  // 2. Prevent duplicate username and duplicate employeeId on create (case-insensitive)
  const dupUserRes = await call('/users', {
    method: 'POST',
    token: adminToken,
    body: {
      username: 'RAMESH_F6',
      employeeId: 'EMP-9999',
      name: 'Another User',
      role: 'Employee',
      department: 'Store / Logistics',
      email: 'other1.f6@alagiri.test',
      phone: '9876500048'
    }
  });
  assert.equal(dupUserRes.status, 409);

  const dupEmpIdRes = await call('/users', {
    method: 'POST',
    token: adminToken,
    body: {
      username: 'another_f6',
      employeeId: 'emp-0047',
      name: 'Another User',
      role: 'Employee',
      department: 'Store / Logistics',
      email: 'other2.f6@alagiri.test',
      phone: '9876500049'
    }
  });
  assert.equal(dupEmpIdRes.status, 409);

  // Create second user for edit duplicate tests & historical order ownership
  const secondRes = await call('/users', {
    method: 'POST',
    token: adminToken,
    body: {
      username: 'second_f6',
      employeeId: 'EMP-0099',
      name: 'Suresh Babu',
      role: 'Employee',
      department: 'Store / Logistics',
      email: 'suresh.f6@alagiri.test',
      phone: '9876500050',
      password: 'TempPass123!'
    }
  });
  assert.equal(secondRes.status, 201);

  // Login as Ramesh (auto-generated password) and reset via Admin to custom password first
  const resetCustom = await call(`/users/${ramesh.id}/reset-password`, {
    method: 'POST',
    token: adminToken,
    body: { newPassword: 'RameshReset9!' }
  });
  assert.equal(resetCustom.status, 200);
  assert.equal(resetCustom.json.tempPassword, 'RameshReset9!');

  // Ramesh logs in, mustChangePassword is true, changes password, creates a request (historical record)
  const empLogin = await call('/auth/login', {
    method: 'POST',
    body: { username: 'ramesh_f6', password: 'RameshReset9!' }
  });
  assert.equal(empLogin.status, 200);
  assert.equal(empLogin.json.user.mustChangePassword, true);
  let empToken = empLogin.json.token;

  const forceChange = await call('/auth/force-change-password', {
    method: 'POST',
    token: empToken,
    body: { newPassword: 'EmployeeOwnPass1!' }
  });
  assert.equal(forceChange.status, 200);

  // RBAC: Employee must NOT be able to view users, create users, edit another user, or reset passwords
  const rbacGet = await call('/users', { token: empToken });
  assert.equal(rbacGet.status, 403);
  const rbacCreate = await call('/users', {
    method: 'POST',
    token: empToken,
    body: { username: 'hacker', name: 'Hacker', role: 'Main Admin', department: 'Store / Logistics', email: 'h@x.com', phone: '9876500001' }
  });
  assert.equal(rbacCreate.status, 403);
  const rbacReset = await call(`/users/${ramesh.id}/reset-password`, {
    method: 'POST',
    token: empToken,
    body: { newPassword: 'hacked123' }
  });
  assert.equal(rbacReset.status, 403);

  // Employee creates a request so we can confirm disabling never deletes historical records
  const empReq = await call('/requests', {
    method: 'POST',
    token: empToken,
    body: {
      id: 'REQ-F6-HISTORY',
      productName: 'Bearing Belt',
      qty: 3,
      units: 'Nos',
      status: 'Pending',
      billTo: 'Alagiri Duplex Factory'
    }
  });
  assert.equal(empReq.status, 201);

  // 3. Admin edits name, username, employeeId, role, department; duplicate check on edit
  const secondUser = (await call('/users', { token: adminToken })).json.find((u) => u.username === 'second_f6');
  const dupEditEmpId = await call(`/users/${ramesh.id}`, {
    method: 'PUT',
    token: adminToken,
    body: { employeeId: 'EMP-0099' }
  });
  assert.equal(dupEditEmpId.status, 409);

  const editRes = await call(`/users/${ramesh.id}`, {
    method: 'PUT',
    token: adminToken,
    body: {
      name: 'Ramesh K',
      username: 'ramesh_renamed',
      employeeId: 'EMP-0047-A',
      role: 'Sub Admin',
      department: 'Kraft Mill',
      permissions: { approve_requests: true, manage_suppliers: false, view_logs: true, edit_orders: false }
    }
  });
  assert.equal(editRes.status, 200);
  assert.equal(editRes.json.name, 'Ramesh K');
  assert.equal(editRes.json.username, 'ramesh_renamed');
  assert.equal(editRes.json.employeeId, 'EMP-0047-A');
  assert.equal(editRes.json.role, 'Sub Admin');

  // Even Sub Admin cannot access User Management APIs (Main Admin only)
  const subAdminUsers = await call('/users', { token: empToken });
  assert.equal(subAdminUsers.status, 403);

  // 4. Disable account -> blocks login (403) and existing JWT (401), preserves historical request
  const disableRes = await call(`/users/${ramesh.id}`, {
    method: 'PUT',
    token: adminToken,
    body: { ...editRes.json, disabled: true }
  });
  assert.equal(disableRes.status, 200);
  assert.equal(disableRes.json.disabled, true);

  const disabledLogin = await call('/auth/login', {
    method: 'POST',
    body: { username: 'ramesh_renamed', password: 'EmployeeOwnPass1!' }
  });
  assert.equal(disabledLogin.status, 403);

  const disabledApiCall = await call('/requests', { token: empToken });
  assert.equal(disabledApiCall.status, 401);

  const allReqs = await call('/requests', { token: adminToken });
  assert.equal(allReqs.status, 200);
  const historyRow = allReqs.json.find((r) => r.id === 'REQ-F6-HISTORY');
  assert.ok(historyRow);
  assert.equal(historyRow.productName, 'Bearing Belt');

  // 5. Re-enable account -> login succeeds again
  const enableRes = await call(`/users/${ramesh.id}`, {
    method: 'PUT',
    token: adminToken,
    body: { ...disableRes.json, disabled: false }
  });
  assert.equal(enableRes.status, 200);
  assert.equal(enableRes.json.disabled, false);

  const reEnabledLogin = await call('/auth/login', {
    method: 'POST',
    body: { username: 'ramesh_renamed', password: 'EmployeeOwnPass1!' }
  });
  assert.equal(reEnabledLogin.status, 200);

  // 6. Random secure reset password works and sets mustChangePassword = true
  const randomReset = await call(`/users/${ramesh.id}/reset-password`, {
    method: 'POST',
    token: adminToken,
    body: { newPassword: '' }
  });
  assert.equal(randomReset.status, 200);
  assert.ok(randomReset.json.tempPassword && randomReset.json.tempPassword.length >= 10);
  assert.ok(!randomReset.json.tempPassword.toLowerCase().includes('alagiri'));

  const resetLogin = await call('/auth/login', {
    method: 'POST',
    body: { username: 'ramesh_renamed', password: randomReset.json.tempPassword }
  });
  assert.equal(resetLogin.status, 200);
  assert.equal(resetLogin.json.user.mustChangePassword, true);
  assert.ok(secondUser);
});
