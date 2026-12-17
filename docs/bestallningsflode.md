# Automatiskt beställningsflöde – kartläggning och plan

Design: `docs/design/` (huvudreferens `admin/kombinerat.html`).

## Kartläggning (läget 2026-12-14)

Stacken är **Vite + React 18 + TanStack Query + Tailwind, Supabase direkt** (inte Next/Prisma).
Migreringar är rå SQL i `supabase/migrations/NNN_*.sql`. Serverkod: Vercel-funktioner i `api/`
och Supabase edge functions i `supabase/functions/`.

**Datamodell**
- `locations` (9 butiker, `sort_order` styr kolumnordningen, dras om på tavlan).
- `vendors` (namn + `contacts` jsonb: e-post/telefon, `split_rules`, `hide_unit`). Leverantören är
  en *text* på `products.vendor`; en orderrad kan byta leverantör med `order_items.vendor_override`.
- `orders`: en order per inskick från en butik, kan innehålla rader till flera leverantörer.
  `status` pending/done/stopped, `done_vendors text[]` (vilka leverantörskort som är klara),
  `deleted_at` (mjuk borttagning, papperskorg), `is_merged`, `admin_note`.
- `order_items`: produkt, antal, `unit_override`, `vendor_override`, `notify_excluded`.
- `employees` (wOrder-personal, kopplas till butiker via `employee_locations`). Ingen telefon.
- `order_send_log`: logg över utskick (visas som "Logg" i sidomenyn).

**Order / Note / Done**
- *Order* öppnar kontaktknapparna per leverantör (`VendorContactButtons`): e-post skickas via
  edge function `send-email` (Resend), SMS öppnar telefonens SMS-app/Mac-genvägen och bekräftas
  av användaren. Tingstad läggs via `api/tingstad-list.js` (egen granskning och betalning),
  Chefs Culinar via n8n-webhook. Lyckat utskick loggas och markerar leverantören klar.
- *Done* markerar bara alla leverantörer klara och sätter `status = done`. Inget skickas.
- *Note* = `admin_note`.
- Express-knapparna (⚡ per leverantör) slår ihop alla väntande rader och skickar samma väg.
- Regler per leverantör vid utskick: Kho slår ihop butiker (`src/lib/vendorMerge.js`, delad av
  appen och `api/telegram.js`). Easy Asia delar ut Letsgrabs varor ur Woso Triangeln
  (`vendors.split_rules`). Båda gäller alla utskick: kortets Order/kopiera, "skicka markerade",
  Express, leverantörsvyn och Telegram-boten. Kopian till oss visar den riktiga butiken inom parentes.

**"Ingen beställning"** sparas som en egen order-rad med `no_order_vendor = '<leverantör>'`,
utan items, status pending tills backoffice trycker OK (då done, Ångra öppnar igen). Unikt index per
butik/leverantör/dag (migration 030).

**"Personal i dag"** läses direkt från Schema-appens Supabase (PersonalKollen) med anon-nyckeln
(`src/plugins/schema/`). Restaurangerna där matchar wOrder-butikerna på namn för 5 av 9
(Chao, Izakai Lund, Gustav och Lager matchar inte: Schema har "LUND", "China Box", "Bar", "Ute").

**Förslag och "saknas"**
- Personalappens förslag ("Vanlig beställning") är ren logik i `src/lib/suggest.ts`.
- "Saknas i dag"-chippen på tavlan kommer från RPC `vendor_gaps_today()` (migration 037):
  leverantörer med order samma veckodag minst 3 av de senaste 6 veckorna och ingen aktivitet i dag.
  "Dölj i dag" sparas i `order_gap_dismissals`.

**Cron i dag**
- GitHub Actions `order-reminder.yml`: 09:03, 13:03, 20:30 → Telegram till Tony om pending-ordrar.
- pg_cron `pending-reminder-daily` 15:00 UTC → edge function, web push till alla prenumeranter.
- Vercel cron: bara `fortnox-sync`.
- Web push finns redan (manifest, `public/sw.js`, `push_subscriptions`, VAPID på Vercel).
- **46elks finns inte i koden.** Inga SMS-påminnelser till personal i dag.

