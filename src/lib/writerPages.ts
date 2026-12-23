import { stripLocale } from '../i18n/useLang';

/**
 * Kirjoittajan omat sivut kaikilla kielillä: kirjautuminen, kirjoitussivu ja sen kiitosnäkymä, Oma blogi ja asetukset.
 * Niillä ei näytetä ikkunoita, jotka nousevat lomakkeen päälle: jutun kirjoittaminen kestää kauemmin kuin niiden
 * odotusaika, joten ne aukeaisivat kesken kirjoittamisen (Hero 23.12.2026).
 */
export function isWriterPage(pathname: string): boolean {
  return /^\/(signin|me)(\/|$)/.test(stripLocale(pathname));
}
