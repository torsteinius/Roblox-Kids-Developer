# Fjordly Family verksted

Fjordly Family verksted er en lokal portal for Roblox-prosjekter, ideer, Git-versjoner og nedlasting av Rojo-bygg.

Krever macOS og Node.js 22 eller nyere. Start med `node ai/portal/server.mjs` og åpne `http://127.0.0.1:34873`. Portalens lokale tilgangsnøkkel opprettes i `ai/portal/.local/lan-access-key`. Bruk nøkkelen med `/connect?key=…` for førstegangsoppsett på egen maskin. Under **Kontoer** finnes engangslenkene for de separate portalbrukerne.

Kodearbeideren krever en lokal Codex-installasjon med ChatGPT-innlogging. Oppgi Rojo-programmet med `PORTAL_ROJO` om det ligger utenfor standardstien `.tools/bin/rojo`. Nye spill opprettes under `projects/` og versjoneres lokalt. Denne kodesjekken inneholder ingen ferdige spillverdener.

Kjør automatiserte tester med `node --test ai/portal/test/*.test.mjs`.
