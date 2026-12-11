import { Router } from 'express';
import { db } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { isDoneStatus } from '../jobs/morning.js';
import { serializeRequest } from '../serializers.js';
import { tenantLimits } from '../platform.js';
import { extractBookedAt } from '../../shared/bookedDuration.js';

const router = Router();
router.use(requireAuth);

router.get('/', (req, res) => {
  const rows = db.prepare('SELECT * FROM requests ORDER BY created_at ASC').all();
  res.json(rows.map(serializeRequest));
});

router.post('/', (req, res) => {
  const requestData = req.body;
  if (!requestData || !requestData.id) {
    return res.status(400).json({ error: 'Request payload must include an id.' });
  }
  const existing = db.prepare('SELECT id FROM requests WHERE id = ?').get(requestData.id);
  if (existing) {
    return res.status(409).json({ error: `Request ${requestData.id} already exists.` });
  }
  const { limits } = tenantLimits();
  if (limits.maxOrdersPerMonth) {
    const thisMonth = db.prepare("SELECT COUNT(*) AS n FROM requests WHERE created_at >= datetime('now', 'start of month')").get().n;
    if (thisMonth >= limits.maxOrdersPerMonth) {
      return res.status(403).json({ error: `Your Mill Mate plan allows ${limits.maxOrdersPerMonth} new requests a month. Contact Mill Mate to upgrade.`, code: 'PLAN_LIMIT' });
    }
  }
  const isBookedCreate = String(requestData.status || '').trim().toLowerCase() === 'booked' ||
    String(requestData.booking_status || '').trim().toLowerCase() === 'booked';
  const bookedAt = isBookedCreate ? (extractBookedAt(requestData) || new Date().toISOString()) : null;
  if (bookedAt) {
    requestData.booked_at = bookedAt;
    requestData.bookedAt = bookedAt;
  }
  db.prepare('INSERT INTO requests (id, status, data, booked_at) VALUES (?, ?, ?, ?)')
    .run(requestData.id, requestData.status || null, JSON.stringify(requestData), bookedAt);

  // Notify all team members when a new order request arrives
  try {
    const notifId = `notif-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const itemDesc = requestData.productName || (Array.isArray(requestData.items) && requestData.items[0]?.productName) || 'items';
    db.prepare('INSERT INTO notifications (id, role, read, data) VALUES (?, ?, 0, ?)')
      .run(notifId, 'Both', JSON.stringify({
        id: notifId,
        role: 'Both',
        title: 'New Order Request',
        body: `New order request ${requestData.id} (${itemDesc}) submitted.`,
        requestId: requestData.id,
        timestamp: new Date().toISOString(),
        read: false
      }));
  } catch (err) {
    console.error('[requests] Failed to notify members for new order request:', err?.message || err);
  }

  res.status(201).json(requestData);
});

router.put('/:id', (req, res) => {
  const existing = db.prepare('SELECT status, dispatch_date, data, needs_call, booked_at, lr_received_at FROM requests WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Request not found' });
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ error: 'Request body must be an object.' });
  }

  // Merge onto the stored record: a save that only sends some fields (e.g.
  // {status:"Rejected"}) used to wipe everything else on the order.
  let stored = {};
  try { stored = JSON.parse(existing.data) || {}; } catch (e) { stored = {}; }
  const requestData = { ...stored, ...req.body, id: req.params.id };

  const isDone = isDoneStatus(requestData.status) || isDoneStatus(requestData.booking_status);
  if (isDone) {
    requestData.needs_call = 0;
    requestData.needsCall = 0;
  }
  const needsCall = isDone ? 0 : (requestData.needs_call ?? existing.needs_call ?? 0);

  const hasDispatchCol = Object.prototype.hasOwnProperty.call(req.body, 'dispatch_date');
  const hasExpectedCol = Object.prototype.hasOwnProperty.call(req.body, 'expectedDispatchDate');
  const hasDispatchUpdate = hasDispatchCol || hasExpectedCol;
  let dispatchDate = existing.dispatch_date || requestData.dispatch_date || requestData.expectedDispatchDate || null;
  if (hasDispatchUpdate) {
    // The app edits expectedDispatchDate; dispatch_date in a saved order is only
    // an echo of what it last loaded. Preferring the echo used to put an edited
    // date back to the old one on the next save (e.g. a status change).
    dispatchDate = (hasExpectedCol ? req.body.expectedDispatchDate : req.body.dispatch_date) || null;
    requestData.dispatch_date = dispatchDate;
    requestData.expectedDispatchDate = dispatchDate;
  }

  const existingBookedAt = extractBookedAt({
    ...stored,
    booked_at: existing.booked_at,
    lr_received_at: existing.lr_received_at
  });
  const isNowBooked = String(requestData.status || '').trim().toLowerCase() === 'booked' ||
    String(requestData.booking_status || '').trim().toLowerCase() === 'booked';
  // Never reset the original booking date when unrelated details are edited
  const bookedAt = existingBookedAt || (isNowBooked ? (extractBookedAt(requestData) || new Date().toISOString()) : null);
  if (bookedAt) {
    requestData.booked_at = bookedAt;
    requestData.bookedAt = bookedAt;
  }

  db.prepare("UPDATE requests SET status = ?, dispatch_date = ?, data = ?, needs_call = ?, booked_at = COALESCE(booked_at, ?), updated_at = datetime('now') WHERE id = ?")
    .run(requestData.status || null, dispatchDate, JSON.stringify(requestData), needsCall, bookedAt, req.params.id);
  const updatedRow = db.prepare('SELECT * FROM requests WHERE id = ?').get(req.params.id);
  res.json(serializeRequest(updatedRow));
});

router.delete('/:id', (req, res) => {
  const existing = db.prepare('SELECT id FROM requests WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Request not found' });
  db.prepare('DELETE FROM requests WHERE id = ?').run(req.params.id);
  res.status(204).end();
});

router.post('/bulk-delete', (req, res) => {
  const { ids } = req.body || {};
  if (!Array.isArray(ids) || ids.length === 0) {
    return res.status(400).json({ error: 'ids array is required.' });
  }
  const deleteStmt = db.prepare('DELETE FROM requests WHERE id = ?');
  db.exec('BEGIN');
  try {
    for (const id of ids) {
      deleteStmt.run(id);
    }
    db.exec('COMMIT');
    res.json({ success: true, count: ids.length });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Failed to delete requests' });
  }
});

export default router;
