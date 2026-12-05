# ASO Performance Dashboard — ghi chú cho Claude Code

Dashboard ASO cho app **TrueProfit** (Shopify App Store) + tab Meta Ads / Google Ads của app **Proveny** (riêng, không liên quan TrueProfit).
Next.js 14 App Router, TypeScript, Tailwind, recharts. Chủ project: Trang (they/them), trả lời bằng tiếng Việt.

- Prod: https://appstore-performance.vercel.app (Vercel project `appstore-performance`, team trang-s-projects12026, Hobby plan)
- Repo: github.com/trangntt-95/aso-performance (private). Vercel KHÔNG auto-deploy từ GitHub.
- Sheet nguồn ASO: `1D1BNsWAfnrDaE_S_R7yYlox9GTx6wvR001mSvpxRWlE` (Vercel đọc bằng service account
  `app-sheets-reader@fluid-root-490509-p3.iam.gserviceaccount.com`; nếu sheet bị xoá/khôi phục phải share lại Editor cho mail này).

## Quy ước làm việc với Trang
- Sau MỖI thay đổi code: commit rồi deploy ngay bằng `npx vercel --prod --yes`, không hỏi lại, không chờ test tay.
- Commit message nhiều dòng: ghi ra file rồi `git commit -F file` (PowerShell làm hỏng here-string). Kết thúc bằng
  `Co-Authored-By: Claude Fable 5.1 <noreply@anthropic.com>`.
- Khi một tab trong sheet ASO không còn được dashboard dùng → báo Trang để xoá bớt (sheet gần trần 10M ô).
- Báo cáo dạng bảng, không viết đoạn văn dài. Không bịa số; số đo để trong bảng.
- Trong Bash, KHÔNG viết code có backtick qua `node -e`/heredoc không quote (bị shell nuốt) → ghi script ra file rồi chạy.

## Kiến trúc dữ liệu
- `app/api/sheets/route.ts` đọc toàn bộ tab sheet → payload cho mọi trang. Tab thiếu được chấp nhận (`raw[tab] ?? []`).
  Payload rỗng sau lỗi Google API → trả 503 no-store (không cache rỗng).
- Nguồn GA4 (users/install/position theo keyword × nước × ngày) là các tab `GA4_daily_auto`, `GA4_All_L*_auto`,
  `GA4_Country_L*_auto`, do **pipeline hàng ngày** ghi (xem dưới). `history`, `marketIndex`, `actionQueue` được DERIVE trong
  `lib/sheets/*FromGa4.ts` / `historyFromDaily.ts`, không còn phụ thuộc Apps Script.
- Net value per install (NPI) = net 120 ngày đầu sau cài, chỉ shop đã chín (Trang chốt 05/10/2026). SQL ở `scripts/net-value/prompt.md` bước 2.
- Shopify Ads export: đọc TAB ĐẦU TIÊN theo vị trí, cột camp là `Ad Name`; Trang export tay nên có thể cũ.
- Google Ads: `lib/market/googleAdsReport.ts` (VND, install thật ≠ conversions). Hai tài khoản chung một màn hình
  `components/google-ads/GoogleAdsView` (prop `account`, cấu hình ở `lib/market/googleAdsAccounts.ts`):
  TrueProfit (`/google-ads`, sheet `GOOGLE_SHEET_ID_GADS`, nằm trong payload /api/sheets) và Proveny (`/google-ads-proveny`,
  route riêng `/api/google-ads-proveny`, sheet `GOOGLE_SHEET_ID_GADS_PROVENY`, cache 10 phút, không so chéo ASO).
  Cả hai dùng cùng Google Ads Script export (cùng schema tab `campaign_daily`…). Proveny chưa có sheet → tab hiện hướng dẫn cấu hình.
- Meta Proveny: `lib/meta/graph.ts` gọi Graph API v21 bằng System User token (env `META_ACCESS_TOKEN`, `META_AD_ACCOUNT_ID`),
  cache 15 phút, fallback `data/meta-proveny.snapshot.json`. Events nằm ở `insights.conversions`; result event theo adset `promoted_object`.