## Plan per fas

**Fas 1 – tavlan** (bakom inställningen `board_overview`, på som standard)
- Ny tabell `order_automation_settings` (en rad): tider vardag/helg, `auto_send`, `dry_run`,
  `reminders_enabled`, `board_overview`. Tabell `order_duplicate_dismissals` ("Behåll båda").
  RPC `order_activity(weeks)` för historiken.
- Ren logik i `src/lib/orderFlow.ts` (testad): förväntade leverantörer, dubbletter, status per
  kolumn, sortering, vem som beställer, tider och nedräkning.
- UI: "Dagens flöde", nya kolumnrubriker, en "Väntas"-rad per butik, gula dubblettrutor,
  ihopfälld historik, "Inget i dag", leverantörsvy med sammanställning.

**Fas 2 – förväntat, ansvar, tider** (klar, migration 043)
- `order_location_settings` per butik: ansvarig, reserv (anställda i wOrder) och koppling till
  Schema-appen (automatiskt på namn, vald restaurang eller "finns inte i schemat").
- `order_expectations` per butik × leverantör: vid behov (ur historiken), fasta veckodagar eller
  aldrig, och valfritt egen ansvarig/reserv. Utan rad gäller "vid behov".
- "Vid behov" använder samma regel som tavlan (`pairStats`): minst 3 av 12 veckor och hälften av
  veckorna sedan paret började, eller 3 av de senaste 6. Settings visar dagarna och siffrorna.
- Beställaren: ansvarig om hen jobbar, annars reserven, annars den med längst pass. Utan inställd
  ansvarig: den som oftast beställer, sedan näst oftast.
- Inställningarna ligger under Settings → Beställningsflöde (tider, butiker, leverantörer).

**Fas 3 – påminnelser** (klar, migration 044, bakom `reminders_enabled`, av som standard)
- pg_cron var 5:e minut → `/api/order-flow-tick` (Bearer `CRON_SECRET` ur Vault). Ett steg körs
  när tiden passerat, inom 30 min. Missade steg hoppas över, och ett steg som flyttats till en tid som
  redan passerat i dag körs inte. `order_flow_runs` (dag, steg) gör att varje steg körs en gång.
- Påminnelse: till den som beställer i dag. Kontroll: ansvarig och reserv (utan inställning de som
  oftast beställer), plus dagens beställare. En notis per person och butik med alla leverantörer.
- **Vilka leverantörer** (2026-12-17, migration 053): bara de med `vendors.remind_staff` påminner personalen
  automatiskt (Settings → Beställningsflöde → Påminn personalen om). Kho, Gustav och Easy Asia är på, nya
  leverantörer börjar som av. De andra syns som saknade på tavlan, och "Påminn nu" fungerar för alla.
- Varje notis loggas i `order_reminders` innan den skickas. Unikt index (dag, steg, butik, leverantör,
  mottagare) gör att samma påminnelse aldrig går två gånger. "Påminn nu" (`/api/order-remind`)
  loggas som steg `manual` och får skickas igen.
- Kanal: web push till personalens telefon (`staff_push_subscriptions`, kopplad till anställd via
  RPC eftersom beställningssidan saknar inloggning). Personalen slår på det själv på beställningssidan
  (iPhone: först lägga till på hemskärmen, `manifest-staff.json` startar på beställningssidan).
- **SMS från Macen** (2026-12-16, migration 050): är "SMS via Macen" på, Macen på (hördes av inom två
  minuter) och personen har ett nummer (Settings → Personal, `employee_contacts`) går påminnelsen som
  SMS/iMessage från Macen **i stället för** push. Samma kö och hjälpare som leverantörernas SMS:
  `mac_sms_jobs.kind = 'reminder'` med `reminder_token`, och `mac_sms_report` skriver då bara i
  `order_reminders`. Läget `queued` = väntar på Macen. Annars push. Misslyckas SMS:et, eller hämtas det
  inte inom en kvart, går det som push (`reminderFallback`). "Påminn nu" svarar så fort SMS:et ligger i kön;
  appen följer raden i `order_reminders` och säger till när Macen har skickat (den hämtar var 10:e s).
