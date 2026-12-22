# BackOfFridge

A small self-hosted inventory tracker: log what you buy, where you stored it, when it
expires, and when you throw it out. Built as a plain web app (no app-store install)
so it works from any browser — iPhone Safari, a PC, or the Supernote's browser when
it's on wifi.

## Stack

- **Backend:** Node.js + Express + SQLite (`better-sqlite3`) — one process, one file
  database, low resource use. No build step.
- **Frontend:** static HTML/CSS/vanilla JS served by the same server. No framework,
  no bundler — keeps it working in older/limited browsers like Supernote's.
- **Auth:** real per-person accounts (username + password), not a shared secret.
  Logging in sets an httpOnly session cookie; the browser sends it automatically
  on every request.
- **Households:** one deployment serves several households, each seeing only
  its own items, history, locations and tags. Everyone in a household sees and
  edits the same data. See "Households, signup and the admin account" below.

## Data model

Everything is an `item`: `name`, `category` (`perishable` / `nonperishable`),
`location` (free text — "fridge", "chest freezer", "pantry shelf 2", ...), `quantity`,
`unit`, `purchase_date`, `expiration_date`, `status` (`active` / `consumed` /
`thrown_out`), `thrown_out_date`, `notes`. The same table already covers non-perishable
items — just set `category: "nonperishable"` and leave `expiration_date` blank.