- Email digest vị trí keyword: `lib/digest/positions.ts` + `lib/digest/email.ts`, route `/api/digest/positions`
  (`?preview=1[&threshold=0.3]` xem HTML; không có preview thì gửi tới `DIGEST_TO` qua Resend). Chỉ keyword biến động ≥1 bậc
  ở L3/7/14/30, tách Paid/Organic, theo nước, chỉ position (bảng đầy đủ kèm users ở `/positions`).
  "Keyword chính" = mọi keyword category Brand + top 30 users L30 (bỏ Noise/Test/Unknown).
  **Từ 03/12/2026 email gửi bằng Google Apps Script, KHÔNG qua Resend/Vercel Cron:** project "ASO digest email (Khánh)"
  trong Google trangnt@firegroup.io (script id 17FqRTv2_rwyg_t59LQYrlGf5k5vCwmGmH9qLCLpvyDZiHauGETw-8JWf), hàm
  `sendAsoDigest` lấy `?preview=1` (subject = thẻ `<title>`) → GmailApp gửi khanhvv@firegroup.io, cc trangnt@; trigger
  hằng ngày 9–10h VN (`installTrigger`). Đổi người nhận = sửa hằng TO/CC trong script.
  Lý do: Resend chưa verify domain (from onboarding@resend.dev chỉ gửi được tới trangnt@, người khác 403); verify cần IT
  thêm DNS Cloudflare firegroup.io. Route gửi Resend vẫn còn (gọi tay, `DIGEST_TO` + `DIGEST_EXTRA_TO`) nhưng đã bỏ cron.

## Cron trên Vercel (`vercel.json`, UTC)
- `0 1 * * *` → `/api/net-value?refresh=1`
- (bỏ 03/12/2026) `/api/digest/positions` — email nay do Apps Script gửi, xem trên

## Pipeline hàng ngày (GA4 → BigQuery → sheet)
**Nguyên tắc (Trang 30/10/2026): GitHub là gốc, Claude không được là mắt xích bắt buộc.** Dữ liệu chia 2 phần:
- **GA4 (users/install/vị trí theo keyword × nước × ngày → 14 tab GA4_*_auto): KHÔNG cần Claude/MCP.**
  `scripts/net-value/fetch-ga4.mjs` gọi GA4 Data API bằng service account (cùng định dạng JSON với SQL bước 14 cũ) →
  `scripts/net-value/ga4-daily.sh` (fetch → build-ga4-daily → push → build-ga4-windows → push → xác nhận, in `GA4_PIPELINE_OK`).
  **Đường chính: Vercel Cron `20 1 * * *` → `/api/ga4-daily/run`** (route kéo GA4 bằng `lib/ga4/fetchDaily.ts` với
  GOOGLE_SERVICE_ACCOUNT_EMAIL/KEY của Vercel, rồi chạy script build/push bằng node con; `?dry=1&days=7` để thử,
  auth = header `x-upload-token` hoặc CRON_SECRET; SA của Vercel app-sheets-reader@fluid-root-490509-p3 đã có Viewer GA4 từ 31/10/2026;
  lần chạy thật đầu tiên trên Vercel 31/10/2026: 50 giây, 14 tab, GA4_daily_auto 5705 dòng).
  **Lỗi 05/11–12/2026:** route chờ header `x-vercel-cron` mà Vercel không gửi → cron 401 mỗi ngày, GA4 (organic + paid)
  đứng ở 04/11. Commit cf99313 nhận `user-agent: vercel-cron/1.0` / `x-vercel-cron-schedule` khi chưa có CRON_SECRET.
  Deploy + chạy bù 03/12/2026 (gọi giả UA vercel-cron, 48 giây): GA4 organic + paid có số tới 02/12.
  Hobby chỉ giữ runtime log 1 giờ → muốn kiểm tra cron thì gọi tay hoặc xem trang Cron Jobs.
- Máy Mac mới (02/12/2026): OpenVPN Connect bật thì `api.vercel.com` timeout → tắt VPN khi `vercel deploy`/`env pull`.
  Local dùng SA `sheets-api-service@formal-ember-490509-d8` (key ở `~/.secrets/aso-performance-sa-key.json`), đọc được sheet ASO.
- Sau mỗi thay đổi: commit + push GitHub (Trang 02/12/2026), máy khác `git pull` trước khi làm.
  Đường dự phòng: GitHub Actions `.github/workflows/ga4-daily.yml` (08:20 + 12:20 VN; secrets GOOGLE_SERVICE_ACCOUNT_KEY,
  NET_VALUE_UPLOAD_TOKEN). SA = vercel-sheet-reader@green-alchemy-501610-i0 (Viewer trên GA4 348654457; key JSON ID 369c993a
  nằm trong Downloads của Trang và bản copy gitignored trong repo). Kiểm chứng 30/10/2026: số khớp bản BigQuery, ~90 token quota/ngày.
  Chạy tay: `GOOGLE_APPLICATION_CREDENTIALS=<key.json> bash scripts/net-value/ga4-daily.sh`.
- **NPI / doanh thu theo nước / Max bid cap: cần BigQuery `trueda.trueprofit` (partner_transactions), chỉ có qua MCP TrueProfit DA**
  → vẫn chạy bằng Claude (cloud routine dưới đây, hoặc Task Scheduler local). Đổi chậm nên hỏng vài ngày không sao.
