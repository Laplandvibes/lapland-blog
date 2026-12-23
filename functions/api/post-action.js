/**
 * /api/post-action: tarkistusviestin linkki. Uuden kirjoittajan juttu luetaan täällä kokonaan ja julkaistaan tai
 * piilotetaan (23.12.2026). Viesti tulee Edge-funktiolta blog-review osoitteeseen info@laplandvibes.com.
 *
 * Rakenne on sama kuin sovelluksen sivulla /api/event-action (laplandvibes-app-new/public/_worker.js):
 * 🔴 GET ei koskaan muuta mitään, koska sähköpostien linkkiskannerit avaavat linkit itse. Vain POST päättää.
 * 🔴 Allekirjoitus tarkistetaan tietokannassa (blog_review_peek/act). Tämä sivu ei tiedä avainta.
 * Kirjoittajan teksti näytetään sellaisenaan tekstinä: mitään siinä olevaa linkkiä ei voi painaa.
 */

const FN = 'https://oogioaxmfnqcbvjbcodh.supabase.co/functions/v1/blog-review';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[0-9a-f]{32}$/;
const OMA_KUVA = /^https:\/\/oogioaxmfnqcbvjbcodh\.supabase\.co\/storage\/v1\/object\/public\/trip-images\/[\w./-]+$/;
/** Kielen osoitepolku, sama kuin src/App.tsx:n reiteissä. Englanti on juuressa. */
const POLKU = { fi: 'fi', de: 'de', ja: 'ja', es: 'es', 'pt-BR': 'br', 'zh-CN': 'cn', ko: 'kr', fr: 'fr', it: 'it', nl: 'nl', sv: 'sv' };

const TILAT = {
  pending: {
    h1: 'Julkaistaanko tämä juttu?',
    p: 'Kirjoittaja on uusi, joten lukijat ja hakukoneet näkevät jutun vasta, kun painat Julkaise.',
    napit: ['approved', 'rejected'],
  },
  approved: {
    h1: 'Juttu on julkaistu',
    p: 'Se näkyy lapland.blogissa, ja saman kirjoittajan seuraavat jutut näkyvät heti. Voit vielä piilottaa jutun.',
    napit: ['rejected'],
  },
  rejected: {
    h1: 'Juttu on piilossa',
    p: 'Lukijat ja hakukoneet eivät näe sitä. Juttua ei ole poistettu, ja voit vielä julkaista sen.',
    napit: ['approved'],
  },
  draft: {
    h1: 'Kirjoittaja otti jutun takaisin',
    p: 'Juttu on nyt luonnos, joten sitä ei voi julkaista. Kun kirjoittaja julkaisee sen uudelleen, siitä tulee uusi viesti.',
    napit: [],
  },
  reported: {
    h1: 'Lukijat ilmoittivat tästä jutusta',
    p: 'Kolme lukijaa on ilmoittanut jutusta, joten se on piilossa. Tällä sivulla sitä ei voi palauttaa.',
    napit: [],
  },
};
const NAPIT = { approved: 'Julkaise', rejected: 'Piilota' };

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function kieliFi(koodi) {
  try {
    return new Intl.DisplayNames(['fi'], { type: 'language' }).of(String(koodi).split(/[-_]/)[0]) || koodi;
  } catch {
    return koodi || 'ei tiedossa';
  }
}

function milloinFi(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const tz = { timeZone: 'Europe/Helsinki' };
  const paiva = new Intl.DateTimeFormat('fi-FI', { ...tz, day: 'numeric', month: 'numeric', year: 'numeric' }).format(d);
  // Sitova väli: kello ja aika eivät katkea eri riveille.
  return `${paiva} kello\u00A0${new Intl.DateTimeFormat('fi-FI', { ...tz, hour: 'numeric', minute: '2-digit' }).format(d)}`;
}

