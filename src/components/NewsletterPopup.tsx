// Site-specific wrapper around the shared LV NewsletterPopup.
// Mounted once at the root (App.tsx) — triggers after 25 s OR 55 % scroll.

import SharedNewsletterPopup from '../shared/NewsletterPopup';
import { POPUP_COPY } from './newsletterPopupSite';
// 🔴 23.9.2026 (Vesa: "tekstit ja värimaailma sivustokohtaisiksi" → "kyllä, vie kaikille"):
// tämän sivuston oma teksti ja väri tulevat ./newsletterPopupSite.ts:stä. Alla oleva
// 9.8.2026 kielto koski katteettomia lupauksia (hälytykset, lähetystahti), ei
// sivustokohtaista tekstiä. Lupauskielto pätee yhä.
import { trackNewsletterSignup } from '../lib/analytics';
import { useLang } from '../i18n/useLang'
import { useLocation } from 'react-router-dom';
import { isWriterPage } from '../lib/writerPages';

// 🔴 Values + why they carry fallbacks: ../lib/supabaseConfig. Env-only reads
// here made the shared popup post to "undefined/functions/v1/..." on sibling
// sites built without .env (nightlife, tours — 2026-08-21).
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../lib/supabaseConfig';

export default function NewsletterPopup() {
  const langRaw = useLang();
  const { pathname } = useLocation();
  // /fan-league has its own sign-up (the fan club) a scroll away; a second form on top of it
  // would ask the same reader twice for the same list.
  if (/\/fan-league\/?$/.test(pathname)) return null;
  // Writing a post takes longer than the popup waits, so it would open on top of a half-written post.
  if (isWriterPage(pathname)) return null;
  // NOTE: do NOT pass `headline`/`description` here. The shared popup ships
  // fully-localized #LaplandVibes copy (LOCALE_HEADLINES/LOCALE_DICTS) for all
  // 11 languages; passing an override would force it to English on /fi /cn etc.
  // (the bug Vesa flagged). Letting `lang` drive the built-in copy keeps the
  // popup localized AND on-brand as the #LaplandVibes travel newsletter —
  // aurora/Kp alerts, cabin & tour booking windows, seasonal notes — with no
  // per-blog-entry framing.
  return (
    <SharedNewsletterPopup
      copy={POPUP_COPY}
      lang={langRaw as 'en' | 'fi' | 'de' | 'ja' | 'es' | 'pt-BR' | 'zh-CN' | 'ko' | 'fr' | 'it' | 'nl' | 'sv'}
      siteId="laplandblog"
      brandWord=".BLOG"
      supabaseUrl={SUPABASE_URL}
      supabaseAnonKey={SUPABASE_ANON_KEY}
      onSubscribed={(s) => trackNewsletterSignup(s)}
    />
  );
}
