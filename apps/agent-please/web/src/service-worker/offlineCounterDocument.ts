import type { CounterProjection } from '../routes/_components/counterPersistence.js';

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderOfflineCounterDocument(
  projection: CounterProjection
): string {
  const counter = projection.counter + projection.pendingCount;
  const pendingNote =
    projection.pendingCount > 0
      ? `<p class="pending">${projection.pendingCount} increment${
          projection.pendingCount === 1 ? '' : 's'
        } saved on this device and waiting to sync.</p>`
      : '<p class="pending">This counter is saved on this device.</p>';
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="theme-color" content="#0F4C4A" />
    <title>Agent Please · Offline</title>
    <style>
      :root {
        color-scheme: light dark;
        font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      }
      body {
        min-height: 100vh;
        margin: 0;
        display: grid;
        place-items: center;
        background: #faf7f0;
        color: #17211f;
      }
      main {
        max-width: 28rem;
        padding: 2rem;
        text-align: center;
      }
      h1 {
        font-size: 1.75rem;
        margin-bottom: 0.75rem;
      }
      p {
        color: #5a6561;
        line-height: 1.6;
      }
      .counter {
        margin: 1.5rem 0;
        font-size: clamp(4rem, 20vw, 7rem);
        font-weight: 800;
        line-height: 1;
        letter-spacing: -0.08em;
      }
      .pending {
        font-size: 0.9375rem;
      }
      a {
        display: inline-block;
        margin-top: 1rem;
        padding: 0.75rem 1.25rem;
        border-radius: 999px;
        background: #0f4c4a;
        color: #fff;
        text-decoration: none;
        font-weight: 600;
      }
      @media (prefers-color-scheme: dark) {
        body {
          background: #101715;
          color: #edf3ed;
        }
        p {
          color: #a8b4ad;
        }
        a {
          background: #8ad8b4;
          color: #0c2421;
        }
      }
    </style>
  </head>
  <body>
    <main>
      <h1>You’re offline</h1>
      <p>Showing the counter saved for ${escapeHtml(
        projection.user.displayName
      )} on this device.</p>
      <p class="counter" aria-live="polite" aria-atomic="true">${counter}</p>
      ${pendingNote}
      <a href="/">Try again</a>
    </main>
  </body>
</html>`;
}