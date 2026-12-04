# Phantom

A simulated type-1 diabetic patient, for bench-testing open-source automated insulin delivery
(AndroidAPS first, later Loop and Trio) without a person on the other end.

Phantom runs as one Docker container with a small web page. It talks to the loop through
[Nightscout](https://nightscout.github.io/): Phantom uploads simulated CGM readings, the loop
(set to use Nightscout as its BG source) reacts, and Phantom reads back what the loop did and
applies it to the simulated body. From the web page, or its REST API, you add meals, exercise,
stress, illness, site problems and other disturbances, including carbs the loop never hears about.

> **Bench testing only.** Phantom is not a medical device. Never use it, or anything it shows, to
> make treatment decisions for a person, and never point a loop that doses a real person at a
> Nightscout site that Phantom writes to.

**Status:** early. The patient model, the container, the web page, the REST API ([docs/api.md](docs/api.md)),
the Nightscout link and AndroidAPS client control are in place, and it has run against a bench Nightscout. It has
not yet paired with a real AndroidAPS.

## Run it

You need a Nightscout site you control and an access token for it. In Nightscout's Admin Tools:

1. Add a role `phantom` with the permissions `api:entries:create`, `api:treatments:create` and
   `*:*:read` (Nightscout's built-in roles can't create CGM entries).
2. Add a subject `phantom` with that role, and copy its access token.

Phantom uses Nightscout's API v3, which does not accept `API_SECRET`.

### Docker

```sh
docker run -d --name phantom \
  -p 8080:8080 \
  -e NIGHTSCOUT_URL=https://your-nightscout.example.com \
  -e NIGHTSCOUT_TOKEN=your-token \
  -e TZ=Europe/London \
  -v /path/to/phantom-config:/config \
  ghcr.io/infusionset/phantom:latest
```

Then open `http://<that machine>:8080`.

### Docker Compose

Copy [`.env.example`](.env.example) to `.env`, fill it in, then:

```sh
docker compose up -d
```

### Unraid

In Unraid's Docker tab, add a container from the template URL
`https://raw.githubusercontent.com/InfusionSet/Phantom/main/unraid/phantom.xml`, fill in your
Nightscout URL and token, and apply. State goes to `/mnt/user/appdata/phantom`. Unraid passes its
own time zone to the container.

### Settings

| Variable                | Default   | What it is                                                                   |
| ----------------------- | --------- | ---------------------------------------------------------------------------- |
| `NIGHTSCOUT_URL`        | (none)    | Your Nightscout site. Without it Phantom runs on its own and uploads nothing. |
| `NIGHTSCOUT_TOKEN`      | (none)    | A Nightscout access token. Required with `NIGHTSCOUT_URL`.                 |
| `PHANTOM_PASSWORD`      | (none)    | Locks the web page and the API. Without it anyone who reaches the port can use them, and commands that make AndroidAPS deliver insulin stay off. |
| `TZ`                    | `UTC`     | The patient's time zone, e.g. `Europe/London`.                               |
| `PORT`                  | `8080`    | Port for the web page and REST API inside the container.                     |
| `DATA_DIR`              | `/config` | Where state is kept. Mount a volume here.                                    |

The container runs as a non-root user (uid 1000 by default; the Unraid template uses 99:100).
The `/config` folder must be writable by that user.

## Commands into AndroidAPS

Phantom can tell AndroidAPS things the patient did (carbs, a temp target, a loop mode, a therapy
event) in one of two ways:

- **As Nightscout records.** AndroidAPS takes them only when its "allow client control" switch is
  off and the matching "accept … from Nightscout" switch is on.
- **Signed, through AndroidAPS's own client control**, the way its AAPSClient app does. On the
  AndroidAPS phone: Authorized clients, add a client, pick a role (Caregiver for a bench) and the
  PIN method, then type the PIN on Phantom's page within 2 minutes. Paired, Phantom can also have
  AndroidAPS deliver a bolus or set a temp basal.

Commands that make AndroidAPS deliver insulin need `PHANTOM_PASSWORD` set and delivery armed for a
time (a button on the page, or `POST /api/aaps/control/arm`). Use a bench phone with the virtual
pump: Phantom is a test tool and its patient is not a person.

How the protocol works is in [docs/aaps-client-control.md](docs/aaps-client-control.md); the
routes are in [docs/api.md](docs/api.md#androidaps).

## Docs

| Doc | What it is |
| --- | --- |
| [docs/api.md](docs/api.md) | The REST API: everything the page does, for scripts |
| [docs/model.md](docs/model.md) | The patient model: equations, parameters and their sources, the body's own variability, the sensor, and what an implementation is checked against |
| [docs/aaps-client-control.md](docs/aaps-client-control.md) | AndroidAPS's client-control protocol, as Phantom implements it, and what is not yet confirmed |
| [docs/design.md](docs/design.md) | The design Phantom was built from: the Nightscout link, the two ways into AndroidAPS, the engine, storage, tests, milestones |
| [docs/research/](docs/research/README.md) | The reading notes behind the model and the protocol, and the reference implementation's saved outputs |
| [research/reference-model/](research/reference-model/README.md) | The Python reference model the spec was worked out with, and the script that writes the golden vectors (research tooling, not part of the app) |

## Develop

Node 26 (see [`.nvmrc`](.nvmrc)) with npm workspaces:

| Package           | What it is                                                                      |
| ----------------- | ------------------------------------------------------------------------------- |
| `packages/model`  | The patient: physiology, the body's own variability (drift and disturbances), the sensor, the seeded random generator. Pure TypeScript: no clock, no network, no files. |
| `packages/clientcontrol` | Our own implementation of AndroidAPS's client-control protocol (pairing by PIN, signed commands), on Node's built-in crypto. See [docs/aaps-client-control.md](docs/aaps-client-control.md). |
| `packages/server` | Fastify server: Nightscout client, scheduler, REST API, storage under `/config`. |
| `packages/web`    | The web page (Vite, plain TypeScript, uPlot chart).                             |
| `packages/cli`    | `phantom-sim`: run a patient script with no server and write the run as CSV.    |

```sh
npm ci
npm run check        # lint, format check, typecheck, tests, build
npm run dev:server   # API on :8080 (set DATA_DIR to a local folder)
npm run dev:web      # web page on Vite's port, proxying /api to :8080
npx tsx packages/server/test/fake-nightscout-server.ts   # a fake Nightscout on :1337 to try Phantom against
docker build -t phantom .
```

The model is checked against golden vectors in `packages/model/test/vectors/`: numbers from the
research model the spec was written with ([research/reference-model/](research/reference-model/README.md)), to 0.5 mg/dL (in practice they agree far closer) and
exactly for the random streams and the sensor readings.

To run a patient by itself, minute by minute:

```sh
npm run build
node packages/cli/dist/main.js --example > day.json   # a day with meals, boluses and a stress hour
node packages/cli/dist/main.js day.json --out day.csv  # plasma, interstitial, sensor, modifiers
```

GitHub Actions runs the same checks and a container smoke test on every pull request, and
publishes `ghcr.io/infusionset/phantom` (amd64 and arm64) from `main`.

## Licence

MIT. See [LICENSE](LICENSE). Phantom contains no code copied from other projects.
