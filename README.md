# Fjordly Family verksted

Fjordly Family verksted er et felles utviklingsmiljø for å lage Roblox-spill sammen. Familien bruker nettleseren til å foreslå endringer, følge med på prosjekter og hente spillbygg. En Mac Studio er felles server og kjører portalen, AI-verktøyene, Git og Rojo. Hver deltaker kan prøve et bygg i Roblox Studio på sin egen maskin.

![Fjordly-portalen med prosjektliste, idéfelt og en lagret forhåndsvisning av en Roblox-landsby](docs/images/portal-oversikt.png)

*Et felles demoprosjekt med egen samtale, handlingsliste og forhåndsvisning fra Roblox Studio.*

## Felles prosjekter og én AI-motor

- **Prosjekter.** Alle har hver sin portalkonto og kan bidra til felles prosjekter. Egne prosjekter er synlige for eieren og administratoren. Ideer, samtaler og versjonshistorikk følger prosjektet.
- **Små vurderinger på serveren.** En valgfri lokal språkmodell kan oppsummere ideer og sortere dem som spillendringer, prosessmeldinger eller uavklarte innspill. Portalen bruker modellens egen sikkerhetsvurdering. Ved lav sikkerhet kan den be en konfigurert Codex-modell om en ny vurdering for administratormeldinger. Saker som fortsatt er uklare, blir stående til gjennomgang.
- **Planlegging og kodearbeid.** Serveren kjører Codex med administratorens innlogging. Administratoren kan bruke Codex til å utforske en idé eller starte en kodejobb i et valgt prosjekt. Med kodearbeideren aktiv kan serveren lagre kontrollpunkter i Git og bygge et spill med Rojo.

## Kodeflyt mellom server og klienter

```mermaid
flowchart LR
    A["Nettleser · idé og oppfølging"] --> B["Felles server · portal og AI"]
    B --> C["Prosjektets kildekode · Git"]
    C --> D["Rojo · bygg for nedlasting"]
    D --> E["Roblox Studio · åpne og test lokalt"]
    E -->|"Tilbakemelding i portalen"| A
```

1. **Legg inn en idé.** Velg prosjekt i portalen og skriv hva du vil endre. Ideer kan samles i prosjektets handlingsliste.
2. **Gjør endringen på serveren.** Administratoren starter kodejobben. Kodearbeideren lagrer kontrollpunkter før og etter arbeidet, og Rojo bygger fra den lagrede revisjonen.
3. **Hent og test.** Last ned bygget fra portalen, åpne det i Roblox Studio og trykk **Play**. Et vellykket Rojo-bygg er klart for en separat spilltest.
4. **Gi tilbakemelding.** Skriv resultatet i prosjektet. Endringer gjort direkte i Roblox Studio på klienten må foreløpig overføres og gjennomgås manuelt. Automatisk retur og sammenslåing av klientendringer er videre arbeid.

![Versjonshistorikken i Fjordly med Git-kontrollpunkter og lenker for nedlasting](docs/images/portal-versjoner.png)

*Versjonsdialogen viser lagrede kontrollpunkter for demoprosjektet. Et prosjekt med tilkoblet spillkode kan også ha kildekode og spillfiler i kontrollpunktene.*

## Kom i gang

Portalen kjøres på macOS med Node.js 22 eller nyere. Git brukes til versjonshistorikk. Kodejobber krever en lokal Codex-installasjon med ChatGPT-innlogging og Rojo på serveren.

```sh
node ai/portal/server.mjs
```

Åpne `http://127.0.0.1:34873` på serveren. Ved førstegangsoppsett bruker administratoren den lokale nøkkelen i `ai/portal/.local/lan-access-key` med `/connect?key=…`. Under **Kontoer** kan administratoren hente hver deltakers engangslenke for oppsett.

- **Klienter på lokalnettet.** Sett `PORTAL_HOST` til serverens private IPv4-adresse. Klientene åpner adressen med port `34873` fra samme lokalnett og logger inn med egen portalkonto.
- **Lokal språkmodell.** Legg `classifier.json` i portalens lokale datamappe. Angi `enabled`, `provider` (`ollama` eller `openai` for et lokalt OpenAI-kompatibelt endepunkt), `endpoint` og `model`. Feltet `fallbackModel` er valgfritt.
- **Rojo.** Standardstien er `.tools/bin/rojo`. Bruk `PORTAL_ROJO` for å peke på en annen installasjon.

Kjør portaltestene fra rotmappen.

```sh
node --test ai/portal/test/*.test.mjs
```

## Hva ligger i dette repoet?

Dette er GitHub-repoet for verkstedet. Det inneholder portalens kildekode, tester, verktøy og skjermbilder til dokumentasjonen. Spillprosjektene har egne lokale arbeidsområder. Kontoer, tilgangsnøkler, samtaler, bygg og spillfiler lagres på serveren utenfor det offentlige repoet.
