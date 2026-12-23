/**
 * Tarkistusviesti info@laplandvibes.com-osoitteeseen, kun uusi kirjoittaja on julkaissut jutun lapland.blogissa.
 * Puhdas TS ilman Deno-riippuvuuksia, jotta testit ja kuvat ajetaan Nodella.
 *
 * Ilme on Vesan 20.12.2026 hyväksymä vaalea kirje, sama kuin hubin supabase/functions/_shared/vaaleaKirje.ts:
 * tausta #E4ECF7, kortti #FFFDF8, kirjekuoren raita, virallinen logo ja pinkki nappi.
 *
 * Säännöt (Vesa 23.12.2026 klo 14.35):
 *  - Viestissä on kirjoittajan näkyvä nimi, otsikko ja yksi linkki, jossa juttu luetaan kokonaan ja josta päätetään.
 *  - 🔴 Viestissä ei ole yhtään sähköpostiosoitetta. Jos kirjoittaja on kirjoittanut osoitteen nimeen, otsikkoon tai
 *    tekstiin, sen tilalla on [sähköpostiosoite]. Tilin osoitetta (auth.users) ei haeta missään.
 */

export type OdottavaJuttu = {
  id: string;
  title: string;
  excerpt: string | null;
  content: unknown;
  hero_image: string | null;
  lang: string | null;
  location: string | null;
  created_at: string;
  handle: string | null;
  display_name: string | null;
  token: string;
};

const FONT = `'Schibsted Grotesk','Google Sans Text','Google Sans',Roboto,'Segoe UI','Helvetica Neue',Arial,sans-serif`;
const ASSETS = 'https://laplandvibes.com/brand/email/uusi/';
const OMA_KUVA = /^https:\/\/oogioaxmfnqcbvjbcodh\.supabase\.co\/storage\/v1\/object\/public\/trip-images\/[\w./-]+$/;
export const ACTION_URL = 'https://lapland.blog/api/post-action';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ESC[c]);

/** Osoite myös muodoissa nimi(at)esimerkki.fi ja nimi [at] esimerkki.fi. */
const OSOITE = /[^\s@<>()[\]{}"',;:]+\s?(?:@|\(at\)|\[at\])\s?[^\s@<>()[\]{}"',;:]+\.[a-z]{2,}/gi;
export const peita = (s: string | null | undefined): string => String(s ?? '').replace(OSOITE, '[sähköpostiosoite]').trim();

/** Kappaleet, väliotsikot, lainaukset, luettelot ja lähteet yhtenä tekstinä. Tuntemattomat lohkot ohitetaan. */
export function jutunTeksti(content: unknown): string {
  if (!Array.isArray(content)) return '';
  const osat: string[] = [];
  for (const b of content as Record<string, unknown>[]) {
    if (!b || typeof b !== 'object') continue;
    if (typeof b.text === 'string') osat.push(b.text);
    if (Array.isArray(b.items)) osat.push(b.items.filter((x) => typeof x === 'string').join('\n'));
  }
  return osat.map((s) => s.trim()).filter(Boolean).join('\n\n');
}

const LINKKI = /\bhttps?:\/\/[^\s<>"')\]]+|\bwww\.[^\s<>"')\]]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|fi|se|no|dk|de|nl|fr|it|es|uk|eu|io|in|co|ru|cn|info|biz|xyz|online|shop|store|site|top|app|dev|me|tv|ai|club|pro|blog)\b(?:\/[^\s<>"')\]]*)?/gi;

/** Tekstissä olevat linkit ja paljaat verkko-osoitteet, kukin kerran. Lopun välimerkki ei kuulu osoitteeseen. */
export function linkit(teksti: string): string[] {
  const kaikki = teksti.replace(OSOITE, ' ').match(LINKKI) ?? [];
  return [...new Set(kaikki.map((u) => u.replace(/[.,!?:;]+$/, '')))];
}

/** Osoite tekstinä niin, ettei Gmail tee siitä itse painettavaa linkkiä: piste on omassa elementissään. */
const tekstina = (s: string) => esc(s).replace(/\./g, '<span>.</span>');

const kielet = new Intl.DisplayNames(['fi'], { type: 'language' });
export function kieliFi(koodi: string | null): string {
  if (!koodi) return 'ei tiedossa';
  try {
    return kielet.of(koodi.split(/[-_]/)[0]) ?? koodi;
  } catch {
    return koodi;
  }
}