- **Egen text** (2026-12-16, migration 052): Settings → Beställningsflöde → Påminnelsens text, en per
  språk (`reminder_text_sv`/`reminder_text_vi`, null = `DEFAULT_REMINDER_TEXTS`). Fälten `{namn}`,
  `{leverantör}`, `{butik}`, `{när}` och `{ingen}` fylls i av `reminderText`; ett fält som inte gäller
  försvinner med mellanslaget framför. En egen text gäller både påminnelsen och kontrollen.
- **Texten** (2026-12-16, migration 051): `reminderText` ger samma korta text i "Påminn nu", SMS:et och
  notisen, på svenska eller vietnamesiska (`employee_contacts.language`, Settings → Personal). Tiden är
  leverantörens utskickstid i dag och utelämnas när den har gått eller utskicket är av
  (`reminderDeadline`). Det som skrivs i rutan "Påminn nu" skickas ordagrant, med länken på egen rad.
  "Ingen beställning" nämns bara för Kho, den enda leverantör som har knappen på beställningssidan.
- Går en påminnelse inte att skicka alls (Macen av, inget nummer, inga notiser) får backoffice en notis
  om vem (`missedReminders`).
- SMS via 46elks finns i koden men är **av** (Tony 2026-12-14: 46elks används inte än), bakom flaggan
  `SMS_FALLBACK_AVAILABLE` i `src/lib/orderFlow.ts`, och migration 045 sätter `sms_fallback = false`.
  Slås det på senare: SMS direkt om
  personen saknar push, annars efter 30 min utan öppnad notis.
- Klockan är lätt: varje anrop läser bara inställningarna och dagens körda steg. Allt annat hämtas
  bara när ett steg ska köras (ett par gånger per dag).
- Länken öppnar `/order/<butik>?leverantor=…&anstalld=…&paminn=<token>`: personen förvald, förslaget
  för leverantören i korgen, notisen markeras öppnad (`mark_reminder_opened`).
- Logg: påminnelserna visas i Logg med klocka, kanal, öppnad/SMS-status och detaljer.
- Båda adresserna skrivs om till `api/new-order.js?action=…` (koden i `api/_lib/orderFlowRoutes.js`),
  eftersom Vercel Hobby tillåter högst 12 funktioner. Ett test larmar om `api/` får fler.
- Servern kör samma logik som appen: `src/lib/orderFlow.ts` paketeras till
  `api/_lib/orderFlow.gen.js` (`npm run gen:server`, ett test larmar om filen är gammal).

**Fas 4 – automatiskt utskick** (Tony 2026-12-14: bara e-post, ingen 46elks) — byggd
- Samma klocka (`/api/order-flow-tick`) vid utskickstiden, upp till 30 min efter. Steget `send` i
  `order_flow_runs` körs en gång per dag. Logik i `planAutoSend` (`src/lib/orderFlow.ts`), server i
  `api/_lib/orderAutoSend.js`. Tavlan räknar samma plan i webbläsaren och visar den på korten.
- **Egen utskickstid per leverantör** (2026-12-15, migration 048): `vendors.send_weekday` och
  `send_weekend` ('HH:MM', tom = den vanliga tiden). Leverantören körs då som ett eget steg,
  `send:<vendor-id>` i `order_flow_runs`, och är aldrig med i det vanliga steget `send` den dagen.
  Flyttas tiden i dag till ett klockslag som passerat gäller den från nästa dag (`send_changed_at`).
  Fönstret börjar vid den tidigaste av egen och vanlig tid i går, och en order × leverantör med en
  rad i `order_auto_sends` från en tidigare dag skickas aldrig igen. Ställs in i Settings
  (Beställningsflöde → Utskickstid per leverantör, eller på leverantören).
