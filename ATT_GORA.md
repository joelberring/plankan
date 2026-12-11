# Att göra

Lista till Neon. Läget 2026-12-07: bygget går igenom, `dist/plankan.html` är 8,06 MB.

## Regler som gäller hela tiden

- Följ `GRAFISK_FORM.md` (ligger i arbetsmappen, inte i repot). Inga tunna avgränsningslinjer, inga ramar runt knappar eller kort, inga skuggor, inga rundade hörn. Ytor skiljs med ton och luft.
- Behåll alla `data-testid`. Tester får ändras bara när beteendet ändras med flit.
- `src/engine/` får inte känna till filformat eller UI (isolationstestet vaktar det, även i kommentarer).
- Ingen riktig data i repot: inga baskartor, inga förlagor, inga personuppgifter. Bara `fixtures/demo`.
- Ingen README eller projektbeskrivning i repot. Neutrala commit-meddelanden.
- Rör inte `.agents/plugins/qgis/` eller befintliga användarprojekt.
- Appfilen ska ligga under 8 MiB (8 388 608 byte). Det finns ungefär 320 kB kvar.

## 1. Kartan med riktig baskarta (viktigast)

- [x] Rita grundkartan till en bitmappscache och rita om den bara när skala, lager eller täckning ändras. Panorering ska flytta bilden, inte rita om tusentals linjer. Mål: jämn panorering med cirka 3 000 höjdkurvor och 10 000 linjer.
- [x] Vid zoom: skala cachen direkt och rita skarpt när användaren släpper.
- [x] «Anpassa till plan» ska zooma till grundkartans utbredning när ingen plan finns. I dag hamnar man fel efter import av enbart baskarta.
- [x] CAD-text från DWG/DXF ska skalas efter texthöjden i filen (meter i världen), inte ritas i fast pixelstorlek. Dölj text som blir mindre än cirka 1 mm på skärmen.
- [x] Lager som inte känns igen vid import ska hamna i en egen grupp «Övrigt» med lagernamnet synligt, inte försvinna.

## 2. Grafisk form – det som återstår

Skalet, de fem stegen, dialogen för ny plan och startvyn är klara. Kvar:

- [x] Gå igenom hjälpdialogen, Om-dialogen, snäpp-menyn, verktygsalternativen i Rita samt flikarna Illustrationsplan, Volymstudie och Solstudie i Blad mot riktlinjerna. De har bara fått färgerna, inte formen.
- [x] Dialogen för att komplettera kommun på en öppnad plan (läge `complete`) ska se ut som dialogen för ny plan.
- [x] Flytta inline-stilar (`el.style.marginTop = …` och liknande i `steps/` och `panels/`) till klasser i `styles.css`.
- [x] Städa `styles.css`: allt före avsnittet «Plankan – formspråk» är Neons ursprungliga regler som till stor del skrivs över. Ta bort döda regler och slå ihop till en stilmall. Utseendet ska inte ändras; jämför skärmbilder före och efter.
- [x] Smala fönster (under 1 200 px): högerpanelen ska kunna fällas in, verktygsraden i Rita ska inte bli tre rader.
- [x] Startvyn: plats för en rad med kreditering av målningen. Texten kommer från Joel.

## 3. Texter och småfel i gränssnittet

- [x] Underlag: introtexten nämner «Svensk Plankarta». Skriv om så att den beskriver vad man gör i steget.
- [x] Leverera: «Profil: stockholm_stil» visar ett internt id. Visa kartstilens namn.
- [x] Granska, kontrollsammanfattningen: «Källa: Källa: Boverket …» står dubbelt.
- [x] Katalogen i Rita: beteckningar visas som «f#», «h#». Visa bokstaven utan «#», eller index när det finns.
- [x] Underlag, motorkontrollen: långa värden bryts mitt i ord («Planbestämmelsekataloge n»).
- [x] Meddelandet «Öppnad grundkarta: …» ligger kvar i alla steg. Visa det bara i Underlag.

## 4. Tester

- [x] De fem vitest-testerna och två e2e-testerna som anropar QGIS-Python ska hoppas över (`skip`) när QGIS inte finns, i stället för att fallera.
- [x] e2e använder `channel: 'msedge'`. Gör kanalen valbar med en miljövariabel så att sviten går att köra med Chrome/Chromium.
- [x] `f5DxfImport` fallerar ibland när sviten körs parallellt men går igenom ensam. Hitta orsaken (troligen tidsgräns vid 20 MB-importen).
- [x] Lägg till e2e för startvyn: den syns utan plan, de tre knapparna fungerar, den försvinner när en plan eller grundkarta öppnas.
- [x] Lägg till ett skärmbildstest per steg så att formen inte glider.

