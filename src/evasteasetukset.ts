import type { Evasteasetukset } from './shared/evasteet/asetukset';

/** Sivuston lapland.blog evästeasetukset. Kaikki muu evästelipusta on verkoston yhteistä (src/shared/evasteet). */
export const EVASTEET: Evasteasetukset = {
  avain: 'laplandblog_cookie_consent',
  ryhmat: [{ tunnus: 'analytics' }, { tunnus: 'marketing' }],
  kaytanto: '/cookie-policy',
  domain: 'lapland.blog',
  palvelut: {
    googleAnalytics: 'G-W5P9B85M2Y',
    getYourGuide: 'VRMKD7N',
  },
};