Two more fields support low-stock tracking: `tracking_mode` (`count` — the
default, uses `quantity` — or `fill_level`, for things like a bin of dog food
or a milk jug where a discrete count doesn't really apply) and `fill_percent`
(0-100, set via a slider in the UI when `tracking_mode` is `fill_level`).
`low_stock_threshold` marks when an item should be flagged as running low —
interpreted as a quantity for `count` items or a percentage for `fill_level`
items (fill-level items default to 25% if no threshold is set; count items
have no default, since a sensible number varies too much by unit to guess).

Every purchase, consume, throw-out, edit, undo, and delete is also recorded
in `item_events` (item id/name, event type, a JSON detail blob, timestamp) —
an actual queryable history, distinct from the human-readable log file below
and from the single-slot undo memory. See `GET /api/items/:id/history`. One
exception: a PATCH that only changes `purchase_date`/`expiration_date` (the
"Edit dates" button — for correcting a date mistake, not a consumption
event) is left out of `item_events` since it isn't a usage pattern worth
tracking, though it's still written to the plain text log below.

Each `item_events` row also records the `username` of whoever did it, so
"who reduced this already" is answerable in the history rather than
everyone editing blind. `users` (username, bcrypt password hash) and
`sessions` (opaque token, expiry) back the login system — hand-rolled
rather than a session-store library, matching this project's preference
for small, direct dependencies.

## Running it

### Prerequisites

You need either Node.js (which includes `npm`) or Docker — not both. Pick whichever
path below you plan to use.

**Installing Node.js + npm:**

- **macOS:** `brew install node` (install [Homebrew](https://brew.sh) first if you
  don't have it), or download the installer from
  [nodejs.org](https://nodejs.org/) (choose the LTS version).
- **Windows:** download the LTS installer from [nodejs.org](https://nodejs.org/) and
  run it — npm is included automatically. Or, if you use
  [winget](https://learn.microsoft.com/windows/package-manager/winget/):
  `winget install OpenJS.NodeJS.LTS`.

  If `node -v` works afterward but `npm -v` fails with
  `File ... npm.ps1 cannot be loaded because running scripts is disabled on this
  system`, PowerShell's execution policy is blocking it (npm itself is fine).
  Fix it by opening PowerShell **as Administrator** and running:
  ```powershell
  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
  ```
  Confirm with `Y`, then close that window and try `npm -v` again in a normal
  PowerShell window.
- **Linux (Debian/Ubuntu):** the version in `apt` is often old, so use NodeSource:
  ```bash
  curl -fsSL https://deb.nodesource.com/setup_lts.x | sudo -E bash -
  sudo apt install -y nodejs
  ```
- **macOS/Linux via nvm** (lets you manage multiple Node versions — requires
  `bash`, so this is not for Windows/PowerShell; Windows users should use the
  installer or `winget` option above, or [nvm-windows](https://github.com/coreybutler/nvm-windows)
  if you specifically want an nvm-style tool):
  ```bash
  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.1/install.sh | bash
  nvm install --lts
  ```

Verify it worked:

```bash
node -v
npm -v
```

**Installing Docker** (if you'd rather skip Node/npm entirely — the container builds
the app itself): install [Docker Desktop](https://www.docker.com/products/docker-desktop/)
(macOS/Windows) or, on Linux, follow the
[official install guide](https://docs.docker.com/engine/install/) for your
distribution. Verify with `docker --version` and `docker compose version`.

### Local (no Docker)

```bash
cd server
npm install
npm start
```

Visit `http://localhost:3000` — it redirects to `login.html` since nobody's
signed up yet. Sign up there to create the first account.

### Docker (recommended for the home server)

No Node.js/npm needed on the host for this path — Docker builds it inside the image.

```bash
cp .env.example .env
docker compose up -d --build
```

Visit `http://localhost:3000` and sign up to create the first account. Data
persists in `./data/inventory.db` on the host, so container rebuilds/restarts
don't lose anything.

This same image runs unmodified on a cloud host (Fly.io, Render, a VPS, etc.) — point
it at that platform's persistent volume for `DB_PATH` instead of a local bind mount.

### Backing up before pulling an update

Worth doing before any `git pull` + `docker compose up --build`, since new
code can change the database schema on startup (see "Schema versions and
migrations" below). Backing up first costs nothing and means a bad upgrade
is always recoverable. `./restart.sh` does this automatically, as part of
updating (see "Updating without interrupting anyone" below): it copies
`data/` into `data-backups/<timestamp>` while the server is stopped and
keeps the last 20. Each backup gets a `SCHEMA_VERSION` file holding the
database's schema version at the time (`unversioned` for a database from
before versioning existed):

```bash
./restart.sh          # check, pull, build if there's new code, back up, restart
./restart.sh --build  # same, but always rebuild
./restart.sh --force  # don't ask when someone is online
```

Or do it by hand:

```bash
cd ~/apps/BackOfFridge   # or wherever you cloned it
docker compose stop
cp -r data data-backup-$(date +%Y%m%d-%H%M%S)
docker compose start
```

The `stop`/`start` around the copy matters: the database runs in WAL mode,
so a copy taken while the app is running could miss very recent writes that
are still sitting in `inventory.db-wal` rather than the main file — copying
the whole (stopped) `data` folder avoids that. To restore, stop the
container, swap `data` for the backed-up folder, and start it again.

### Updating without interrupting anyone

`./restart.sh` is the normal update loop. In order, it:

1. **Checks who's using the app** (`scripts/activity.js` in the running
   server). If anyone has had the app open in the last 2 minutes, it names
   them and asks before going on. With no terminal to ask in, it stops;
   `--force` skips the question.
2. **Pulls and builds** the new version while the old server keeps
   running.
3. **Stops the server, backs up `data/`, and starts the new version.** That
   part is the only downtime, usually a few seconds.

To check activity yourself at any time:

```bash
docker compose exec backoffridge node scripts/activity.js
```

```
Online now (active in the last 2 minutes): sam (40 s ago)
Last activity:
  sam   40 s ago     (2026-11-05 14:02 UTC)
  root  3 h ago      (2026-11-05 11:10 UTC)
```

The admin page shows the same under "Who's online". Every signed-in request
counts as activity. An open page also sends a small heartbeat every 60 s
while it's visible on screen, so an app that's open but idle still shows
up. A locked phone stops sending it. The times are kept in
`data/activity.json` (usernames and times only).

**What people see during an update.** Just before stopping the server,
`restart.sh` creates `data/MAINTENANCE`, which makes the server answer API
calls with "being updated". Any open page that can't reach the server shows
*"Server is being updated. Expected back in about a minute."* with a timer,
and checks back every 5 seconds. When the server is back, the page reloads
itself to get the new version. If someone was in the middle of an entry,
nothing is lost: the form stays as it was, they're told to save it again,
and the page doesn't reload under them. The app never resends a change by
itself, since that could save it twice. Opening the site fresh while the
server is down still shows Cloudflare's own error page.

### Schema versions and migrations

Schema changes are numbered migrations in `server/src/migrations/`. The
database records the ones it has had in a `schema_migrations` table
(`version`, `name`, `applied_at`). At startup the server applies any it
hasn't had yet, in order, each in its own transaction: a migration that fails
partway rolls back completely, leaving the database at the previous version.
The startup log says which version the database is at:

```bash
docker compose logs backoffridge | grep -i "schema"
```

Migration 001 is the schema as it was before versioning existed, so an
existing database just gets recorded as version 1 with nothing changed.

If the database is at a *newer* version than the code knows (e.g. after
rolling the code back), the server refuses to start and says so in the logs,
rather than run old code against a schema it doesn't understand. Deploy the
newer code again, or restore a backup whose `SCHEMA_VERSION` the code knows.

**Dry run before a schema upgrade.** `server/scripts/migrate-check.js`
applies the pending migrations to a *copy* of a database and reports what
changed: version before and after, row counts per table (and per household,
once households exist), whether every existing row came through unchanged,
and an integrity check. The file you point it at is never written to. To
check new code against your real data before restarting onto it:

```bash
cd ~/apps/BackOfFridge
git pull                      # the new code; the running container is unaffected
docker compose build          # build the new image without restarting
ls data-backups/              # pick the newest backup restart.sh made
docker compose run --rm --no-deps \
  -v "$PWD/data-backups:/backups:ro" \
  backoffridge node scripts/migrate-check.js /backups/<timestamp>/inventory.db
```

It ends with `RESULT: OK` (exit code 0) or `RESULT: PROBLEMS FOUND`. Add
`--keep` to keep the migrated copy for a closer look (it's inside the
throwaway container, so only useful when running outside Docker). If it
looks right, restart onto the new code with `./restart.sh --build` (`--build`
is needed because the pull already happened, so `restart.sh` would otherwise
see no new commits and skip the rebuild).

Without Docker, from `server/`: `node scripts/migrate-check.js <path/to/inventory.db>`.
`npm test` (in `server/`) runs the migration tests.

### Households, signup and the admin account

Each person belongs to one household. Signing up (at `login.html`) works
three ways, depending on the code entered:

- **A household's invite code** joins that household. Members find it on
  their Settings page, and can make a new one there (the old one stops
  working; nobody is removed). Settings is also where members rename their
  household.
- **A new-household code** starts a new household: the person names it and
  becomes its first member. Only the admin can issue these, and each works
  once.
- **No code** creates a *pending* account. It can log in but sees only a
  "waiting for approval" page until the admin approves it into a household
  (or rejects it). The admin page shows how many are waiting; each signup
  also writes a `SIGNUP PENDING` line to the log.

**The admin** issues new-household codes, handles pending accounts, and
moves or removes household members, on `admin.html`. Households are only
ever created by someone signing up with a new-household code (they name
it) or by the admin approving a pending account into a new one. Moving or
removing a member replaces the invite code of the household they left, so
the old code can't be used to get back in; a removed member goes back to
waiting for approval. `users.html` (linked from the admin page as "All
users") lists every account with its household, or none, and its status.
From there the admin can move, remove or add someone to a household, or
**Block** them: a blocked account can't log in, and leaves its household.
Blocked accounts stay listed, and **Unblock** puts them back to waiting for
approval. Admin accounts can only be changed from the command line. It's a separate, dedicated login with no household of its
own, so it can't see anyone's items. It can only be created from the
server's command line; there's no web route that grants admin:

```bash
docker compose exec backoffridge node scripts/admin.js create <username>
```

That prints a generated password once. Other commands: `grant <username>`
(make an existing login an admin; it keeps its household),
`revoke <username>`, `reset-password <username>` (any login, e.g. someone who
forgot theirs; it also logs them out everywhere), and `list` (admins and
pending accounts).

Data from before households existed was moved into household #1, "Household
1"; any member can rename it from Settings.

### Passwords, the login timer and locking the front door

**Password rules** (`server/src/passwordPolicy.js`, one place): at least 10
characters, at most 72 (bcrypt ignores anything past 72 bytes). Spaces, dashes,
underscores, symbols, accents and emoji are all allowed, and **no special
characters or digits are required**: length is what makes a password hard to
guess, and composition rules mostly produce `Password1!`. A few random words
with spaces is a good password. Refused: common passwords (including
look-alikes like `p@ssw0rd!!`), keyboard or alphabet runs, all digits, a
password containing the username, too little variety, and leading or trailing
spaces. The hint text shown beside every password box comes from the server
(`GET /api/auth/password-policy`).

**Login timer** (`server/src/throttle.js`, counters in the `auth_throttle`
table so a restart doesn't reset them):

| What | Limit | Pause |
|---|---|---|
| Wrong password, one username from one address | 5 in 15 min | 15 min |
| Wrong password, any usernames from one address | 20 in 15 min | 15 min |
| Wrong invite codes (live check and signup) | 10 in 15 min | 15 min |
| Refused signups | 10 in 15 min | 15 min |
| Accounts created from one address | 15 per hour | 1 hour |
| Wrong "current password" when changing it | 5 in 15 min | 15 min |

A repeat pause within a day doubles (15, 30, then 60 minutes, the cap). While
paused, even the correct password is refused, so a script can't tell when it
guessed right. A successful login clears that username's count. After the 3rd
wrong password the login page says how many tries are left. A coarse backstop
caps any one address at 600 API requests a minute (`API_RATE_LIMIT_PER_MIN`).
The admin page's Security section lists who is paused and has an Unlock button.

**Which address?** Behind the Cloudflare Tunnel every request comes from the
tunnel container, so the visitor's address is read from `CF-Connecting-IP`,
believed only when the request itself came from a private address (the tunnel
or home wifi). Don't publish port 3000 directly to the internet.

**Existing accounts** are moved over without locking anyone out. At each
person's next login the password they just typed is checked against the new
rules. If it fails, they see a message offering to change it now (or "Not
now"), and a 30-day clock starts, once. After it, the app returns 401 with
`reason: password_change_required` until they set a new password, which the
login page asks for. An **admin** account with a weak password has no grace
period. `node scripts/admin.js list` shows each admin's password status, and
the admin page shows everyone's: ok, asked to change by a date, must change,
or not checked yet.

**Still to do outside the code** (Cloudflare dashboard, no deploy needed):
put Cloudflare Access (email one-time PIN) in front of the whole hostname, and
add a WAF rate-limiting rule on `/api/auth/*`. The in-app timer is the second
layer; these stop the traffic before it reaches the server.

### Barcode scanning

The camera button (bottom bar, or **Scan** in the purchase form) opens the phone's
own camera. The photo is uploaded and the barcode is read **on the server**
(`zxing-wasm`, bundled in `node_modules` - nothing is downloaded at run time), so
it works over plain HTTP and on any browser that can pick a photo. You can also
type a barcode into the form, or use a USB/Bluetooth barcode scanner, which types
the number and presses Enter.

Barcodes your household has bought before are filled in from your own data.
New ones are looked up on [Open Food Facts](https://world.openfoodfacts.org)
(free, no key), so the server needs outbound HTTPS to `world.openfoodfacts.org`.
Without it, scanning still works; you just type the name of a new product once.
`OFF_BASE_URL` overrides the lookup host (the tests use it).

**Items entered before you scanned them.** When Open Food Facts names a new
barcode ("Sparkling Water Melon Medley") and you've entered something
similar without a barcode ("Melon medley waterloon", maybe dictated), the
form asks *Same as your "Melon medley waterloon"?* Answering **Yes, use my
name** gives this barcode to every earlier item with that name. It also
fills the form with your name, location, unit and quantity from the latest
one, and scanning the barcode brings those back from then on. **No, it's
new** just hides the question. Matching compares words, so it allows for
word order, plurals and a misheard word. It only ever suggests: nothing is
renamed or linked unless you say yes.

Once linked, the barcode is how the app knows a product, whatever each
item was called. Items without one (never scanned, or nothing to scan,
like farmers-market fruit) are known by their name.

### Reaching it from your phone / Supernote away from home

The container only listens on the port you expose; it doesn't set up remote access.

**If you currently have a router port forwarded straight to this app: stop.**
A raw port-forward puts your home's public IP directly in front of internet
scanners with no TLS. It's fine for a quick local test, but not for anything
left running long-term. Close that port-forward once one of the options
below is working.

Options, cheapest first:
- **Tailscale / a WireGuard tunnel** on the home server — phone joins the same
  private network, hits it by hostname, no port forwarding, no public exposure
  at all. Best choice if only your own devices need access.
- **Cloudflare Tunnel** (recommended for letting family members reach it from
  their own devices) — see the dedicated section below. No open port, free
  HTTPS, and the outbound connection is initiated by your server, so there's
  nothing on your router for a scanner to find.
- Traditional port-forward + your own domain/TLS if you want it fully public —
  not recommended; the two options above get you the same reachability
  without exposing the port itself.

### Cloudflare Tunnel

Cloudflare's tunnel, automatic HTTPS, and DNS hosting are genuinely free. A
**stable, memorable hostname** on top of it (rather than one that changes
every time you restart) needs a domain you own — cheap (a few dollars a
year from any registrar), not literally $0. Two paths depending on whether
you want that now or just want to test tonight:

**Quick Tunnel — free, zero signup, right now, but the URL is ephemeral**
(changes every time you restart it, so it's for testing, not a bookmark):
```bash
docker run --rm -it cloudflare/cloudflared:latest tunnel --url http://host.docker.internal:3000
```
(replace `host.docker.internal` with your server's LAN IP if that hostname
doesn't resolve on your setup). It prints a random `https://something.trycloudflare.com`
URL — visit it, confirm the app loads over HTTPS from outside your network,
then stop it. This just proves the tunnel path works before committing to
the stable setup below.

**Named Tunnel — a stable hostname, needs a domain in your Cloudflare account:**
1. Get a domain (if you don't have one) from any registrar, then add it to a
   free Cloudflare account (Websites → Add a site) and switch the domain's
   nameservers to Cloudflare's, as their dashboard walks you through.
2. In the Cloudflare dashboard: Zero Trust → Networks → Tunnels → Create a
   tunnel. Name it (e.g. `backoffridge`), choose Docker as the connector
   type, and it gives you a `TUNNEL_TOKEN`.
3. Add that token to your `.env`, along with the profile flag that turns the
   `cloudflared` service on (it's skipped otherwise, so a plain
   `docker compose up` doesn't try to run a tunnel with no token):
   ```
   TUNNEL_TOKEN=the-token-from-the-dashboard
   COMPOSE_PROFILES=tunnel
   ```
4. Still in the tunnel's setup, add a **Public Hostname**: pick a subdomain
   (e.g. `pantry.yourdomain.com`), service type `HTTP`, and
   `backoffridge:3000` as the target (that's the app's Docker Compose
   service name, reachable by name on the shared Docker network — not
   `localhost`, since `cloudflared` runs in its own container).
5. `docker compose up -d --build` — the `cloudflared` service (already in
   `docker-compose.yml`, only runs if `TUNNEL_TOKEN` is set) connects out to
   Cloudflare automatically. Visit your chosen hostname from outside your
   network to confirm it works, then close the router port-forward for good.

## Logging

Every API request logs an `ACCESS` (or `ACCESS DENIED` for a bad/missing key)
line with the method, path, requester IP, and who made it, with their
household (`as alice (household 1)`), and purchases additionally log a
friendlier `PURCHASED "name" x<qty> <unit> -> <location>` line. Each line is
written both to stdout and to `app.log`. Under Docker, `docker-compose.yml`
sets `LOG_PATH=/data/app.log`, so it's in your `./data` bind mount right
next to `inventory.db` and survives rebuilds. (Before that setting, the file
lived inside the container and was lost on every rebuild.) The pages'
60-second heartbeat (`POST /api/ping`) isn't logged, so it doesn't drown
out real activity.

To watch it live: `docker compose logs -f` (handy to leave running in a
`screen` session on the server). To read the persisted file directly:
`tail -f ./data/app.log`.

## API (for future automation, e.g. a voice-logging skill)

Every route below except the `/api/auth/*` ones requires a valid session
cookie (i.e. you're logged in as a real user — see "Auth" above). Item,
location, tag, stats and household routes act on the logged-in user's own
household; it comes from the session, never from the request. They return
403 for a pending account (`reason: "pending"`) and for the admin account
(`reason: "admin"`), and 404 for another household's item ids, exactly as
for ids that don't exist.

| Method | Path | Purpose |
|---|---|---|
| POST | `/api/auth/signup` | Create an account. Body `{ username, password, code?, householdName? }` (password 6+ chars). With a household invite code: joins it. With a new-household code: creates a household named `householdName`. No code: a pending account. Logs you in. |
| POST | `/api/auth/check-code` | What an invite code does. Body `{ code }`. `{ type: "join", householdName }` or `{ type: "new_household" }`; 404 if not recognised |
| POST | `/api/auth/login` | Log in. Body `{ username, password }` |
| POST | `/api/auth/logout` | Log out (clears the session) |
| GET | `/api/auth/me` | Currently logged-in user: `{ username, status, isAdmin, household }`, or 401 if not logged in |
| GET | `/api/items` | List items. Filters: `status`, `location`, `category`, `expiring_within_days` |
| GET | `/api/items/:id` | Get one item |
| POST | `/api/items` | Log a purchase (`name` required; `category`, `location`, `quantity`, `unit`, `purchase_date`, `expiration_date`, `notes`, `barcode` optional). A `barcode` is remembered, so scanning it again pre-fills this item's name, location, tag, unit, quantity and tracking mode |
| PATCH | `/api/items/:id` | Update any field |
| POST | `/api/items/:id/throw-out` | Throw out some or all of an item. Body `{ quantity? }` — omit to throw out everything remaining, or pass a number to remove just that many (item stays `active` with the reduced quantity) |
| POST | `/api/items/:id/consume` | Same as above, but marks it `consumed` instead of `thrown_out` |
| POST | `/api/items/:id/undo` | Reverse the most recent throw-out/consume call on this item (one level of undo) |
| GET | `/api/items/:id/history` | This item's recorded events (purchased, consumed, thrown_out, edited, fill_level_set, undo, deleted), newest first |
| DELETE | `/api/items/:id` | Remove an item |
| POST | `/api/scan` | Read the barcode in a photo. Body: the raw image bytes (JPEG/PNG; any image `Content-Type`, up to 25MB). Returns `{ barcode, expiration_date, codes, product, lookup_error }` (see `server/src/routes/products.js`). 422 if no barcode is found, 415 for a HEIC photo |
| GET | `/api/products/:barcode` | Same answer for a typed barcode (8, 12, 13 or 14 digits). Looks in this household's own products first, then Open Food Facts (cached). Both also return `matches`: for a product only Open Food Facts knows, up to 3 names this household entered without a barcode that look similar, `[{ name, count, last_bought }]` |
| POST | `/api/products/:barcode/link` | "Same as my ...": body `{ name }`. Gives the barcode to this household's items with that name (ignoring case) that have none, and makes the latest one what the barcode pre-fills. Same answer shape, plus `linked` (how many items). 404 if no such name |
| GET | `/api/locations` | Managed location names, for the purchase form/filter dropdowns |
| GET | `/api/locations/detail` | Locations with a count of items currently referencing each, for the manage-locations page |
| POST | `/api/locations` | Add a new location. Body `{ name }` |
| DELETE | `/api/locations/:name` | Remove a location — fails with a 400 if any item still references it |
| GET | `/api/tags`, `/api/tags/detail`; POST `/api/tags`; DELETE `/api/tags/:name` | Same as the location routes, for tags |
| GET | `/api/stats` | Counts: active / expiring soon (≤3 days) / expired |
| GET | `/api/household` | Your household: `{ name, inviteCode, members }` |
| POST | `/api/household/invite-code` | Replace your household's invite code |
| PATCH | `/api/household` | Rename your household. Body `{ name }` |
| POST | `/api/ping` | Heartbeat the pages send every 60 s while visible; any signed-in user. 204, and marks the user as active (not logged) |
| | `/api/admin/*` | Admin only (households, new-household codes, pending approvals, who's online: `GET /api/admin/activity`); see `server/src/routes/admin.js` |

While `data/MAINTENANCE` exists (during an update), every `/api/*` call answers `503 { error, maintenance: true }`.

This API is intentionally the integration point for the voice-logging idea: a Claude
Code skill or connector can call these same endpoints once you decide how you want to
reach it (e.g. a Cloudflare Tunnel URL). It would need its own credential rather than
a browser session cookie, though — a per-user personal access token, most likely.
That hasn't been built; worth a follow-up once the core tracker is in daily use.

## Not built yet / ideas

- Non-perishable-specific views (this session focused on the perishable/expiration
  workflow since that's the immediate need; the schema already supports both).
- Push/email notifications for items expiring soon.
- Voice input via a Claude skill hitting the API above — needs the personal-access-token
  idea mentioned just above first.
- Full multi-family isolation (separate households on one shared deployment). Login is
  per-user now, but everyone shares one inventory — see `features.md` for the shelved
  design if this ever becomes necessary.
