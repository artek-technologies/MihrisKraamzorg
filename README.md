# Mihri's Kraamzorg

Website van Mihri's Kraamzorg: persoonlijke kraamzorg aan huis. Een statische site met een kleine serverfunctie voor het aanmeldformulier.

## Stack

- Statische HTML, CSS en vanilla JavaScript, zonder buildstap en zonder externe scripts, lettertypen of CDN's.
- Hosting op Vercel (regio Frankfurt, zie `vercel.json`), met beveiligingsheaders en een strikte Content-Security-Policy.
- Serverfunctie `api/aanmelding.js` (Node 22): valideert het formulier en stuurt de aanmelding per e-mail via Brevo (EU).
- Geen cookies, geen analytics.

## Structuur

```
index.html            Hoofdpagina met het aanmeldformulier
bedankt.html          Bevestiging na een geslaagde aanmelding
privacy-policy.html   Privacybeleid
assets/               Logo's van de certificeringen
api/aanmelding.js     Serverfunctie voor het formulier
test/                 Tests voor de serverfunctie
docs/                 PRD, besluiten, ontwerpen en onderzoek
robots.txt            Zoekmachine-instructies
vercel.json           Headers en regio
```

## Lokaal draaien

Statische pagina's bekijken:

```bash
python3 -m http.server 8010 --bind 127.0.0.1
```

Open daarna `http://127.0.0.1:8010`. Het formulier roept `/api/aanmelding` aan; die route bestaat alleen op Vercel (of met `vercel dev`). Met de eenvoudige server krijg je bij het versturen een foutmelding, dat is verwacht.

Tests van de serverfunctie:

```bash
npm test
```

## Omgevingsvariabelen

Instellen in Vercel (Project Settings, Environment Variables). Zet nooit waarden in git.

| Naam | Betekenis |
| --- | --- |
| `BREVO_API_KEY` | API-sleutel van Brevo voor het versturen van de e-mail |
| `MAIL_TO` | Adres dat de aanmeldingen ontvangt |
| `MAIL_FROM` | Afzenderadres, geverifieerd bij Brevo |

Ontbreekt er een, dan geeft de functie een 500 en toont de site een melding met bel- en mailalternatief.

## Deploy

Vercel deployt vanuit de repository. Pull requests krijgen een previewomgeving; productie volgt na akkoord van de eigenaar. Controleer na een deploy het formulier met een testaanmelding.

## Formuliercontract

`POST /api/aanmelding` met JSON. `200 {ok:true}` leidt naar `bedankt.html`. `400` bevat `fields` met de velden die niet kloppen. `429` en `5xx` tonen een melding met bellen of mailen als alternatief. Details staan in `docs/backend-aanmelding.md`.

## Privacy

Het formulier vraagt optioneel om het polisnummer (het BSN wordt bewust niet gevraagd, besluit klant 2026-12-05), alleen om de kraamzorg aan te vragen. Het privacybeleid staat in `privacy-policy.html`. Openstaande punten die de klant moet bevestigen staan in `docs/open-punten-privacy.md`.

## Kwaliteit

Tests, lint en controle in de browser (toetsenbord, schermlezer, 390 en 1440 px) horen bij elke wijziging. Commits volgen Conventional Commits; nooit direct naar `main`.
