---
type: design
status: planned
kind: UI / UX (3D scene, public page)
mode: gated
---

# 3D bedroom interactivity (epic #820, spike #821)

Decisions from spike #821's desk research. The phone frame-rate check is story 1, per the
planning call on 2026-12-10 (prototypes become the epic's first build story). Line
numbers are from `main` at `ef17ed80`. The 3D rules live in
`frontend/src/components/shelf3d/README.md` and `docs/design-system.md:629-712`; parent
docs are `2026-12-05-shelf3d-cozy-room-design.md` and
`2026-12-07-shelf3d-room-text-twin-design.md`.

## What exists

- Every prop is code-built (no model files). The lamp (`room/buildProps.js:467-560`) has a
  fixed PointLight and no pick target. The CRT screen picks the playing game
  (`CrtScreen.jsx:351`). The N64 (`room/buildN64.js`) only zooms (`?at=n64`).
- The canvas is `role="img"`; keyboard and screen readers reach everything through the
  rail (`RoomRail.jsx`), `RoomFacts.jsx`, `RoomStrip.jsx`, the list and the sheet. "The
  canvas is never the only way in" (`design-system.md:712`).
- A new interactive prop needs a hit proxy, `PROP_IDS`/`PROP_VIEWS` if it zooms, a rail
  entry, a facts row if it shows state; `targets.test.js:114,130,233` and
  `hitProxies.test.js:17-22` pin the current set on purpose.
- Lights: hemisphere, one shadowed sun, fill, lamp and TV PointLights, a key SpotLight at
  intensity 0. Three skips invisible lights when counting, so **toggling `visible`
  recompiles shaders; changing `intensity` does not** (the key light already uses this).
- Theme sets the scene: dark = dusk, light = afternoon (`room/lighting.js:9-54`). Quality
  tiers step down under 45 fps; reduced motion stops the ticker.
- Snapshot: a game is "playing" when `status` is `active`; `platform` is one string
  (`'Nintendo 64'` exact). No platform family, no weather in any public snapshot.
  Comics are in `/snapshot/comics.json` with covers.
- No audio anywhere on the site. Public prefs persist under `shelf.public.*`
  (`readShelfPref`/`writeShelfPref`, `lib/shelf.js`).

## Decisions

### D1. The lamp switches the lamp, not the site theme

Click the lamp (new hit proxy) or press "Lamp" in the rail (`aria-pressed`) to turn the
lamp's light and shade glow on and off by intensity. Persisted as
`shelf.public.room.lamp`. It does not change the site theme: a prop that repaints every
page would surprise, and in the light theme the lamp is already off (`lampI` 0), so there
the switch lights it. My call; overridable.

### D2. The CRT shows Daily when nothing is playing; the N64 filters

- CRT: with an `active` game, unchanged. With none, the screen shows the Daily card
  instead of colour bars and a click opens `/daily`; the rail's "Now playing" note says
  "Nothing on; today's Daily" with the link.
- N64: the zoom stays. Zoomed on the console, the rail offers "Show N64 games", which sets
  the existing `platform` filter (`'Nintendo 64'`). A "retro" or "Nintendo" family filter
  is out: the data has no family field.

### D3. Time of day from the visitor's clock, with an override, light count fixed

Four presets (morning, golden hour, dusk, night) chosen from the visitor's local hour,
with a rail control "Light: Auto / Morning / Golden / Dusk / Night" persisted as
`shelf.public.room.light`. Denver weather is out: it is admin-only and the room adds no
backend. Presets change only the sun's direction, colour and intensity, the window sky and
the ambient; theme keeps setting the palette and materials. The light count never changes.
Reduced motion: presets switch without a transition. Needs a design-system amendment to
the "dark = dusk, light = afternoon" rule. Ships only if story 1 shows the phone holds
≥ 45 fps on the medium tier with the sun moved (the cozy-room doc's hard gate).

### D4. Foley and the comics corner are deferred

Foley adds the site's first audio, a gesture gate, a mute preference and an a11y review
for a small gain. The comics corner adds props, a twin and chunk weight, and the cozy-room
doc already deferred comics on the bookcase (#721). Both are filed `deferred`.

## Stories (sub-issues of #820, in build order)

1. **3D bedroom: prototype time-of-day light on a phone** (prototype; `needs-joey` for the
   phone run) — a throwaway branch with the four presets; draw calls, triangles and fps on
   Joey's phone at medium for each; screenshots both themes × four presets. Decides
   whether story 4 ships and records the chunk size.
2. **3D bedroom: lamp switch** — proxy, rail button, persisted pref, intensity-only toggle;
   the pinned prop sets updated on purpose; e2e keyboard path. Changelog entry.
3. **3D bedroom: CRT Daily fallback and N64 filter** — D2, with the rail text. Changelog
   entry.
4. **3D bedroom: time-of-day lighting** — presets, rail control, design-system amendment.
   Changelog entry. Waits on 1.
5. **3D bedroom: synthesized foley** (`deferred`).
6. **3D bedroom: comics corner** (`deferred`).

## Ship notes

No backend, no migration. Public page: no new route, so no `render.yaml` or analytics
change. No visual baseline exists for `/shelf/3d`; e2e runs in the `3d` shard.

## Smoke check

None changes (no new route or public field).
