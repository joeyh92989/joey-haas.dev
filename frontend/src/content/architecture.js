/**
 * The Colophon's architecture diagram: its words, in one place. Every line
 * restates something the README, CLAUDE.md or the "How My Shelf works" post
 * already says. The numbers match the badges drawn on the edges. A step with
 * `see` links to the page that says more; the label names the destination.
 */
export const architecture = {
  label:
    'Architecture. A nightly GitHub Actions job wakes the API and redeploys the static site when the data has changed. The API reads and writes Postgres on Neon. The static site holds a build-time snapshot of the API’s public output, and shelf pages read the API after painting it.',
  caption:
    'The five parts and how they connect. The numbers on the drawing match the list.',
  steps: [
    {
      text: 'The nightly job wakes the API and refreshes comics and the physical release catalog.',
      see: { to: '/shelf/how#stop-7', label: 'Rebuilds itself every night' },
    },
    {
      text: 'It then compares the API’s public output with the snapshot already deployed, and redeploys the static site only when something changed.',
    },
    { text: 'The API reads and writes Postgres on Neon.' },
    {
      text: 'Shelf and stats pages paint the snapshot first, then read the API once it is awake.',
      see: { to: '/stats', label: 'the site’s figures' },
    },
    {
      text: 'The static site’s build fetches the API’s public output and writes it into the snapshot.',
      see: {
        to: '/shelf/how#stop-8',
        label: 'Keeps the private parts private',
      },
    },
  ],
}
