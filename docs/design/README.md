# wOrder – design för automatiska beställningar

Mockups från Claude-designen "wOrder – automatiska beställningar". Använd dem tillsammans med prompten.

## Så läser du filerna
- Filerna är HTML-mockups i Claude Designs format. De går inte att öppna fristående i en webbläsare, eftersom de behöver designverktygets runtime (`support.js`). Men all layout, text och styling står i klartext med inline-stilar, så läs dem som en specifikation.
- `{{ ... }}` och `<sc-if>` / `<sc-for>` är mallsyntax för interaktivitet i mockupen. Det är inte kod som ska kopieras.
- Namn, tider och antal är exempeldata.

## Stil
- **Följ appens befintliga stil.** `admin/kombinerat.html` och `admin/F1`–`F7` är ritade i Staff Orders-stilen (indigo #4F46E5, gröna klara kort, gula öppna kort, streckade orange kort för det som saknas).
- Skärmarna under `butik/` och `admin/04`–`07` är tidiga mockups i en annan färgskala (mörkgrön). Använd dem för innehåll, flöde och texter, inte för färger.

## Mappning mot promptens skärmar
| Prompt | Fil | Vad den visar |
|---|---|---|
| A | butik/01-push-paminnelse.html | Låsskärm med påminnelse 10:00 och 13:00 till personal (reserv) |
| B | butik/02-dagvy-per-leverantor.html | Butikens dagvy: ska beställas i dag, förslag, ingen beställning, inte planerat |
| C | butik/03-modal-ingen-bestallning.html | Modal: ingen beställning till leverantör i dag, med valfri orsak |
| E | admin/kombinerat.html | **Huvudreferens** för /admin/orders, med alla förbättringar ihop |
| E (detalj) | admin/F1-att-gora.html | Att göra som standard, historiken ihopfälld |
| E (detalj) | admin/F2-saknas.html | Streckade "Väntar: <leverantör>"-kort + förklaring av färgerna |
| E (detalj) | admin/F3-kolumnrubrik.html | Kolumnrubrik: beställer i dag, reserv, status per leverantör, x/y |
| E (detalj) | admin/F4-dubblett.html | Dubblettflagga: ren dubblett, delvis lika (slå ihop), olika leverantörer (ingen flagga) |
| E (detalj) | admin/F5-auto-utskick.html | Raden "Dagens flöde" + kortet före/efter automatiskt utskick |
| E (detalj) | admin/F6-sortering.html | Hela sidan: kolumner sorterade efter behov, rutan "Inget i dag" |
| E (detalj) | admin/F7-leverantorsvy.html | Vy per leverantör: status per butik + sammanställda rader |
| Tider | admin/04-tider-och-oversikt.html | Redigerbara tider vardag/helg med validering (tidsrutan överst; listan under ersätts av kombinerat) |
| F | admin/05-dubblett-modal.html | Dubblettmodal: rader sida vid sida, val |
| G | admin/06-push-sammanfattning.html | Push till admin 13:05 och 20:31 |
| H | admin/07-installningar.html | Inställningar: tider, beställningsdagar, ansvarig, reserv, kanal, schemakälla |
