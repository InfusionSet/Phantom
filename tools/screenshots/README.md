# Screenshots for the user guide

`capture.ts` takes the phone-sized pictures in [`docs/guide/img/`](../../docs/guide/img/) from a
running Phantom, so they can be taken again whenever the page changes. It is a separate little
package, not part of the app, and it is not built or tested by CI.

## What it does

- Opens the page in Chrome at the size of a phone: 390 × 844, three pixels to the point (pictures
  are 1170 × 2532), touch, light theme (or dark with `--scheme dark`).
- Visits each area and state listed in `SHOTS` at the top of `capture.ts`, and saves one PNG per
  shot.
- **Changes nothing.** Every API request other than a read is blocked, except a login a person
  types. Forms are opened to be photographed and closed by the script, never by pressing one of
  their buttons. States that need something done first (filling in history, a disturbance in
  progress) are made on a local Phantom against a test Nightscout, not on a real one.
- **Never types a password.** When the page asks for one, the Chrome window waits (15 minutes by
  default) for a person to type it. The session (a cookie, not the password) is then kept in
  `.auth/`, so runs within 30 days need no login. `.auth/` is gitignored: never commit it.
- **Hides private details** before every shot:
  - the Nightscout address, read from the page itself;
  - the address the page was opened at;
  - every private network address (the 10, 172.16 to 172.31 and 192.168 ranges), shown as `192.0.2.10`;
  - any string in `mask.local.json` (gitignored) or given with `--mask`, such as the time zone
    shown under Connect › This Phantom, if it says where you live. The longest string is
    replaced first, so a whole address goes before any part of it.

  A shot whose page still holds one of them is not saved, and the run stops.

You still **look at every picture** before committing it.

## Running it

It needs Google Chrome installed (it drives the installed Chrome, so nothing large is downloaded)
and Node 18 or newer. It pins Playwright 1.61, the last version that runs on Node 18.

```sh
cd tools/screenshots
npm install
npx tsx capture.ts --url http://<phantom host>:<port>
```

Options:

| Option | What it does |
| --- | --- |
| `--url` | The Phantom page. Required. |
| `--out <dir>` | Where to save. Default `docs/guide/img/`. |
| `--only a,b,c` | Only these shots (names from `--list`, plus `login`). |
| `--list` | Lists the shots' names. |
| `--scheme dark` | The dark theme; files get a `-dark` suffix. |
| `--headless` | No window. Only for a Phantom without a password, or with a saved session. |
| `--mask real=shown` | Another string to hide (repeatable). |
| `--mask-file <file>` | Default `mask.local.json` here. |
| `--browser chromium` | Playwright's own Chromium instead of the installed Chrome (`npx playwright-core install chromium` first). |
| `--login-wait <minutes>` | How long to wait for a login. Default 15. |
| `--timezone <zone>` | The time zone the page shows times in, e.g. `Europe/London`: the patient's `TZ`, when it differs from this computer's. |

`mask.local.json` maps each private string to what to show instead:

```json
{
  "my-nightscout.example.org": "your-nightscout.example.com",
  "my-phone-name": "bench phone",
  "Pacific/Auckland": "Europe/London"
}
```

## The local pictures

Filling in a fresh Nightscout's history can only be shown by doing it, so its four pictures come
from a local Phantom with the repo's fake Nightscout (`packages/server/test/fake-nightscout-server.ts`,
see the [README](../../README.md#develop)), run with a password, and are saved under their own
names:

| Picture | Taken as | When |
| --- | --- | --- |
| `seed-offer.png` | `watch-seed-offer` | On a fresh fake Nightscout |
| `seed-ask.png` | `connect-history-ask` | The same |
| `seed-progress.png` | `watch-seed-offer` | While filling in runs (start it with `POST /api/nightscout/seed`) |
| `seed-done.png` | `connect-history` | After it finished |