/** visit_date on pelkkä päivä, joten keskipäivä UTC: aikavyöhyke ei siirrä sitä. */
const paivaFi = (iso) =>
  new Intl.DateTimeFormat('fi-FI', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T12:00:00Z`));

const LINKKI = /\bhttps?:\/\/[^\s<>"')\]]+|\bwww\.[^\s<>"')\]]+|\b(?:[a-z0-9-]+\.)+(?:com|net|org|fi|se|no|dk|de|nl|fr|it|es|uk|eu|io|in|co|ru|cn|info|biz|xyz|online|shop|store|site|top|app|dev|me|tv|ai|club|pro|blog)\b(?:\/[^\s<>"')\]]*)?/gi;

/** Teksti sellaisenaan. Verkko-osoitteet korostetaan, jotta mainoslinkin huomaa, mutta niitä ei voi painaa. */
function rivit(s) {
  const t = String(s ?? '');
  let html = '';
  let i = 0;
  for (const m of t.matchAll(LINKKI)) {
    html += esc(t.slice(i, m.index)) + `<span class="osoite">${esc(m[0])}</span>`;
    i = m.index + m[0].length;
  }
  return (html + esc(t.slice(i))).replace(/\r?\n/g, '<br>');
}

function kuva(src, alt) {
  return OMA_KUVA.test(src)
    ? `<img src="${esc(src)}" alt="${esc(alt)}">`
    : `<p class="huomio">Kuva on muualla kuin blogin omassa tallessa, joten sitä ei näytetä tässä. Sen osoite on ${esc(src)}</p>`;
}

function juttu(v) {
  const lohkot = Array.isArray(v.content) ? v.content : [];
  const runko = lohkot
    .map((b) => {
      if (!b || typeof b !== 'object') return '';
      if (b.type === 'image' && typeof b.src === 'string') return kuva(b.src, b.alt);
      const osat = [typeof b.title === 'string' ? b.title : '', typeof b.text === 'string' ? b.text : ''].filter(Boolean);
      const luettelo = Array.isArray(b.items) ? b.items.filter((x) => typeof x === 'string') : [];
      const lista = luettelo.length ? `<ul>${luettelo.map((x) => `<li>${rivit(x)}</li>`).join('')}</ul>` : '';
      return osat.map((s) => (b.type === 'heading' ? `<h3>${rivit(s)}</h3>` : `<p>${rivit(s)}</p>`)).join('') + lista;
    })
    .join('');
  // Kuvajulkaisussa ingressi on sama rivi kuin otsikko: ei kahta kertaa.
  const ingressi = v.excerpt && v.excerpt.trim() !== String(v.title ?? '').trim() ? v.excerpt : '';
  const nimi = [v.display_name, v.handle && v.handle !== v.display_name ? `(${v.handle})` : ''].filter(Boolean).join(' ');
  const tiedot = [
    ['Kirjoittaja', nimi || 'nimetön'],
    ['Lähetetty', milloinFi(v.created_at)],
    ['Kieli', kieliFi(v.lang)],
    ['Paikka', v.location],
    ['Matkan päivä', v.visit_date ? paivaFi(v.visit_date) : ''],
    ['Lämpötila', v.weather_note],
  ].filter(([, arvo]) => arvo);
  // email_off: Cloudflare korvaisi muuten kirjoittajan sähköpostiosoitteen tekstissä omalla linkillään.
  return `<!--email_off--><article class="juttu">
    ${v.hero_image ? kuva(v.hero_image, 'Jutun kansikuva') : ''}
    <div class="teksti" lang="${esc(v.lang || '')}">
      <h2>${rivit(v.title || 'Nimetön juttu')}</h2>
      ${ingressi ? `<p class="ingressi">${rivit(ingressi)}</p>` : ''}
      ${runko || '<p class="vaisu" lang="fi">Jutussa ei ole muuta tekstiä.</p>'}
    </div>
    <dl>${tiedot.map(([nimio, arvo]) => `<div><dt>${esc(nimio)}</dt><dd>${esc(arvo)}</dd></div>`).join('')}</dl>
  </article><!--/email_off-->`;
}

function sivu({ h1, p, v = null, koko = true, napit = [], id = '', t = '', linkki = '', status = 200 }) {
  const lomakkeet = napit
    .map(
      (a, i) => `<form method="post" action="/api/post-action">
      <input type="hidden" name="id" value="${esc(id)}"><input type="hidden" name="t" value="${esc(t)}"><input type="hidden" name="a" value="${a}">
      <button type="submit" class="${a === 'approved' && i === 0 ? 'paa' : 'sivu'}">${NAPIT[a]}</button>
    </form>`,
    )
    .join('');
  const html = `<!doctype html>
<html lang="fi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(h1)}</title>
<style>
@font-face{font-family:'Schibsted Grotesk';font-weight:400 900;font-display:swap;src:url(/kirje/schibsted-grotesk-latin.woff2) format('woff2')}
:root{color-scheme:light}
*{box-sizing:border-box}
body{margin:0;background:#E4ECF7;color:#0F172A;font:450 17px/1.6 'Schibsted Grotesk',Roboto,'Segoe UI','Helvetica Neue',Arial,sans-serif;overflow-wrap:break-word}
main{max-width:820px;margin:0 auto;padding:24px 12px 48px}
.kortti{background:#FFFDF8;border-radius:22px;overflow:hidden;box-shadow:0 18px 44px -28px rgba(15,23,42,.5)}
.raita{height:10px;background:repeating-linear-gradient(115deg,#DB2777 0 22px,#FFFDF8 22px 36px,#002F6C 36px 58px,#FFFDF8 58px 72px)}
.sisus{padding:26px 20px 30px}
.logo{display:block;width:200px;height:auto}
h1{margin:22px 0 8px;font-size:clamp(25px,6.6vw,36px);line-height:1.15;font-weight:800;letter-spacing:-.01em;text-wrap:balance}
p{margin:0 0 14px}
.johdanto{margin:0;color:#24324A}
.juttu{margin:24px 0 0;background:#fff;border:1px solid #9DB4D2;border-radius:16px;overflow:hidden}
.juttu img{display:block;width:100%;height:auto;max-height:560px;object-fit:contain;background:#E4EDF8}
.teksti{padding:20px 18px 6px}
.teksti img{margin:0 0 14px;border-radius:10px}
h2{margin:0 0 12px;font-size:clamp(21px,5.4vw,27px);line-height:1.25;font-weight:800;text-wrap:balance}
h3{margin:20px 0 8px;font-size:19px;line-height:1.3;font-weight:800}
.ingressi{font-weight:600}
.vaisu{color:#475569}
.huomio{margin:0;padding:14px 18px;background:#F4F8FD;border-bottom:1px solid #C9D8EA;color:#24324A;font-size:15px}
.teksti .huomio{margin:0 0 14px;border:1px solid #C9D8EA;border-radius:10px}
ul{margin:0 0 14px;padding-left:20px}
li::marker{color:#DB2777}
dl{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px 16px;margin:12px 18px 18px;padding:16px 0 0;border-top:1px solid #DCE4EE}
dt{font-size:13px;line-height:1.4;font-weight:700;color:#475569}
dd{margin:2px 0 0;font-size:16px;line-height:1.4}
.osoite{background:#D5E4F5;box-shadow:0 0 0 2px #D5E4F5;border-radius:2px;-webkit-box-decoration-break:clone;box-decoration-break:clone;font-weight:600;overflow-wrap:anywhere}
.napit{display:grid;gap:12px;margin:24px 0 0}
form{margin:0}
button{appearance:none;width:100%;min-height:54px;padding:14px 30px;border-radius:999px;font-family:inherit;font-weight:700;font-size:17px;line-height:1.2;cursor:pointer}
.paa{border:2px solid #DB2777;background:#DB2777;color:#fff}
.paa:hover{background:#BE185D;border-color:#BE185D}
.sivu{border:2px solid #002F6C;background:#fff;color:#002F6C}
.sivu:hover{background:#E4EDF8}
button:focus-visible,a:focus-visible{outline:3px solid #0B57D0;outline-offset:3px}
.avaa{display:inline-block;margin:18px 0 0;font-weight:700;color:#002F6C;text-underline-offset:4px}
@media (min-width:640px){
  main{padding:40px 24px 72px}
  .sisus{padding:34px 40px 38px}
  .logo{width:230px}
  .teksti{padding:26px 28px 10px}
  dl{grid-template-columns:repeat(3,minmax(0,1fr));margin:14px 28px 22px}
  .napit{display:flex;flex-wrap:wrap}
  button{width:auto;min-width:190px}
}
</style>
</head>
<body>
<main>
  <div class="kortti">
    <div class="raita"></div>
    <div class="sisus">
      <img class="logo" src="/brand/lapland-blog.svg" width="230" height="29" alt="#Lapland.Blog">
      <h1>${esc(h1)}</h1>
      <p class="johdanto">${esc(p)}</p>
      ${linkki ? `<a class="avaa" href="${esc(linkki)}">Avaa juttu lapland.blogissa</a>` : ''}
      ${v && koko ? juttu(v) : ''}
      ${lomakkeet ? `<div class="napit">${lomakkeet}</div>` : ''}
    </div>
  </div>
</main>
</body>
</html>`;
  return new Response(html, {
    status,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy':
        "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' https://oogioaxmfnqcbvjbcodh.supabase.co; font-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
      'x-robots-tag': 'noindex, nofollow',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
    },
  });
}

const eiToimi = () =>
  sivu({
    h1: 'Linkki ei toimi',
    p: 'Linkistä puuttuu osa, tai kirjoittaja on poistanut jutun. Avaa linkki uudelleen suoraan sähköpostista.',
    status: 400,
  });
const katkesi = () =>
  sivu({
    h1: 'Yhteys katkesi',
    p: 'Avaa linkki hetken päästä uudelleen sähköpostista. Sivu kertoo silloin, onko juttu julkaistu vai piilossa.',
    status: 502,
  });

async function kutsu(body) {
  const res = await fetch(FN, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`blog-review ${res.status}`);
  return res.json();
}

export async function onRequest({ request }) {
  const muutos = request.method === 'POST';
  let kentat;
  if (muutos) {
    try {
      kentat = await request.formData();
    } catch {
      return eiToimi();
    }
  } else if (request.method === 'GET' || request.method === 'HEAD') {
    kentat = new URL(request.url).searchParams;
  } else {
    return new Response('method not allowed', { status: 405, headers: { allow: 'GET, HEAD, POST' } });
  }
  const id = String(kentat.get('id') || '');
  const t = String(kentat.get('t') || '');
  const a = String(kentat.get('a') || '');
  if (!UUID.test(id) || !TOKEN.test(t) || (muutos && !Object.hasOwn(NAPIT, a))) return eiToimi();

  let v;
  try {
    v = await kutsu(muutos ? { mode: 'act', id, a, t } : { mode: 'peek', id, t });
  } catch {
    return katkesi();
  }
  if (!v || v.ok !== true || !Object.hasOwn(TILAT, v.state)) return eiToimi();

  const polku = POLKU[v.lang] ? `/${POLKU[v.lang]}` : '';
  return sivu({
    ...TILAT[v.state],
    v,
    // Päätöksen jälkeen juttu on jo luettu: näytetään vain tulos ja mahdollisuus perua.
    koko: !(muutos && v.result === 'changed'),
    id,
    t,
    linkki: v.state === 'approved' ? `${polku}/post/${encodeURIComponent(v.slug)}/` : '',
  });
}
