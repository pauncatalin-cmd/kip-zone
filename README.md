# Giveaway GTA 6

Paginile publice sunt `/giveaway/` și `/giveaway/extragere/`. Nu sunt în sitemap. Pagina privată `/giveaway/admin/` nu e legată din site și nu e în sitemap. Colectorul de chat stă în `tools/giveaway-collector/` și rulează pe PC-ul organizatorului.

Premiul este un voucher digital de 100 €, la alegerea câștigătorului: PlayStation Store, Xbox, Steam sau Amazon. Nu se preschimbă în bani. Câștigătorul trebuie să fie pe live și să scrie în chat, de pe contul câștigător, în 3 minute de la anunț. Altfel trece la rezervă, cu același termen. Voucherul se trimite în privat după confirmarea din chat. Extragerea este pe 24 decembrie 2026, ora 20:00, Europa/București. În Germania, iarna, asta este ora 19:00. Înscrierile țin de la 26 noiembrie 2026, ora 00:00, până la ora extragerii. Comanda este exact `!gta6`.

## Variabile de mediu în Vercel

Creează-le în Project → Settings → Environment Variables, pentru Production și Preview. Nu le pune în git. Stocarea este Upstash Redis prin REST. Integrarea din Vercel Marketplace setează `KV_REST_API_URL` și `KV_REST_API_TOKEN`; aceleași valori merg și sub numele `UPSTASH_REDIS_REST_URL` și `UPSTASH_REDIS_REST_TOKEN`. Dacă ambele perechi există, se folosesc numele `UPSTASH_`.

| Variabilă | Unde | Rol |
| --- | --- | --- |
| `UPSTASH_REDIS_REST_URL` sau `KV_REST_API_URL` | Vercel | URL-ul REST al bazei Upstash, cu `https://` |
| `UPSTASH_REDIS_REST_TOKEN` sau `KV_REST_API_TOKEN` | Vercel | Tokenul REST Upstash |
| `GIVEAWAY_INGEST_SECRET` | Vercel și `.env` de pe PC | Bearer pentru `POST /api/giveaway/entry`, citirea contului anunțat și `POST /api/giveaway/claim-chat` |
| `GIVEAWAY_ADMIN_SECRET` | Vercel | Bearer pentru ban, unban, extragere, CSV și confirmarea de 3 minute |

Fără un URL și un token din perechile de mai sus, pagina se încarcă și afișează „nu este configurată”. Nu pică.

Dacă `GIVEAWAY_ADMIN_SECRET` lipsește, rutele de admin acceptă `GIVEAWAY_INGEST_SECRET`. Mai bine ții secretele separate.

Cheile `KICK_CLIENT_ID`, `KICK_CLIENT_SECRET` și `YOUTUBE_API_KEY` de pe site sunt pentru live și urmăritori. Giveaway-ul de pe Vercel nu le citește. Cheia de YouTube pentru chat stă doar în `.env` de pe PC.

Generează un secret:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## Extragerea, pe scurt

Pe live, în `/giveaway/admin/`, apeși un singur buton: **Extrage câștigătorul**. Serverul generează singur codul de extragere, închide lista, alege câștigătorul și rezervele cu aceeași tragere verificabilă ca înainte, anunță câștigătorul pe `/giveaway/extragere/` și pornește cele 3 minute. A doua apăsare nu reface tragerea. Pagina extragerii, dacă e deja deschisă, citește `GET /api/giveaway/state` la fiecare 1,5 secunde și pornește singură roata, fără refresh.

Dacă persoana anunțată nu scrie în chat de pe contul extras, după expirare pagina arată „Timpul a expirat”, apoi trece automat la rezerva următoare, cu 3 minute noi. Dacă nu mai sunt rezerve, adminul vede mesajul că nimeni nu a confirmat.

Pașii manuali de commit, freeze, reveal, seed, confirmare și trecere la rezervă rămân în **Avansat**, doar dacă ceva nu merge. CSV-ul cu ID-urile interne este `GET /api/giveaway/export`. Nu îl publica.

Lipești `GIVEAWAY_ADMIN_SECRET` în câmpul de parolă. Pagina o verifică imediat la `GET /api/giveaway/verify`. Dacă e greșită, apare „Parolă greșită” și uneltele rămân ascunse. Dacă e corectă, rămâne în sessionStorage, doar în tab-ul curent, până la „Deconectare / Șterge parola”.

Simulare fără date reale: deschide `/giveaway/admin/?demo=1` și `/giveaway/extragere/?demo=1`. După parola corectă, apeși **Extrage câștigătorul** în admin; roata din celălalt tab pornește singură.

Ban și unban: `POST /api/giveaway/ban` și `POST /api/giveaway/unban`, cu `{"platform":"tiktok","userId":"..."}`. Fă-le înainte de freeze.

Clasamentul public este `GET /api/giveaway/leaderboard`. Nu conține ID-uri interne, sare peste conturile eliminate și arată primele 20 de locuri. Lista completă pentru extragere, înainte de freeze, este `GET /api/giveaway/roster`: platformă, nume și număr de intrări, fără ID-uri interne. Poate sta în cache 15 secunde. După freeze, pagina extragerii folosește lista înghețată.

## Teste

```powershell
node --test
```