## 5. Storlek

- [x] Mät vad som tar plats i appfilen och skriv upp det i STATUS.md.
- [x] Banta typsnitten: Newsreader, Public Sans och IBM Plex Mono behöver bara latin med å, ä, ö. Arimo behövs i fyra skärningar för PDF; kontrollera om kursiv fet används.

## 6. Import av DWG/DXF

- [x] Prova fler riktiga baskartor lokalt (inte i repot) och skriv upp lager som klassas fel.
- [x] Lutande objekt (OCS) är åtgärdade för linjer, bågar, cirklar, text och block. Kontrollera även skraffering (HATCH) och blockreferenser i flera nivåer.

## 7. Mac och Windows

Appen är en HTML-fil och ska fungera likadant i Edge och Chrome på Windows och i Chrome, Edge, Firefox och Safari på Mac. Edge på Windows är huvudmålet (jobbdatorerna).

- [x] Cmd ska fungera som Ctrl. I Rita läses bara `ev.ctrlKey` (`step2Rita.ts`, `mods.ctrl`), och på Mac blir Ctrl+klick ett högerklick. Använd `ctrlKey || metaKey` för hörnredigering och kortkommandon.
- [x] Hjälpen visar «Ctrl+Z» och liknande. Visa ⌘ på Mac.
- [x] Styrplatta: hjulhändelsen zoomar 15 % per händelse oavsett `deltaY`. En styrplatta skickar många små händelser, så zoomen rusar. Gör zoomen proportionell mot `deltaY`, låt nypning (`ctrlKey` på hjulhändelsen) zooma och tvåfingersdrag panorera. Samma i Underlag och Blad.
- [ ] Safari från `file://`: kontrollera att Web Worker från Blob, WASM (sql.js, LibreDWG), utkastlagringen i IndexedDB (`draftStore.ts`) och nedladdning fungerar. Safari saknar `showSaveFilePicker`, så sparning går till Hämtade filer; säg det i gränssnittet. *(Huvudtrådsreserv för Worker + UI-notis om Hämtade filer är klara; manuell provkörning i Safari från `file://` kvarstår.)*
- [x] QGIS-testerna har en fast Windows-sökväg (`C:\Program Files\QGIS 3.28.5\…`). Gör den valbar med en miljövariabel och hitta QGIS.app på Mac.

## Granskning 2026-12-08 (åtgärdat av Claude)

- [x] `illustrationStudio.spec.ts`: Chrome på Linux avbryter filväljaren när sökvägen innehåller å/ä/ö (testets utdatamapp). Testet laddar nu från en ASCII-sökväg.
- [x] Verktygstips: efter ett klick visas tipset inte igen för samma knapp förrän musen flyttats bort (rättar även `teckenforklaringAndLabels`, som fallerade ibland).
- [x] Hjulet zoomar på alla möss, även med små pixeldelta (Mac-mus, mjuk rullning). Styrplattan panorerar efter första sidledsrörelsen; nypning zoomar. Beskrivet i hjälpen.
- [x] Arimo: originalen i `scripts/vendor/arimo/` är orörda igen, bantade kopior ligger i `scripts/vendor/arimo/subset/`. Latin Extended-A (š ŋ đ ŧ ž m.fl.) ingår.
- [x] Sektioner faller tillbaka på `NEUTRAL_PROFILE_ID`, inte `stockholm_stil`.
- [x] Skalväljaren följer fri zoom (hjul, nyp, knappar) med ett eget alternativ för fri skala.
- [x] «Anpassa» för stora grundkartor väljer en fri skala som fyller ytan (avrundad till 500) i stället för 1:10000/1:20000.
- [x] Teckenförklaringen: platshållare visas som «Egen formulering (‹användning›)», koden upprepas inte bredvid användningsrutan, kategorin bara när den skiljer sig från formuleringen.
- [x] Ingen automatisk avstavning i nyckel–värde-listor och paneltabeller.
- [x] Kartstil-väljaren visar kommunens namn; hela namnet som tips.

## När du är klar med ett block

Kör `pnpm build`, `npx vitest run` och e2e. Uppdatera STATUS.md i arbetsmappen och bocka av här. Claude granskar därefter.