const pvm = new Intl.DateTimeFormat('fi-FI', { timeZone: 'Europe/Helsinki', day: 'numeric', month: 'numeric', year: 'numeric' });
const klo = new Intl.DateTimeFormat('fi-FI', { timeZone: 'Europe/Helsinki', hour: 'numeric', minute: '2-digit' });
/** Sitova väli: kello ja aika eivät katkea eri riveille. */
export const milloinFi = (iso: string) => `${pvm.format(new Date(iso))} kello\u00A0${klo.format(new Date(iso))}`;

/** "Anna Korhonen (anna)", tai pelkkä nimi, jos osoite on sama kuin nimi. */
export function kirjoittaja(j: Pick<OdottavaJuttu, 'display_name' | 'handle'>): string {
  const nimi = peita(j.display_name);
  const osoite = peita(j.handle);
  if (!nimi) return osoite || 'nimetön kirjoittaja';
  return osoite && osoite.toLowerCase() !== nimi.toLowerCase() ? `${nimi} (${osoite})` : nimi;
}

/** Lyhennä sanan rajalta. */
function alku(s: string, raja: number): string {
  if (s.length <= raja) return s;
  const pala = s.slice(0, raja);
  return `${pala.slice(0, Math.max(pala.lastIndexOf(' '), raja - 30)).trimEnd()}…`;
}

const nimio = (t: string) =>
  `<p style="margin:0 0 4px;font-family:${FONT};font-size:12px;letter-spacing:.4px;font-weight:700;color:#64748B;">${t}</p>`;
const arvo = (html: string, vali = 16) =>
  `<p style="margin:0 0 ${vali}px;font-family:${FONT};font-size:16px;line-height:1.55;color:#0F172A;word-break:break-word;">${html}</p>`;

function juttuHtml(j: OdottavaJuttu): string {
  const otsikko = peita(j.title) || 'Nimetön juttu';
  const teksti = jutunTeksti(j.content);
  const nakyva = alku(peita(teksti), 280);
  // Osoite kerrotaan erikseen vain, kun se ei näy jo otsikossa tai tekstin alussa.
  const osoitteet = linkit(teksti).filter((u) => !nakyva.includes(u) && !otsikko.includes(u));
  // Vain kuva blogin omasta tallesta: muualta haettu kuva kertoisi lähettäjälle, milloin viesti avattiin.
  const kuva = j.hero_image && OMA_KUVA.test(j.hero_image) ? j.hero_image : null;
  const url = `${ACTION_URL}?id=${encodeURIComponent(j.id)}&t=${encodeURIComponent(j.token)}`;
  const paikka = peita(j.location);
  return `
          <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:0 0 22px;background:#FFFFFF;border:1px solid #C9D8EA;border-radius:16px;overflow:hidden;" bgcolor="#FFFFFF">${
            kuva
              ? `
            <tr><td align="center" bgcolor="#E4ECF7" style="font-size:0;line-height:0;background:#E4ECF7;"><img src="${esc(kuva)}" alt="Jutun kansikuva" style="display:block;margin:0 auto;width:auto;max-width:100%;height:auto;max-height:340px;border:0;"></td></tr>`
              : ''
          }
            <tr><td style="padding:20px 20px 22px;">
              <h2 lang="${esc(j.lang ?? '')}" style="margin:0 0 16px;font-family:${FONT};font-size:21px;line-height:1.25;font-weight:800;color:#0F172A;word-break:break-word;">${esc(otsikko)}</h2>
              ${nimio('Kirjoittaja')}${arvo(esc(kirjoittaja(j)))}${
                teksti ? `${nimio('Teksti alkaa')}${arvo(tekstina(nakyva).replace(/\n+/g, '<br>'))}` : ''
              }${
                osoitteet.length
                  ? `${nimio(osoitteet.length === 1 ? 'Tekstin lopussa on linkki' : `Tekstin lopussa on ${osoitteet.length} linkkiä`)}${arvo(
                      osoitteet.slice(0, 5).map(tekstina).join('<br>') + (osoitteet.length > 5 ? '<br>ja muita' : ''),
                    )}`
                  : ''
              }${
                j.hero_image && !kuva ? `${nimio('Kansikuva')}${arvo('Kuva on muualla kuin blogin omassa tallessa. Näet osoitteen, kun avaat jutun.')}` : ''
              }${nimio('Lähetetty')}${arvo(`${esc(milloinFi(j.created_at))}, kieli ${esc(kieliFi(j.lang))}${paikka ? `, paikka ${esc(paikka)}` : ''}`, 20)}
              <table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td align="center" bgcolor="#DB2777" style="border-radius:999px;"><a href="${esc(url)}" target="_blank" style="display:block;padding:16px 20px;font-family:${FONT};font-size:16px;line-height:1.2;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:999px;text-align:center;">Lue juttu ja päätä</a></td></tr></table>
            </td></tr>
          </table>`;
}

