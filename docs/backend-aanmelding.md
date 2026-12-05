# Backend aanmeldformulier

Serverless-functie `api/aanmelding.js` (Vercel, Node 22, ESM, geen dependencies). Verstuurt een platte-tekstmail via de transactionele API van Brevo (EU). Er wordt niets opgeslagen.

## Contract
`POST /api/aanmelding`, `Content-Type: application/json`, body max. 10 KB, alleen zelfde origin (geen CORS).

| Veld | Regel |
|---|---|
| naam | verplicht, 2-100 tekens |
| email | verplicht, geldig formaat, max. 254 |
| telefoon | verplicht, cijfers/`+`/spaties/`()`/`-`, 8-15 cijfers |
| due_date | verplicht, `YYYY-MM-DD`, echte datum, vandaag (Amsterdam) t/m +12 maanden |
| zorgverzekeraar, plaats | optioneel, max. 100 |
| bsn | optioneel; indien ingevuld 9 cijfers en geldig volgens elfproef |
| polisnummer | optioneel, letters/cijfers/streepjes, max. 30 |
| bericht | optioneel, max. 1000 |
| consent | moet `true` zijn |
| website | honeypot, moet leeg zijn; gevuld geeft 200 maar er wordt niets verstuurd |

Control characters worden gestript (geen header-injectie); onbekende velden worden genegeerd.

Antwoorden: `200 {ok:true}` · `400 {error:'validatie', fields:[...]}` · `403` andere origin · `405` (geen POST) · `413` te groot · `415` geen JSON · `429` te veel aanvragen (met `Retry-After`) · `500 {error:'configuratie'}` · `502 {error:'verzenden_mislukt'}`.

## Omgevingsvariabelen (namen; waarden alleen in Vercel)
- `BREVO_API_KEY` - API-sleutel van Brevo (alleen rechten voor transactionele mail)
- `MAIL_TO` - ontvangend adres van het bedrijf
- `MAIL_FROM` - afzender op eigen domein (in Brevo geverifieerd, met SPF/DKIM/DMARC)

## Wat Tolga in Vercel moet doen
1. Brevo-account (EU), afzenderdomein verifieerd (SPF, DKIM, DMARC), API-sleutel aanmaken; verwerkersovereenkomst met Brevo afsluiten.
2. Project Settings > Environment Variables: de drie variabelen hierboven zetten voor Production (en Preview indien gewenst), daarna opnieuw deployen.
3. Functieregio op een EU-regio zetten (bijv. `fra1`) in Project Settings > Functions.
4. Na livegang: één echte testaanmelding met een nep-BSN dat de elfproef doorstaat (bijv. `111222333`) en controleren dat de mail binnenkomt en Reply-To klopt.

## Beperkingen
- Rate limit (5 aanvragen per IP per 10 min) is in-memory: elke serverless-instance heeft een eigen teller en een cold start reset hem. Het remt misbruik, het is geen harde garantie. Voor harde limieten: Vercel WAF/Firewall rate limiting of een gedeelde store.
- De mail bevat BSN en polisnummer in platte tekst (zo is gevraagd). E-mail is geen veilig kanaal voor een BSN; het postvak van het bedrijf moet beveiligd zijn (2FA) en mails met BSN moeten na verwerking verwijderd worden. Brevo bewaart transactionele logs een beperkte tijd; bewaartermijn en inhoud-logging in Brevo nog niet geverifieerd, controleer dit in het Brevo-account.
- CSP staat nog `'unsafe-inline'` voor scripts en stijlen toe; later aanscherpen met nonces/hashes.
- Honeypotveld `website` moet in het formulier aanwezig zijn (verborgen); de client moet JSON met `consent: true` sturen.

## Wat gelogd wordt
Alleen één JSON-regel per verzoek: `{event, status, code?}` (bijv. `aanmelding_verzonden`, 200 of `aanmelding_fout`, 502, `provider_401`). Nooit body, naam, e-mail, telefoon, BSN, polisnummer, IP of sleutels.

## Tests
`node --test` (map `test/`). De oude `send-email.php` logt formulierdata en zet `display_errors` aan en moet verwijderd worden.
