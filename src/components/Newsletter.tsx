import UutiskirjeKortti from '../shared/uutiskirje/UutiskirjeKortti';
import { useLang } from '../i18n/useLang';
import { trackNewsletterSignup } from '../lib/analytics';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from '../lib/supabaseConfig';

/**
 * Verkoston yhteinen uutiskirjekortti (Vesa 23.12.2026: sama kaikilla sivustoilla, sääntö 118). Johdanto on verkoston yhteinen.
 * Otsikko, nappi, kuva, suostumus ja mitat tulevat yhteisestä osasta (lv-ops shared/uutiskirje), eikä niitä muuteta täällä.
 * Lähdetunnus `laplandblog-website` pysyy samana, jotta tilausluvut jatkuvat. Kortti on sivun viimeinen osio. Ei lupauksia hälytyksistä.
 */

export default function Newsletter() {
  const lang = useLang();
  return (
    <UutiskirjeKortti
      siteId="laplandblog"
      source="laplandblog-website"
      lang={lang}
      supabaseUrl={SUPABASE_URL}
      supabaseAnonKey={SUPABASE_ANON_KEY}
      onSubscribed={trackNewsletterSignup}
    />
  );
}