export function aihe(jutut: Pick<OdottavaJuttu, 'title'>[]): string {
  // Otsakkeeseen ei koskaan rivinvaihtoja (otsakeinjektio).
  const siisti = (peita(jutut[0].title) || 'Nimetön juttu').replace(/[\r\n]+/g, ' ');
  const nimi = `”${alku(siisti, 70)}”`;
  if (jutut.length === 1) return `Uusi juttu ${nimi} odottaa lukijaa`;
  return `${jutut.length} uutta juttua odottaa lukijaa, ensimmäisenä ${nimi}`;
}

export function viestiHtml(jutut: OdottavaJuttu[]): string {
  const monta = jutut.length > 1;
  const otsikko = monta ? `${jutut.length} juttua odottaa` : 'Uusi juttu odottaa';
  const esikatselu = jutut.map((j) => `${peita(j.title)}, ${kirjoittaja(j)}`).join('. ').slice(0, 140);
  return `<!DOCTYPE html>
<html lang="fi">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="color-scheme" content="light only">
  <meta name="supported-color-schemes" content="light only">
  <title>${esc(otsikko)}</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Schibsted+Grotesk:wght@400;500;600;700;800&display=swap" rel="stylesheet">
</head>
<body style="margin:0;padding:0;background:#E4ECF7;font-family:${FONT};">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${esc(esikatselu)}</div>
  <table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="#E4ECF7" style="background:#E4ECF7;">
    <tr><td align="center" style="padding:24px 10px 28px;">
      <table role="presentation" cellpadding="0" cellspacing="0" width="600" style="width:100%;max-width:600px;background:#FFFDF8;border-radius:22px;overflow:hidden;" bgcolor="#FFFDF8">
        <tr><td style="font-size:0;line-height:0;"><img src="${ASSETS}raita.png?v=20261220" width="600" height="10" alt="" style="display:block;width:100%;height:10px;border:0;"></td></tr>
        <tr><td style="padding:28px 24px 30px;">
          <p style="margin:0 0 20px;line-height:0;"><img src="${ASSETS}logo-vaalealle.png?v=20261220" width="198" height="26" alt="#LaplandVibes" style="display:block;border:0;outline:none;text-decoration:none;width:198px;max-width:100%;height:auto;color:#002F6C;font-family:${FONT};font-size:18px;font-weight:800;"></p>
          <h1 style="margin:0 0 12px;font-family:${FONT};font-size:29px;line-height:1.15;font-weight:800;color:#0F172A;">${esc(otsikko)}</h1>
          <p style="margin:0 0 22px;font-family:${FONT};font-size:16px;line-height:1.6;color:#24324A;">${
            monta
              ? 'Uudet kirjoittajat ovat lähettäneet juttuja lapland.blogiin. Lukijat ja hakukoneet näkevät ne vasta, kun joku meistä on lukenut ja julkaissut ne.'
              : 'Uusi kirjoittaja on lähettänyt jutun lapland.blogiin. Lukijat ja hakukoneet näkevät sen vasta, kun joku meistä on lukenut ja julkaissut sen.'
          }</p>${jutut.map(juttuHtml).join('')}
          <p style="margin:0;padding-top:16px;border-top:1px solid #DCE4EE;font-family:${FONT};font-size:14px;line-height:1.6;color:#475569;">Napista avautuu koko juttu, ja sen lopussa ovat napit Julkaise ja Piilota. Julkaisun jälkeen saman kirjoittajan jutut näkyvät heti ilman viestiä.</p>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body>
</html>`;
}
