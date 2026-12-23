# features/closet-sandbox

The public pieces of `/shelf/closet` (`pages/ClosetSandbox.jsx`, #1299). Every word comes from
`content/closetSandbox.js` and every value from `lib/sandbox.js`; no rule number is written here. Nothing
imports the admin closet components, `lib/api.js` or `lib/closet*.js`.

| File | What it is |
|---|---|
| `DayControls.jsx` | Morning, afternoon, occasion and bike; docks to the bottom edge at 900px and under |
| `TempStepper.jsx` | One temperature, a step at a time |
| `ResultCard.jsx` | The picked outfit large, with the second and third choices |
| `Wardrobe.jsx` | Every piece by slot, with the target and any loosened rule |
| `PieceCard.jsx` | One piece and its state mark |
| `GarmentTile.jsx` | The garment drawings, by piece id |
| `sandboxClasses.js` | The page's utility classes |
