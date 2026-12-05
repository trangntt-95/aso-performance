// Đường dự phòng khi KHÔNG có NET_VALUE_UPLOAD_TOKEN (vd máy mới, token Sensitive trên Vercel không đọc lại được):
// ghi thẳng vào sheet ASO bằng service account local (cần quyền Editor trên sheet), cùng layout với
// /api/net-value/upload, /api/countries/upload, /api/bidcap/upload và đọc tab như /api/sheets/raw.
// Thêm 05/12/2026 khi bù NPI đứng ở 04/11.
//
// Key: env GOOGLE_APPLICATION_CREDENTIALS hoặc ~/.secrets/aso-performance-sa-key.json. Sheet: env GOOGLE_SHEET_ID hoặc sheet ASO.
// usage:
//   node sheet-direct.mjs raw <tab> <rows> <out.json>            → {tab, rows:[[...]]} (FORMATTED_VALUE, A1:Z)
//   node sheet-direct.mjs netvalue <nv-final.json> <dd/mm/yyyy>    (như push.mjs)
//   node sheet-direct.mjs countries <countries-body.json>          (như push-countries.mjs)
//   node sheet-direct.mjs bidcap <bidcap-body.json>                (như push-bidcap.mjs)
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { google } from 'googleapis';

const SHEET = process.env.GOOGLE_SHEET_ID?.trim() || '1D1BNsWAfnrDaE_S_R7yYlox9GTx6wvR001mSvpxRWlE';
const keyFile = process.env.GOOGLE_APPLICATION_CREDENTIALS || join(homedir(), '.secrets', 'aso-performance-sa-key.json');
const key = JSON.parse(readFileSync(keyFile, 'utf8'));
const auth = new google.auth.JWT({ email: key.client_email, key: key.private_key, scopes: ['https://www.googleapis.com/auth/spreadsheets'] });
const sheets = google.sheets({ version: 'v4', auth });

const [mode, a, b, c] = process.argv.slice(2);
const r2 = (n) => Math.round(n * 100) / 100;

async function hasTab(title) {
  const meta = await sheets.spreadsheets.get({ spreadsheetId: SHEET, fields: 'sheets.properties.title' });
  return (meta.data.sheets ?? []).some((s) => s.properties?.title === title);
}
async function overwrite(tab, clearRange, values, input = 'RAW') {
  await sheets.spreadsheets.values.clear({ spreadsheetId: SHEET, range: `'${tab}'!${clearRange}` });
  await sheets.spreadsheets.values.update({ spreadsheetId: SHEET, range: `'${tab}'!A1`, valueInputOption: input, requestBody: { values } });
}