- **Vad som skickas:** öppna ordrar skapade sedan gårdagens utskickstid, per order × leverantör, som
  inte redan är klara. **Bara e-post**, via edge-funktionen `send-email` som Order-knappen. Texten
  byggs av `orderEmail` (`src/lib/orderEmail.ts`), samma funktion som kortet använder: Kho-
  sammanslagningen och Easy Asia-delningen gäller. Loggas i `order_send_log` med `auto = true`;
  leverantören markeras klar med `mark_vendor_sent` (order → done när alla leverantörer är klara).
- **Mottagare:** adressen leverantören senast fick ett mail till för hand (`vendor_last_sends()`).
  Senast via SMS → för hand. Ingen historik: bara om leverantören har exakt en e-post och ingen telefon.
- **Hålls kvar (för hand):** dubbletter, "Ovanligt antal" (standardkänslighet på servern), SMS-
  leverantörer (Kho, Easy Asia, Gustav …), Tingstad, Chefs Culinar och leverantörer med
  Chefs Culinar-flödet (Svensk Cater).
- **Chefs Culinar** (2026-12-15, migration 049): egen brytare `chefs_auto`, av som standard. Servern
  lägger ordern via samma n8n-webhook som knappen på kortet (`src/lib/chefsOrder.ts`), en per
  kundnummer och en i taget. Saknas butikens kundnummer eller en varas artikelnummer hålls hela
  ordern kvar. Svarar de inte tydligt (timeout, inget ordernummer) står raden kvar som `sending` =
  "oklart", och läggs aldrig om automatiskt. Knappen på kortet skriver en rad i `order_send_log`
  (kanal `chefs`) innan den beställer, och en order med en sådan rad lämnas för hand (`tried`):
  den kan vara lagd även om svaret uteblev. Webhooken läses ur `N8N_CHEFSCULINAR_WEBHOOK`, annars
  `VITE_N8N_CHEFSCULINAR_WEBHOOK`. Svensk Cater (`use_chefsculinar`) och Tingstad är kvar för hand.
- **Aldrig två gånger:** en rad i `order_auto_sends` (unik på dag, order, leverantör) skrivs INNAN
  mailet går. Finns raden redan skickas inget. Ordern läses om precis före utskick; har den skickats
  för hand under tiden rörs den inte. Fastnar en rad i `sending` (krasch mitt i) skickas den aldrig om:
  kortet säger "oklart om mailet gick iväg".
- **Torrkörning** (`dry_run`, på som standard): raderna sparas som `dry` med mottagare, ämne och
  text. Inget mail, ingen klarmarkering. Syns på korten ("Torrkörning 20:30: … skulle mailas") och i
  Logg. Tony stänger av den själv i Settings.
- **Korten:** varje leverantör har en egen etikett (`vendorSendStatus` i `src/lib/autoSendCard.ts`,
  `SendPill.tsx`): "mail 20:30", "SMS 13:30", "beställs 20:30", "för hand", "i morgon 13:30",
  "gick inte iväg". Det som väntar på en människa ligger först med knapparna framme, det som går av
  sig självt visar dem när man trycker på etiketten, och klara leverantörer fälls ihop till en rad
  ("skickad 12:35"). Så länge något på kortet skickas senare finns ingen Done, för den hade stoppat
  utskicket. Varje leverantör har sin egen Klar.
- **Väntas eller saknas:** en rad per butik (`WaitingRow.tsx`). Grå "Väntas ca 14:21" tills den
  vanliga tiden har passerat, eller leverantörens utskick om det går tidigare (`waitingDeadline`),
  sedan orange "Saknas". Utan känd vanlig tid gäller kontrolltiden. Servern räknar som förut: allt
  som inte kommit in när kontrollen eller utskicket körs saknas.
- **Sammanfattning:** push till backoffice (`push_subscriptions`): "N skickade · N dubbletter väntar ·
  N saknas", tryck öppnar /admin/orders.
