# NPI / Countries / Max bid cap hằng ngày — chạy trên Mac của Trang (scheduled task `aso-npi-daily`)

Thay cloud routine "ASO pipeline daily" (ngừng sau 05/11/2026). Chỉ làm phần cần BigQuery qua connector TrueProfit
(NPI, doanh thu theo nước, Max bid cap). Phần GA4 do Vercel Cron `/api/ga4-daily/run` tự chạy, KHÔNG làm ở đây.
Ghi sheet bằng `scripts/net-value/sheet-direct.mjs` (service account local `~/.secrets/aso-performance-sa-key.json`),
không cần upload token. Không sửa code, không commit. Không hỏi lại; lỗi thì dừng và in `NPI_FAIL: <bước> - <lý do>`.

Quy ước: thư mục repo `/Users/trang/projects/aso-performance`; mọi lệnh Bash bắt đầu bằng
`cd /Users/trang/projects/aso-performance && export PATH=/opt/homebrew/bin:$PATH && R=.net-value-run && mkdir -p $R`.
"Hôm qua" = ngày hiện tại (giờ VN) trừ 1, dạng YYYY-MM-DD và dd/mm/yyyy.

## Bước 0 — Chuẩn bị và kiểm tra đã chạy chưa
1. `git pull --ff-only -q` (lỗi pull thì vẫn chạy tiếp bằng bản đang có).
2. `curl -s -m 120 https://appstore-performance.vercel.app/api/sheets | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const q=JSON.parse(s);const p=q.data??q;console.log(p.netValueScope)})"`
   Nếu dòng in ra đã chứa `data tới <hôm qua dd/mm/yyyy>` thì in `NPI_SKIP: đã cập nhật` và kết thúc.
3. Nạp tool: ToolSearch từ khoá `ga_report_to_bq` và `run_query`. Dùng `ga_report_to_bq` (GA4 → BigQuery) và `run_query`
   có mô tả "TrueProfit dataset". Chưa thấy thì đợi 60 giây (`sleep 60`) rồi ToolSearch lại, tối đa 5 lần.

## Bước 1 — GA4 install theo keyword vào BigQuery
Gọi `ga_report_to_bq`: property_id 348654457; dimensions ["customEvent:shop_id","landingPagePlusQueryString","firstUserSourceMedium","yearMonth"];
metrics ["eventCount"]; dimension_filter {"filter":{"field_name":"eventName","string_filter":{"match_type":"EXACT","value":"shopify_app_install"}}};
date_ranges [{"start_date":"2026-09-01","end_date":"<hôm qua YYYY-MM-DD>"}]; dest_table "trueprofit.ga_surface_attr_current"; write_mode "overwrite".
Kỳ vọng rows_written > 0.

## Bước 2 — NPI trong BigQuery
Lấy SQL nguyên văn: Bash `awk '/^WITH src AS/{f=1} f{print} /^ORDER BY net_value DESC/{exit}' scripts/net-value/routine-prompt.cloud.md`
(câu đầu tiên bắt đầu `WITH src AS`, kết thúc `ORDER BY net_value DESC`). Gọi `run_query` với SQL đó, max_rows 5000.
Kết quả lớn sẽ được lưu ra file .txt (tool báo đường dẫn) — KHÔNG đọc vào chat, `cp "<đường dẫn>" $R/nv-bq.json`.
Nếu kết quả trả thẳng trong chat thì dùng tool Write ghi nguyên JSON {rows:[...]} vào `.net-value-run/nv-bq.json`.

## Bước 3 — Dựng và ghi tab Net value per install
`curl -s -m 120 -o $R/payload.json https://appstore-performance.vercel.app/api/sheets && node scripts/net-value/build.mjs $R/nv-bq.json $R/nv-final.json $R/payload.json`
Kỳ vọng rows>=900 và installs>=1000; nhỏ hơn thì dừng (NPI_FAIL). Rồi
`node scripts/net-value/sheet-direct.mjs netvalue $R/nv-final.json <hôm qua dd/mm/yyyy>` → kỳ vọng `netvalue ok`.

## Bước 4 — Doanh thu theo nước
Lấy SQL thứ hai: Bash `awk '/^WITH w AS/{f=1} f{print} /^GROUP BY 3 ORDER BY gross DESC/{exit}' scripts/net-value/routine-prompt.cloud.md`.
Gọi `run_query` với SQL đó, max_rows 500. Kết quả (~115 dòng) thường trả thẳng: dùng tool Write ghi NGUYÊN JSON {rows:[...]}
(giữ đủ cột win_from, win_to, country, installs, first_paid, gross, net) vào `.net-value-run/countries.json`; nếu tool lưu ra file thì `cp` file đó.
`node scripts/net-value/build-countries.mjs $R/countries.json $R/countries-body.json` — kỳ vọng countries>=60 và installs>=2000; rồi
`node scripts/net-value/sheet-direct.mjs countries $R/countries-body.json` → `countries ok`.

## Bước 5 — Max bid cap
`node scripts/net-value/sheet-direct.mjs raw "Max bid cap" 2000 $R/bidcap-raw.json && node scripts/net-value/build-npi.mjs $R/bidcap-raw.json $R/nv-final.json $R/countries-body.json $R/payload.json $R/bidcap-body.json`
Kỳ vọng rows>=1300 và active>=400; rồi `node scripts/net-value/sheet-direct.mjs bidcap $R/bidcap-body.json` → `bidcap ok`.

## Bước 6 — Xác nhận
`curl -s -m 120 https://appstore-performance.vercel.app/api/sheets | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const q=JSON.parse(s);const p=q.data??q;const b=p.bidCap;console.log(p.netValueScope.match(/data tới [^)]+/)?.[0],'| NPI',p.netValuePerInstall.length,'| nước',p.perGeoRevenue.length,'| bidCap',b.length,'có NPI',b.filter(r=>r.netValue>0).length)})"`
Phải chứa `data tới <hôm qua dd/mm/yyyy>`.

Kết thúc bằng MỘT dòng: `NPI_OK <hôm qua> | NPI <dòng>/<install chín> | nước <n> | bidCap <dòng>/<active>` hoặc `NPI_FAIL: <bước> - <lý do>`.
