// Fills the DEMO company (for Apple's / Google's app reviewers and for store
// screenshots) with made-up sample data: departments, suppliers, a second Main
// Admin and orders at every stage. Nothing real, and nothing is sent: the
// DEMO company's plan has WhatsApp switched off.
//
// Run from the project folder (Node 22+):
//   node scripts/seed-demo-company.mjs
// It asks for the DEMO Main Admin's password. Optional settings:
//   MM_API      default https://api.alagiriduplex.com/api
//   MM_COMPANY  default DEMO
//   MM_USER     default appreview
//   MM_PASSWORD (else it asks)
// It refuses to run on a company that already has orders, unless --force.
import readline from 'node:readline/promises';
import crypto from 'node:crypto';

const API = (process.env.MM_API || 'https://api.alagiriduplex.com/api').replace(/\/$/, '');
const COMPANY = (process.env.MM_COMPANY || 'DEMO').toUpperCase();
const USER = process.env.MM_USER || 'appreview';
const FORCE = process.argv.includes('--force');

if (COMPANY === 'ALAGIRI' || COMPANY === '') {
  console.error('Refusing to add sample data to the ALAGIRI company.');
  process.exit(1);
}

let password = process.env.MM_PASSWORD;
if (!password) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  password = (await rl.question(`Password for ${USER} in company ${COMPANY}: `)).trim();
  rl.close();
}

let token = '';
const call = async (path, { method = 'GET', body } = {}) => {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
};
// Stops the run without process.exit(), which can hang Node on Windows while a
// network request is still closing.
class Stop extends Error {}
const fail = (msg) => { throw new Stop(msg); };

