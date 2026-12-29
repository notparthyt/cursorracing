# Traffic simulation

The deterministic lane simulator in this directory and the route timing rules in `src/lib/free-roam/street-event-rules.ts` are ported from LibreCorsa commit `99bcadb40aca068b91a5cbe5d64cdaca2f125643` (26 December 2026). They are distributed under the repository's AGPL-3.0 license. `play.ts`, LibreCorsa map assets and room transport adapters are not included. CursorRacing builds a local TownBig lane graph in `src/lib/free-roam/town-traffic.ts`, derives speed traps and sprints from its own TownBig road data, and renders traffic in its own scene.