**Từ 30/10/2026 chạy bằng cloud routine** claude.ai/code/routines "ASO pipeline daily (GA4 → sheet) 08:05 VN"
(trig_01Cw7mQnbC9EGAKUxZPVC69t, cron 5 1 * * * UTC, model opus-5-5, connector TrueProfit_GA_MCP + TrueProfit_DA, env Default
với biến NET_VALUE_UPLOAD_TOKEN và network cho appstore-performance.vercel.app). Routine KHÔNG clone repo: bước -2 curl
script từ https://appstore-performance.vercel.app/pipeline/*.mjs (prebuild chép scripts/net-value → public/pipeline).
Sửa script → deploy Vercel là routine dùng bản mới. Debug: RemoteTrigger list_runs / get_run_log.
**Routine ngừng sau 05/11/2026** (lần ghi NPI cuối 05/11 09:28 VN; Max bid cap "cập nhật 05/11"). 05/12/2026 không tìm thấy
trang Routines trên claude.ai org TrueProfit (Ego Lite) nên chưa rõ nguyên nhân. Chạy bù tay 05/12 từ Claude Code Mac (connector
TrueProfit GA + DA có sẵn trong session): bước 1–2 (NPI, 1243 dòng, 1567 install chín) + 7 (114 nước, kỳ 08–11/2026) + 10 (bidcap 1433 dòng).
Token upload (Sensitive) không đọc lại được và Mac mới không có `.token` → ghi thẳng sheet bằng
`scripts/net-value/sheet-direct.mjs` (SA local sheets-api-service@formal-ember có Editor trên sheet ASO; cùng layout 3 route upload,
có mode `raw` thay /api/sheets/raw). Lệnh: `node scripts/net-value/sheet-direct.mjs netvalue|countries|bidcap <file> [dd/mm/yyyy]`.
**Từ 06/12/2026 chạy hằng ngày trên Mac:** scheduled task Claude desktop `aso-npi-daily` (08:40 VN, lệch vài phút; Auto mode;
chỉ chạy khi app Claude mở — tắt thì chạy lúc mở lại) theo `scripts/net-value/mac-daily-prompt.md` (bước GA4→BQ, NPI, nước,
bidcap; ghi bằng sheet-direct). Dòng cuối NPI_OK / NPI_SKIP / NPI_FAIL. Phần GA4 vẫn do Vercel Cron.

Prompt 18 bước: `scripts/net-value/prompt.md` (bản chạy local) và `scripts/net-value/routine-prompt.cloud.md` (bản cloud
routine đang dùng, token từ env `NET_VALUE_UPLOAD_TOKEN`; đổi prompt thì cập nhật routine qua RemoteTrigger update). Cần 2 connector claude.ai: **TrueProfit-GA-MCP** (`ga_report_to_bq`) và
**TrueProfit-DA** (`run_query`). Scripts build/push trong `scripts/net-value/*.mjs`; push lên sheet qua
`/api/ga4-daily`, `/api/ga4-windows`, `/api/net-value`, `/api/countries`, `/api/bidcap` với header `x-upload-token`.
- Chạy local: Task Scheduler "ASO net value daily" 08:05/12:05/16:05 → `scripts/net-value/daily.ps1` → `claude -p`,
  log `logs/net-value-YYYYMMDD.log`, thành công = dòng `PIPELINE_OK`/`exit=0`. Token local ở `scripts/net-value/.token` (gitignore).
- Connector claude.ai nạp KHÔNG đồng bộ trong headless → bước 0 phải ToolSearch + đợi/retry; đừng kết luận thiếu tool ở lần đầu.
- Thiếu ngày nào thì chạy lại toàn bộ pipeline (mỗi lần ghi đè 370 ngày GA4 nên tự backfill).
- Dashboard "đứng ở ngày X" → xem log pipeline trước, không phải lỗi /api/sheets.

## Env (Vercel Production)
GOOGLE_SERVICE_ACCOUNT_EMAIL, GOOGLE_SERVICE_ACCOUNT_KEY, GOOGLE_SHEET_ID, GOOGLE_GENERATIVE_AI_API_KEY (chat widget),
META_ACCESS_TOKEN, META_AD_ACCOUNT_ID, RESEND_API_KEY, DIGEST_TO, NET_VALUE_UPLOAD_TOKEN, tuỳ chọn CRON_SECRET, DIGEST_FROM,
DIGEST_DASHBOARD_URL. Giá trị Sensitive không đọc lại được từ Vercel; file `.env.local` không commit.

## Máy mới làm việc tiếp
1. `git clone` repo, `npm install`, `npx vercel link` vào project appstore-performance, `npx vercel env pull .env.local`.
2. Nếu vẫn chạy pipeline local: tạo `scripts/net-value/.token`, đăng ký Task Scheduler gọi `daily.ps1`, cài Claude Code cùng
   tài khoản claude.ai (để có 2 connector TrueProfit). Ưu tiên dùng cloud routine thay vì máy cá nhân.
