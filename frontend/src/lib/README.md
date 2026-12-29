# src/lib

Pure helpers shared by pages, tests and build scripts. Each export is
documented with JSDoc.

## comicReads.js

The dated comic reads in the comics snapshot, for `/now`, the year page, the
Library Card and the prerender, so they all count, name and link a read alike.

```js
import { readsOf, readYears, yearReads } from './comicReads.js'

const reads = readsOf(body) // the body of /snapshot/comics.json
const [latest] = readYears(reads)
const { issues, books, series, byMonth, monthUnit } = yearReads(reads, latest)
```

- A snapshot written before `reads` existed gives `[]`, and `undatedCount`
  gives 0.
- Rows with a bad kind, date, title or number list are dropped.
- The build scripts load this file in plain Node: relative imports keep their
  `.js` extension, and it imports no JSON.