- `?dry=1` på klockan räknar ut utskicket utan att skriva något (felsökning).

**Extra utskick** (ordrar som kommer efter leverantörens utskick) — byggt 2026-12-15
- Ordern skickas för sig samma dag, 10 minuter efter att den lagts (`EXTRA_WAIT_MINUTES`), på hela
  fem minuter eftersom klockan går var femte. Kommer fler ordrar till samma leverantör under tiden
  räknas tiden från den senaste, och det blir ett meddelande. Gäller mail, SMS från Macen och Chefs
  Culinar. Styrs av samma brytare och torrkörning som det vanliga utskicket.
- Regler i `planExtraSends` (`src/lib/orderFlow.ts`), server i `runExtraSend`
  (`api/_lib/orderAutoSend.js`). Varje anrop av klockan efter dagens första utskick ställer två små
  frågor (`extraSendDue`); resten hämtas bara när en order har väntat klart.
- **Hålls kvar:** allt som det vanliga utskicket håller kvar, och dessutom en order med en vara som
  butiken redan fått skickad från leverantören samma dag (`repeat`): det kan vara samma beställning
  en gång till. Notisen och kortet säger det.
- **Går inte som extra utskick:** ordrar lagda före utskicket, ihopslagna ordrar, det som loggen
  säger redan är skickat (t.ex. en order som öppnats igen), och det som inte hinner före midnatt
  eller som klockan missat i 30 minuter. De följer reglerna nedan: i morgon, eller för hand.
- Samma lås som det vanliga utskicket (`order_auto_sends`), så en order skickas aldrig två gånger.
- **Kortet:** "SMS 14:05" som för det vanliga utskicket, och "Redan skickat samma dag (10:54): Lax
  Bowl 2" när varor upprepas (`src/lib/repeatOrder.ts`).
- **Notisen om en ny order** säger "Skickas automatiskt ca 14:05", eller att den inte går av sig
  själv och varför. Har butiken redan fått en order skickad samma dag är rubriken "Extra
  beställning" (`api/_lib/extraOrder.js`). När ordern har gått kommer en egen notis.

### Driftsättning fas 4 (görs av Tony)

1. Gör driftsättningen för fas 3 nedan (klockan). Inga nya miljövariabler: servern använder
   `SUPABASE_URL`/`VITE_SUPABASE_URL` och anon-nyckeln som redan finns i Vercel.
2. Migration 046 är redan körd.
3. Settings → Beställningsflöde: slå på "Automatiskt utskick". Torrkörningen är på.
4. Låt torrkörningen gå några dagar. Jämför Logg (det som skulle ha mailats) med det ni skickar för hand.
5. Stäng av "Torrkörning" i Settings när det stämmer. Från nästa utskickstid mailas ordrarna.
6. Backoffice-notiserna kräver att "Notiser" är påslaget i backoffice på din telefon.

### Driftsättning fas 3 (görs av Tony)

1. Inga nya miljövariabler (46elks används inte). CRON_SECRET och VAPID finns redan i Vercel.
2. Deploya (merge till main).
3. Supabase wOrder → SQL Editor. Lägg CRON_SECRET-värdet från Vercel i Vault och starta klockan:

```sql
select vault.create_secret('<värdet av CRON_SECRET>', 'order_flow_cron_secret');

select cron.schedule('order-flow-tick', '*/5 * * * *', $$
  select net.http_post(
    url := 'https://worder.woso.se/api/order-flow-tick',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets
                                     where name = 'order_flow_cron_secret'),
      'Content-Type', 'application/json'),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  );
$$);
```

   Kontroll: `select status_code, content from net._http_response order by created desc limit 3;`
   ska visa 200 och `"remindersEnabled":false` tills påminnelserna slås på.
4. Settings → Beställningsflöde: slå på "Påminnelser till personalen". Personalen trycker "Slå på"
   under "Få påminnelser i mobilen" på beställningssidan.

Stänga av: reglaget i Settings räcker. Klockan helt: `select cron.unschedule('order-flow-tick');`
