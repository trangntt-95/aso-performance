import { NextResponse } from 'next/server';
import { buildPositionDigest } from '@/lib/digest/positions';
import { renderPositionDigestHtml, sendViaResend } from '@/lib/digest/email';
import type { SheetPayload } from '@/lib/sheets/types';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

// Email báo cáo vị trí keyword chính (L3/L7/L14). Vercel Cron gọi 02:00 UTC
// (09:00 VN) mỗi ngày, xem vercel.json.
//
//   GET /api/digest/positions?preview=1   → trả HTML để xem, không gửi
//   GET /api/digest/positions             → gửi tới DIGEST_TO
//
// Nếu env CRON_SECRET có, lệnh gửi phải kèm `Authorization: Bearer <secret>`
// (Vercel Cron tự gắn) hoặc `?key=<secret>`. Không có CRON_SECRET thì ai gọi
// cũng gửi được; tệ nhất là Trang nhận thêm một bản, nên chấp nhận.
export async function GET(req: Request) {
  const url = new URL(req.url);
  const preview = url.searchParams.get('preview') === '1';
  const secret = process.env.CRON_SECRET;
  if (!preview && secret) {
    const auth = req.headers.get('authorization') ?? '';
    if (auth !== `Bearer ${secret}` && url.searchParams.get('key') !== secret) {
      return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    }
  }

  const origin = process.env.DIGEST_DASHBOARD_URL ?? url.origin;
  const res = await fetch(`${origin}/api/sheets`, { cache: 'no-store' });
  if (!res.ok) {
    return NextResponse.json({ error: `sheets ${res.status}` }, { status: 502 });
  }
  const data = (await res.json()) as SheetPayload;
  // ?threshold=0.3 (chỉ preview) để xem format khi có biến động dù hôm nay yên.
  const thrParam = Number(url.searchParams.get('threshold'));
  const digest = buildPositionDigest(data, preview && thrParam > 0 ? { threshold: thrParam } : {});
  if (!digest) return NextResponse.json({ error: 'Không có GA4 daily để tính' }, { status: 503 });

  const publicUrl = process.env.DIGEST_DASHBOARD_URL ?? 'https://appstore-performance.vercel.app';
  const { subject, html } = renderPositionDigestHtml(digest, publicUrl);

  if (preview) {
    return new NextResponse(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  }

  // DIGEST_TO = người nhận chính (Sensitive trên Vercel); DIGEST_EXTRA_TO = người nhận thêm
  // (vd khanhvv@firegroup.io từ 03/12/2026). Gửi riêng từng người: một địa chỉ lỗi không chặn người khác.
  const parse = (v?: string) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const to = [...parse(process.env.DIGEST_TO), ...parse(process.env.DIGEST_EXTRA_TO)].filter(
    (addr, i, all) => all.findIndex((a) => a.toLowerCase() === addr.toLowerCase()) === i,
  );
  if (to.length === 0) return NextResponse.json({ error: 'DIGEST_TO chưa set' }, { status: 500 });

  const results = await Promise.all(
    to.map(async (addr) => {
      try {
        const sent = await sendViaResend({ to: [addr], subject, html });
        return { to: addr, ok: true, id: sent.id };
      } catch (err) {
        console.error('[digest/positions] send failed', addr, err);
        return { to: addr, ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }),
  );
  const okAll = results.every((r) => r.ok);
  return NextResponse.json(
    { ok: okAll, results, subject, keywords: digest.groups.length, countryRows: digest.summary.countryRows, dataDate: digest.dataDate },
    { status: results.some((r) => r.ok) ? 200 : 502 },
  );
}