try {

// ---- Sign in ----
const login = await call('/auth/login', { method: 'POST', body: { companyCode: COMPANY, username: USER, password } });
if (login.status !== 200) fail(`Sign-in failed (${login.status}): ${login.json?.error || 'unknown error'}`);
token = login.json.token;
if (login.json.company?.code !== COMPANY) fail(`Signed in to ${login.json.company?.code}, not ${COMPANY}.`);
if (login.json.user?.mustChangePassword) fail(`Log in to the app once as ${USER} (company code ${COMPANY}) and set a new password first, then run this again with that password.`);
if (login.json.user?.role !== 'Main Admin') fail(`${USER} must be a Main Admin.`);
console.log(`Signed in to ${COMPANY} as ${USER}.`);

const tenant = await call('/tenant');
if (tenant.json?.features?.whatsapp !== false) {
  console.log('WARNING: this company\'s plan does not show WhatsApp switched off. Use the "App Review Demo" plan (WhatsApp, daily summary and reminders unticked) so reviewers cannot message real numbers.');
}
const existing = await call('/requests');
if (Array.isArray(existing.json) && existing.json.length && !FORCE) fail(`${COMPANY} already has ${existing.json.length} orders. Run with --force to add more.`);

// ---- Departments ----
const departments = ['Production', 'Maintenance', 'Stores', 'Electrical', 'Boiler House'];
for (const name of departments) {
  const r = await call('/departments', { method: 'POST', body: { name } });
  if (r.status !== 201 && r.status !== 409) fail(`Department ${name}: ${r.json?.error || r.status}`);
}
console.log(`Departments: ${departments.join(', ')}`);

// ---- Suppliers (made-up names and numbers) ----
const supplierDefs = [
  { companyName: 'Sri Venkatesa Bearings', contactPerson: 'R. Kumar', whatsappNumber: '9876500101', phoneNumber: '9876500101', email: 'sales@example.com', address: 'Industrial Estate, Madurai', products: 'Bearings, oil seals, couplings', rating: 5 },
  { companyName: 'Annai Electricals', contactPerson: 'S. Devi', whatsappNumber: '9876500102', phoneNumber: '9876500102', email: 'orders@example.com', address: 'Main Road, Sivakasi', products: 'Motors, cables, switchgear, contactors', rating: 4 },
  { companyName: 'Kaveri Chemicals', contactPerson: 'M. Arun', whatsappNumber: '9876500103', phoneNumber: '9876500103', email: 'info@example.com', address: 'SIPCOT, Tuticorin', products: 'Sizing chemicals, starch, alum, dyes', rating: 4 },
  { companyName: 'Sakthi Packaging Works', contactPerson: 'P. Ramesh', whatsappNumber: '9876500104', phoneNumber: '9876500104', email: 'sakthi@example.com', address: 'Kovilpatti', products: 'Cores, wrapping paper, strapping', rating: 3 },
  { companyName: 'Murugan Hardware Stores', contactPerson: 'K. Selvam', whatsappNumber: '9876500105', phoneNumber: '9876500105', email: 'murugan@example.com', address: 'Bazaar Street, Virudhunagar', products: 'Bolts, nuts, grease, tools, belts', rating: 5 }
];
const suppliers = {};
const have = await call('/suppliers');
for (const s of supplierDefs) {
  const found = (Array.isArray(have.json) ? have.json : []).find(x => x.companyName === s.companyName);
  if (found) { suppliers[s.companyName] = found; continue; }
  const r = await call('/suppliers', { method: 'POST', body: { id: `sup-demo-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, ...s, remarks: 'Sample supplier' } });
  if (r.status !== 201 && r.status !== 200) fail(`Supplier ${s.companyName}: ${r.json?.error || r.status}`);
  suppliers[s.companyName] = r.json;
}
console.log(`Suppliers: ${Object.keys(suppliers).length}`);

// ---- Second Main Admin (so a reviewer deleting their own account never leaves DEMO without one) ----
const ownerPassword = 'Demo#' + crypto.randomBytes(5).toString('hex');
const owner = await call('/users', {
  method: 'POST',
  body: { username: 'demoowner', name: 'Demo Owner', email: `demoowner.${COMPANY.toLowerCase()}@example.com`, phone: '9876500199', role: 'Main Admin', department: 'Production', password: ownerPassword }
});
if (owner.status === 201) console.log(`Second Main Admin: demoowner / ${ownerPassword}  (keep this in MillMate_secrets)`);
else if (owner.status === 409) console.log('Second Main Admin demoowner already exists.');
else console.log(`Could not add demoowner (${owner.json?.error || owner.status}) - add a second Main Admin by hand.`);

// ---- Orders at every stage ----
const addresses = tenant.json?.profile?.addresses || [];
const billTo = addresses[0]?.name || '';
const day = 86400000;
const iso = (offsetDays) => new Date(Date.now() + offsetDays * day).toISOString();
const ymd = (offsetDays) => iso(offsetDays).slice(0, 10);
let seq = 0;
const poNo = () => `PO-DEMO-${String(1001 + seq).padStart(4, '0')}`;
const SUP = (n) => suppliers[n]?.id;
const STAGES = ['Pending', 'No Response', 'Acknowledged', 'Booked', 'Received'];

const order = ({ product, qty, units, dept, who, status, supplier, ageDays, dispatchIn, deliveredAgo, priority = 'Normal', description = '' }) => {
  seq += 1;
  const created = iso(-ageDays);
  const withPo = status !== 'Pending';
  const path = status === 'Delayed' ? ['Pending', 'No Response', 'Acknowledged', 'Delayed'] : STAGES.slice(0, STAGES.indexOf(status) + 1);
  const history = path.map((s, i) => ({
    status: s,
    updatedBy: i === 0 ? who : 'Demo Admin',
    role: i === 0 ? 'Employee' : 'Main Admin',
    timestamp: iso(-ageDays + i * 0.6),
    remarks: i === 0 ? 'Request created' : s === 'No Response' ? 'PO generated and sent to supplier' : s === 'Delayed' ? 'Supplier asked for more time' : `Marked ${s}`
  }));
  return {
    id: `REQ-DEMO-${Date.now()}-${seq}`,
    employeeName: who, department: dept,
    date: created, createdDate: created.slice(0, 10), createdTime: created.slice(11, 16),
    productName: product, qty, units, description,
    billTo, shipTo: billTo,
    status, priority, dueDate: ymd(-ageDays + 10),
    supplierId: withPo ? SUP(supplier) : '',
    suggestedSupplier: withPo ? '' : supplier,
    ...(withPo ? { poNumber: poNo(), poDate: iso(-ageDays + 0.5) } : {}),
    ...(dispatchIn !== undefined ? { expectedDispatchDate: ymd(dispatchIn) } : {}),
    ...(deliveredAgo !== undefined ? { actualDeliveryDate: iso(-deliveredAgo) } : {}),
    history
  };
};

const orders = [
  order({ product: '6205 ZZ ball bearing', qty: 20, units: 'Nos', dept: 'Maintenance', who: 'Ravi (Maintenance)', status: 'Pending', supplier: 'Sri Venkatesa Bearings', ageDays: 0.2, priority: 'Urgent', description: 'For the pulper drive. Stock is nil.' }),
  order({ product: 'Starch powder', qty: 500, units: 'Kg', dept: 'Production', who: 'Meena (Production)', status: 'Pending', supplier: 'Kaveri Chemicals', ageDays: 0.6, description: 'Monthly requirement for sizing.' }),
  order({ product: '15 HP induction motor', qty: 1, units: 'Nos', dept: 'Electrical', who: 'Suresh (Electrical)', status: 'No Response', supplier: 'Annai Electricals', ageDays: 1, priority: 'Urgent' }),
  order({ product: 'Paper cores 3 inch', qty: 400, units: 'Nos', dept: 'Stores', who: 'Lakshmi (Stores)', status: 'No Response', supplier: 'Sakthi Packaging Works', ageDays: 2 }),
  order({ product: 'Alum (aluminium sulphate)', qty: 1000, units: 'Kg', dept: 'Production', who: 'Meena (Production)', status: 'Acknowledged', supplier: 'Kaveri Chemicals', ageDays: 3, dispatchIn: 3 }),
  order({ product: 'V-belt B-68', qty: 12, units: 'Nos', dept: 'Maintenance', who: 'Ravi (Maintenance)', status: 'Acknowledged', supplier: 'Murugan Hardware Stores', ageDays: 4, dispatchIn: 2 }),
  order({ product: 'Armoured cable 4 core 16 sq mm', qty: 150, units: 'Meter', dept: 'Electrical', who: 'Suresh (Electrical)', status: 'Booked', supplier: 'Annai Electricals', ageDays: 6, dispatchIn: -1 }),
  order({ product: 'Lithium grease', qty: 25, units: 'Kg', dept: 'Maintenance', who: 'Ravi (Maintenance)', status: 'Received', supplier: 'Murugan Hardware Stores', ageDays: 9, dispatchIn: -5, deliveredAgo: 3 }),
  order({ product: 'Wrapping paper rolls', qty: 30, units: 'Nos', dept: 'Stores', who: 'Lakshmi (Stores)', status: 'Received', supplier: 'Sakthi Packaging Works', ageDays: 12, dispatchIn: -8, deliveredAgo: 6 }),
  order({ product: 'Boiler feed pump seal kit', qty: 2, units: 'Box', dept: 'Boiler House', who: 'Ganesh (Boiler)', status: 'Delayed', supplier: 'Sri Venkatesa Bearings', ageDays: 10, dispatchIn: -2 })
];
let made = 0;
for (const o of orders) {
  const r = await call('/requests', { method: 'POST', body: o });
  if (r.status !== 201) fail(`Order "${o.productName}": ${r.json?.error || r.status}`);
  made += 1;
}
console.log(`Orders: ${made} (2 Requested, 2 No Response, 2 Acknowledged, 1 Booked, 2 Received, 1 Delayed)`);
console.log(`\nDone. Log in with company code ${COMPANY}, username ${USER} to see it.`);
} catch (err) {
  if (!(err instanceof Stop)) throw err;
  console.error(`\nSTOPPED: ${err.message}`);
  process.exitCode = 1;
}
