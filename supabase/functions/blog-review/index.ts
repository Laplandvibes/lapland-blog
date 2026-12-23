/**
 * blog-review: uuden kirjoittajan ensimmäinen juttu luetaan ennen julkaisua (lapland.blog, 23.12.2026).
 *
 * Tarvitsee migraation 20261223_blog_first_post_review.sql. Ilman sitä jokainen kutsu vastaa virheellä eikä muuta mitään.
 *
 * Kolme tilaa, POST-pyyntö JSON-rungolla:
 *
 *  { mode: "notify" }           pg_cron (blog-review-notify, 5 minuutin välein, vain kun on kerrottavaa). Varaa
 *                               odottavat jutut ja lähettää YHDEN viestin. Lähetysvirheessä varaus vapautetaan.
 *  { mode: "peek", id, t }      lapland.blogin sivu /api/post-action (GET) näyttää jutun. Ei muuta mitään.
 *  { mode: "act", id, a, t }    sama sivu (POST): approved = julkaise, rejected = piilota.
 *
 * 🔴 verify_jwt = false on tarkoituksellinen, sama perustelu kuin app-events-funktiossa:
 *  - notify lähettää vain varaamattomista riveistä (atominen UPDATE … RETURNING) aina samaan osoitteeseen, joten
 *    kutsuja voi korkeintaan aikaistaa viestiä.
 *  - peek ja act vaativat linkin allekirjoituksen (HMAC-SHA256, 128 bittiä), joka lasketaan ja tarkistetaan
 *    TIETOKANNASSA (blog_review_token/peek/act). Tämä funktio ei tiedä avainta.
 *
 * Lähettäjä on verkoston sääntö: Resend aina noreply@laplandvibes.com.
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { aihe, viestiHtml, type OdottavaJuttu } from './viesti.ts';

const db = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '');
const RESEND_KEY = Deno.env.get('RESEND_API_KEY');
const TO = 'info@laplandvibes.com';
const FROM = 'Lapland.blog <noreply@laplandvibes.com>';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[0-9a-f]{32}$/;
const ACTIONS = new Set(['approved', 'rejected']);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });

async function notify(): Promise<Response> {
  if (!RESEND_KEY) return json({ error: 'resend_key_missing' }, 500); // ei varata mitään
  const { data, error } = await db.rpc('claim_pending_blog_posts');
  if (error) return json({ error: 'claim_failed', detail: error.message }, 500);
  const jutut = (data ?? []) as OdottavaJuttu[];
  if (jutut.length === 0) return json({ sent: 0 });

  let ok = false;
  let detail = '';
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, to: [TO], subject: aihe(jutut), html: viestiHtml(jutut) }),
    });
    detail = await res.text();
    ok = res.ok;
  } catch (e) {
    detail = String(e);
  }
  if (!ok) {
    await db.rpc('release_pending_blog_posts', { p_ids: jutut.map((j) => j.id) });
    console.error('blog-review notify: lähetys epäonnistui, varaus vapautettu', detail);
    return json({ error: 'send_failed' }, 502);
  }
  console.log('blog-review notify: lähetetty', jutut.length, detail);
  return json({ sent: jutut.length });
}

async function decide(mode: 'peek' | 'act', body: Record<string, unknown>): Promise<Response> {
  const id = String(body.id ?? '');
  const t = String(body.t ?? '');
  const a = String(body.a ?? '');
  if (!UUID.test(id) || !TOKEN.test(t) || (mode === 'act' && !ACTIONS.has(a))) return json({ ok: false });
  const { data, error } =
    mode === 'peek'
      ? await db.rpc('blog_review_peek', { p_id: id, p_token: t })
      : await db.rpc('blog_review_act', { p_id: id, p_action: a, p_token: t });
  if (error) {
    console.error(`blog-review ${mode}:`, error.message);
    return json({ error: 'db' }, 500);
  }
  return json(data ?? { ok: false });
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad_json' }, 400);
  }
  if (body?.mode === 'notify') return notify();
  if (body?.mode === 'peek' || body?.mode === 'act') return decide(body.mode, body);
  return json({ error: 'unknown_mode' }, 400);
});
