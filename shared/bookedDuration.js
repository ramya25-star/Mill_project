// Pure booking-duration helpers shared between backend and frontend.
// All calendar-day comparisons use Asia/Kolkata consistently.

export const parseTimestamp = (value) => {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) {
    return isNaN(value.getTime()) ? null : value;
  }
  if (typeof value === 'number') {
    const d = new Date(value);
    return isNaN(d.getTime()) ? null : d;
  }
  const str = String(value).trim();
  if (!str) return null;
  // SQLite datetime('now') produces 'YYYY-MM-DD HH:MM:SS' in UTC without trailing 'Z'
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(str)) {
    const d = new Date(`${str.replace(' ', 'T')}Z`);
    return isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(str);
  return isNaN(d.getTime()) ? null : d;
};

export const firstBookedHistoryTimestamp = (history) => {
  if (!Array.isArray(history)) return null;
  for (const entry of history) {
    if (!entry) continue;
    if (String(entry.status || '').trim().toLowerCase() === 'booked' && entry.timestamp) {
      const parsed = parseTimestamp(entry.timestamp);
      if (parsed) return parsed.toISOString();
    }
  }
  return null;
};

export const extractBookedAt = (order) => {
  if (!order || typeof order !== 'object') return null;
  const direct = order.booked_at || order.bookedAt;
  if (direct) {
    const parsed = parseTimestamp(direct);
    if (parsed) return parsed.toISOString();
  }
  const fromHistory = firstBookedHistoryTimestamp(order.history);
  if (fromHistory) return fromHistory;

  const fromLr = order.lr_received_at;
  if (fromLr) {
    const parsed = parseTimestamp(fromLr);
    if (parsed) return parsed.toISOString();
  }
  return null;
};

const toKolkataDayUtcMs = (date) => {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  });
  const ymd = formatter.format(date);
  const [y, m, d] = ymd.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
};

export const getBookedDaysElapsed = (order, now = new Date()) => {
  const bookedIso = extractBookedAt(order);
  if (!bookedIso) return null;
  const bookedDate = parseTimestamp(bookedIso);
  const nowDate = parseTimestamp(now) || new Date();
  if (!bookedDate || !nowDate) return null;

  const diffDays = Math.round((toKolkataDayUtcMs(nowDate) - toKolkataDayUtcMs(bookedDate)) / 86400000);
  return Math.max(0, diffDays);
};

export const formatBookedDuration = (order, now = new Date()) => {
  const days = getBookedDaysElapsed(order, now);
  if (days === null) return null;
  if (days === 0) return 'Today';
  if (days === 1) return '1 Day Ago';
  return `${days} Days Ago`;
};

export const getBookedAgeInfo = (order, now = new Date()) => {
  const days = getBookedDaysElapsed(order, now);
  if (days === null) return null;
  if (days === 0) {
    return { days: 0, numberText: 'TODAY', label: 'BOOKED', eyebrow: 'STATUS' };
  }
  return {
    days,
    numberText: String(days),
    label: days === 1 ? 'DAY AGO' : 'DAYS AGO',
    eyebrow: 'BOOKED'
  };
};

// Parses a stored dispatch date (YYYY-MM-DD / DD-MM-YYYY / ISO) into IST day UTC ms
const parseDispatchDayUtcMs = (raw) => {
  if (raw === null || raw === undefined || raw === '') return null;
  const str = String(raw).trim();
  if (!str) return null;
  const ymd = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|T|\s)/.exec(str);
  if (ymd) {
    const y = Number(ymd[1]);
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return Date.UTC(y, m - 1, d);
  }
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(str);
  if (dmy) {
    const d = Number(dmy[1]);
    const m = Number(dmy[2]);
    const y = Number(dmy[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return Date.UTC(y, m - 1, d);
  }
  const parsed = parseTimestamp(str);
  return parsed ? toKolkataDayUtcMs(parsed) : null;
};

// Acknowledged orders: remaining days between today (IST) and stored Dispatch Date.
// Never uses request creation date or booked date.
export const getDispatchCountdownInfo = (order, now = new Date()) => {
  if (!order || typeof order !== 'object') return null;
  const rawDispatch = order.dispatch_date || order.expectedDispatchDate;
  const dispatchDayMs = parseDispatchDayUtcMs(rawDispatch);
  if (dispatchDayMs === null) return null;

  const nowDate = parseTimestamp(now) || new Date();
  const diffDays = Math.round((dispatchDayMs - toKolkataDayUtcMs(nowDate)) / 86400000);

  if (diffDays === 0) {
    return { diffDays: 0, numberText: 'TODAY', label: 'DISPATCH', tone: 'today' };
  }
  if (diffDays === 1) {
    return { diffDays: 1, numberText: '1', label: 'DAY LEFT', tone: 'soon' };
  }
  if (diffDays > 1) {
    return { diffDays, numberText: String(diffDays), label: 'DAYS LEFT', tone: 'countdown' };
  }
  const overdueDays = Math.abs(diffDays);
  return {
    diffDays,
    numberText: String(overdueDays),
    label: overdueDays === 1 ? 'DAY OVERDUE' : 'DAYS OVERDUE',
    tone: 'overdue'
  };
};
