# 1. Install

Phantom is one Docker container. It needs:

- a machine that runs Docker (a home server, a NAS, a spare PC; amd64 or arm64);
- a **Nightscout site of its own**, kept for bench testing. Phantom writes made-up glucose into it,
  so it must never be a site that holds a real person's data, or one a real person's loop reads;
- an **access token** for that Nightscout (below);
- a **password** for Phantom's page (strongly advised, and needed for some features).

The image is `ghcr.io/infusionset/phantom:latest`. It is rebuilt from the `main` branch on every
change.

## The Nightscout token

Phantom talks to Nightscout through its API v3, which takes an access token, not the
`API_SECRET`. You make the token in Nightscout's **Admin Tools** (the menu at the top right of the
Nightscout page, then Admin Tools; you need to be signed in with the `API_SECRET`).

1. Under **Roles**, press **Add new Role**. Name it `phantom` and give it the permissions below,
   separated by commas.
2. Under **Subjects**, press **Add new Subject**. Name it `phantom` and give it the `phantom`
   role. Save.
3. The subject now has an **access token** (a name, a dash and 16 letters and digits). Copy it.
   That is `NIGHTSCOUT_TOKEN`.

| Permission | What Phantom does with it | Needed |
| --- | --- | --- |
| `api:entries:create` | Sends the sensor's glucose readings | Yes |
| `api:treatments:create` | Tells the loop things: carbs it was told about, temp targets, loop modes (as plain records) | Yes |
| `*:*:read` | Reads what the loop did (its insulin, its reports), the profile, the settings | Yes |
| `api:entries:delete` | Removes the made-up history again if you [fill it in](first-start.md#a-fresh-nightscout-has-no-past) and change your mind | Only for that |
| `api:settings:create`, `api:settings:update`, `api:settings:admin` | Pairing with AndroidAPS and sending it signed commands ([AndroidAPS](androidaps.md)) | Only for pairing |

Nightscout's built-in roles do not fit: none of them may create glucose entries. On a Nightscout
kept only for the bench, the `admin` role is the simple choice: it covers everything above.

Under [Connect](connect.md), Phantom shows which of these the token turned out to have.

## Docker

```sh
docker run -d --name phantom \
  -p 8080:8080 \
  -e NIGHTSCOUT_URL=https://your-nightscout.example.com \
  -e NIGHTSCOUT_TOKEN=your-token \
  -e PHANTOM_PASSWORD=a-password-of-your-own \
  -e TZ=Europe/London \
  -v /path/to/phantom-config:/config \
  ghcr.io/infusionset/phantom:latest
```

Then open `http://<that machine>:8080` in a browser.

- `/config` keeps the patient, the settings and the AndroidAPS pairing. Mount a folder there, or
  the patient starts over every time the container is replaced.
- The container runs as user 1000 (group 1000). The folder must be writable by that user, or add
  `--user <uid>:<gid>` for one that can write it.

## Docker Compose

The repository has a [`docker-compose.yml`](../../docker-compose.yml). Next to it, copy
[`.env.example`](../../.env.example) to `.env` and fill it in (the Nightscout address, the token,
your time zone, the port, and the user and group that should own `./config`). Add
`PHANTOM_PASSWORD=` with a password of your own. Then:

```sh
docker compose up -d
```

## Unraid

The repository has an Unraid template, [`unraid/phantom.xml`](../../unraid/phantom.xml). To use it:

1. Put the template where Unraid looks for your own templates. From Unraid's terminal:

   ```sh
   wget -O /boot/config/plugins/dockerMan/templates-user/my-Phantom.xml \
     https://raw.githubusercontent.com/InfusionSet/Phantom/main/unraid/phantom.xml
   ```

2. In the **Docker** tab, press **Add Container** and pick **Phantom** under **Template**.
3. Fill in the fields:

   | Field | What to put |
   | --- | --- |
   | Web UI port | The port on your server, for example `8091`. Phantom listens on 8080 inside. |
   | Config folder | Where Phantom keeps its state. The default, `/mnt/user/appdata/phantom`, is fine. |
   | Nightscout URL | Your bench Nightscout, for example `https://your-nightscout.example.com`. |
   | Nightscout token | The token from above. |
   | Password | A password for Phantom's page. |

4. Press **Apply**. The template runs the container as Unraid's usual `nobody:users` (99:100) and
   passes Unraid's time zone in.

Phantom's icon in the Docker tab then has a **WebUI** entry that opens the page.

## The settings

All of Phantom's set-up is in environment variables. The [README](../../README.md#settings) lists
them all; the ones that matter:

| Variable | What it is |
| --- | --- |
| `NIGHTSCOUT_URL` | Your bench Nightscout. Without it Phantom runs on its own: the patient lives, but nothing is uploaded and no loop can see it. |
| `NIGHTSCOUT_TOKEN` | The access token. Phantom will not start with a URL and no token. |
| `PHANTOM_PASSWORD` | Locks the page and the API. Without it, anyone who can reach the port can use them, and Phantom refuses to fill in Nightscout's history or ask AndroidAPS to deliver insulin. See [Safety gates](safety.md). |
| `TZ` | The patient's time zone, for example `Europe/London`. The patient's day (its dawn rise, its resistant hours) follows it. |

Phantom refuses to start, and says why in its log, if a setting is wrong: a URL that is not one, a
URL with no token, an unknown time zone, or `NIGHTSCOUT_API_SECRET` (which API v3 does not take).

## Updating

Pull the new image and recreate the container:

- Docker: `docker pull ghcr.io/infusionset/phantom:latest`, then remove and run the container
  again with the same settings.
- Compose: `docker compose pull && docker compose up -d`.
- Unraid: in the Docker tab, **Check for Updates**, then **apply update** on Phantom.

The patient, its settings and the AndroidAPS pairing are in `/config` and survive an update.

Next: [First start](first-start.md).
