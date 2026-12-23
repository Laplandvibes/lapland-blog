/**
 * lapland-blog-new: appimainoksen aihe. Komponentti on jaettu — src/shared/appPromo/ on lv-opsin shared/appPromo/:n vendoroitu
 * kopio, jota ei muokata täällä (gate:apppromo-kopiot vertaa tavuilleen; muutos kanoniseen ja `node scripts/rollout_apppromo.mjs`).
 * Sivustokohtainen valinta kuuluu tähän tiedostoon. Aihe on kirjattu lv-opsin scripts/sivustot.json:iin (appiAihe).
 */
import { useLocation } from 'react-router-dom';
import { AppPromoHero as Hero, AppPromoNudge as Nudge } from '../shared/appPromo/AppPromo';
import { isWriterPage } from '../lib/writerPages';

const FOCUS = 'general';

export function AppPromoHero() {
  return <Hero focus={FOCUS} />;
}

export function AppPromoNudge() {
  const { pathname } = useLocation();
  if (isWriterPage(pathname)) return null;
  return <Nudge focus={FOCUS} />;
}

/** Revontuliyksikkö: nappi avaa appin revontulinäkymän (laplandvisit 8.9.2026, revontulisivuille 19.10.2026). */
export function AppPromoAurora({ placement }: { placement: string }) {
  return <Hero focus="aurora" placement={placement} />;
}