if (mode === 'raw') {
  const rows = Math.min(5000, Number(b) || 50);
  const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET, range: `'${a}'!A1:Z${rows}`, valueRenderOption: 'FORMATTED_VALUE' });
  writeFileSync(c, JSON.stringify({ tab: a, formula: false, from: 1, rows: res.data.values ?? [] }));
  console.log('raw', a, (res.data.values ?? []).length, 'rows');
} else if (mode === 'netvalue') {
  const TAB = 'Net value per install';
  const out = JSON.parse(readFileSync(a, 'utf8'));
  if (!b || out.length < 50) throw new Error('cần nv-final ≥50 dòng và nhãn ngày');
  const pending = out.reduce((s, r) => s + (r.pending ?? 0), 0);
  const scope = `Keyword x country — LTV 4 tháng (net 120 ngày đầu sau cài; shop cài từ 01/01/2026, chỉ shop đã đủ 120 ngày; data tới ${b}) · BigQuery + GA4, cập nhật hằng ngày qua Claude Code`;
  const note = `Nguồn: BigQuery trueda.trueprofit (shops.CountryName, partner_events ngày cài, partner_transactions net_amount trong 120 ngày sau cài, shop_insights 30 ngày, loại testing_shops) × GA4 shopify_app_install theo keyword. Ghi ${new Date().toISOString()} (sheet-direct). ${pending} install cài chưa đủ 120 ngày chưa tính (cohort chưa chín).`;
  const HEADER = ['Surface', 'Keyword (raw)', 'Keyword (decoded)', 'Cluster', 'Country', 'Installs', 'Paying shops', 'Net value ($)', 'Net / install ($)', 'Paid CR (%)', 'Largest shop (orders 30d)', 'Shops with 0 orders (30d)'];
  const values = [[scope], [note], [], HEADER, ...out.map((r) => [
    r.surface, r.kwRaw, r.kw ?? r.kwRaw, r.cluster ?? '', r.country, r.inst, r.pay, r2(r.net),
    r.npi == null ? '' : r2(r.npi), r.cr == null ? '' : Math.round(r.cr * 10000) / 10000, r.largest ?? '', r.zero ?? '',
  ])];
  if (!(await hasTab(TAB))) throw new Error(`không thấy tab '${TAB}'`);
  await overwrite(TAB, 'A:Z', values);
  console.log('netvalue ok', out.length, 'rows', scope.match(/data tới [^)]+/)[0]);
} else if (mode === 'countries') {
  const TAB = 'Countries_performance_auto';
  const body = JSON.parse(readFileSync(a, 'utf8'));
  if (!body.period || body.rows.length < 20) throw new Error('cần period và ≥20 nước');
  const HEADER = ['Rank', 'Country', 'Installs', 'First paid', 'First paid CR (%)', 'ARPPU ($)', 'Revenue (gross $)', 'Value / install ($)', 'Net revenue ($)', 'Net / install ($)'];
  const sorted = [...body.rows].sort((x, y) => y.gross - x.gross || y.installs - x.installs);
  const values = [[body.period], [body.note ?? `Nguồn: BigQuery trueda.trueprofit (partner_events install, partner_transactions, shops.CountryName, loại testing_shops). Ghi ${new Date().toISOString()} (sheet-direct).`], [], HEADER,
    ...sorted.map((r, i) => [i + 1, r.country, r.installs, r.firstPaid,
      r.installs > 0 ? r2((r.firstPaid / r.installs) * 100) : '', r.firstPaid > 0 ? r2(r.gross / r.firstPaid) : '', r2(r.gross),
      r.installs > 0 ? r2(r.gross / r.installs) : '', r2(r.net), r.installs > 0 ? r2(r.net / r.installs) : ''])];
  if (!(await hasTab(TAB))) await sheets.spreadsheets.batchUpdate({ spreadsheetId: SHEET, requestBody: { requests: [{ addSheet: { properties: { title: TAB } } }] } });
  await overwrite(TAB, 'A:Z', values);
  console.log('countries ok', sorted.length, body.period.slice(0, 80));
} else if (mode === 'bidcap') {
  const TAB = 'Max bid cap';
  const HEADER = ['Cat#', 'Ctry#', 'Country', 'Tier', 'Category', 'Keyword Cluster', 'Example keywords', 'NPI\n(cluster×ctry)', 'NPI\n×90%', 'Country\nNetVal×90%', 'Eff. Max CPI\n(min of both)', 'Tier Ceil', 'CR used', 'Bid Rec ⭐', '⚠️'];
  const body = JSON.parse(readFileSync(a, 'utf8'));
  if (!body.title || body.rows.length < 500 || body.rows.some((r) => r.length !== HEADER.length)) throw new Error(`cần title và ≥500 dòng đúng ${HEADER.length} cột`);
  const values = [[body.title, '', '', '', 'Bid=min(Eff. Max CPI×CR, tier_ceil)  |  NPI = net 120 ngày đầu sau cài (LTV 4 tháng) / install theo Country×Category (mỏng → category toàn cầu)  |  Country NetVal = net/install 4 tháng gần nhất  |  CR used giữ từ tab  |  ⚠️=bid>$45  |  tự động hằng ngày (Claude Code)'], HEADER, ...body.rows];
  if (!(await hasTab(TAB))) throw new Error(`không thấy tab '${TAB}'`);
  await overwrite(TAB, 'A:O', values, 'USER_ENTERED');
  console.log('bidcap ok', body.rows.length, 'rows');
} else {
  console.error('mode: raw | netvalue | countries | bidcap');
  process.exit(2);
}
