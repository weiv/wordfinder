# Crossplay sync between devices — design

Date: 2026-12-20 · Status: draft for approval

## Intent

The user follows the same Crossplay games on more than one device (iPhone and iPad, often
side by side with Crossplay itself). Today every game lives only in the browser that
logged it, so a game started on the phone can't be continued or reviewed on the iPad.

They want their **Crossplay games and Saved games kept on the server**, so any device
they sign in on shows the same set. The site itself stays **open to anyone**: the
solver works without an account, and signing in is only for sync.

This replaces an earlier idea of exporting a code and importing it on the other device.
A code is a one-off snapshot that someone has to remember to redo. Server-side state
with sign-in keeps the devices in step without that.

## Goals

1. Signed in, every device shows the same Crossplay games (including each game's rack)
   and the same Saved games, without any manual export or import.
2. The app keeps working exactly as today without an account, and keeps working
   **offline** when signed in. The browser copy is the one the app works from; the
   server copy catches up when it can.
3. Sign-in is open to anyone with an email address (within Cloudflare's free-plan limit
   of 50 users), and each person's games are private to them.
4. Sync never loses a logged move. When two devices both changed the same game's moves,
   both versions are kept (see Merging).

## Non-goals (for now)

- Syncing **Letters** sessions or the **Wordle** grid. Letters is a natural follow-on, but
  its session ids aren't unique across devices (every device's first session is `'1'`),
  so it needs an id migration first.
- Sharing a game with another person, or two people editing one game.
- Instant updates while two devices have the same game open. A device on screen checks
  for changes every 10 seconds, so the other device's move shows up within about that.
- Sync on the Netlify copy (weiv-words.netlify.app has no server; it stays browser-only).
- Building our own accounts, passwords or sessions.

## Anti-goals (failure even if it "works")

- Having to sign in to use any part of the app.
- Losing or silently reverting a game because of a merge.
- The server trusting an identity it can't verify (anyone reaching the Pi directly
  could then read or overwrite anyone's games).
- The Pi turning into free storage for strangers (unbounded uploads).
- One person's games ending up in another person's account.

## Constraints

- The server is the Raspberry Pi (`rasp5`) that already serves the app: Cloudflare
  tunnel `words.weivco.com → http://localhost:5173`, run by `wordfinder.service`
  (today `bun run preview --host --port 5173`, which listens on all interfaces).
- Bun is already the runtime; use `bun:sqlite` and WebCrypto rather than adding
  dependencies.
- Engine modules stay free of React, the DOM and `localStorage` (a native port is still
  possible). The merge logic is a pure module (run by the server, tested on its own).
- Commits include `[skip netlify]`.

## Approaches considered

**Identity**

1. **Cloudflare Access on `/api/*` only, with an "Everyone" rule and email one-time PIN
   (chosen).** Cloudflare handles sign-in and hands the server a signed token carrying
   the user's email. The app pages stay public; only sync requires signing in. No login
   code in the app.
2. Cloudflare Access on the whole site. Simplest routing, but everyone, including
   people who only want the Wordle helper, would hit a login page first. Rejected
   because the user wants the site open.
3. A shared sync code (the code is the password). No accounts, but anyone with the code
   has full access and revoking means switching codes. Weak on a public site.
4. Accounts built into the app. Passwords, resets and sessions are a lot of
   security-sensitive code for a personal app when Access does it for free.

**Where the data lives**

1. **A small Bun server on the Pi with SQLite (chosen).** The Pi already serves the app
   through the tunnel that Access sits in front of; no new vendor or deploy target.
2. Cloudflare Worker + KV. Would keep sync up when the Pi is down, but the app itself is
   served from the Pi, so that buys little, and it adds a second deploy target.
3. Netlify Functions + Blobs. Ties sync to the copy the user deliberately doesn't
   auto-deploy (`[skip netlify]`).

## Design

### Cloudflare setup (dashboard, not code)

- An Access **application** for `words.weivco.com/api` (path-scoped, so the rest of the
  site is untouched).
- Policy: **Allow**, include **Everyone**, identity provider **One-time PIN**. (Not
  "Bypass": bypass lets everyone through but carries no identity.)
- Session duration: one month.
- Note the application's **Audience (AUD) tag** and the team domain
  (`<team>.cloudflareaccess.com`); the server needs both.

### Server (`server/index.js`, replaces `vite preview`)

- Serves `dist/` as today (static files, `index.html` for unknown non-`/api` paths).
- `/api/*` requires a valid **`Cf-Access-Jwt-Assertion`** token: RS256, signed by a key
  from `https://<team>.cloudflareaccess.com/cdn-cgi/access/certs` (cached, refetched
  on an unknown key id), `aud` contains the AUD tag, `iss` is the team domain, not
  expired. The email comes from the token's `email` claim. The plain
  `Cf-Access-Authenticated-User-Email` header is **never** trusted on its own. Requests
  that reach port 5173 over the LAN or tailnet carry no token, so they get the app but
  no sync, which is fine.
- Config from environment (set in the systemd unit): team domain, AUD tag, data
  directory, port.
- Endpoints:
  - `GET /api/status` → `{ email }`. With no valid token → 401. A request that didn't
    come through Cloudflare at all (no `Cf-Ray` header, e.g. the LAN or tailnet address)
    gets `{ available: false }`, since sign-in can't work there. (The client uses this to
    tell "signed in", "signed out" and "no sync on this host" apart.)
  - `GET /api/login` → after Access lets the user through, redirects to `/`. This is
    what the "Sign in to sync" button opens as a full page, so Access can show its
    login screen and set its cookie for `words.weivco.com`.
  - `POST /api/sync` with the device's whole sync document → the server merges it with
    the stored one (see Merging), stores the result and returns it. One round trip both
    uploads and downloads; the 10-second check is the same call with nothing dirty.
- Storage: SQLite file in a data directory outside the repo
  (e.g. `~/.local/share/wordfinder/sync.db`), one row per user:
  `email PRIMARY KEY, doc TEXT (JSON), updated_at`.
- Limits: request body and stored document capped at **2 MB** per user (hundreds of
  games fit in well under that); documents are validated with the same checks
  `loadGames` uses (`isGame`/`isMove`) and malformed ones rejected with 400.
- Backups: a nightly copy of the database (`VACUUM INTO` a dated file, keep 14).

### The sync document

```
{
  games:   Game[],              // as today, plus the sync fields below
  archive: SavedGame[],         // as today (id + archivedAt identify an entry)
  deleted: { key, deletedAt }[] // tombstones: game id, or `${id}|${archivedAt}` for Saved
}
```

- The server numbers its versions: each stored game carries `rev`, plus `movesRev`,
  `rackRev` and `nameRev` (the `rev` at which that part last changed). Only the server
  assigns these, so device clocks never matter.
- In the browser each game also keeps `baseRev` (the server `rev` this copy was last in
  step with) and `dirty` (which of moves / rack / name changed here since then). Typing
  a rack letter marks only `rack` dirty; logging, undoing or fixing a move marks `moves`.
- Deleting a game or a Saved entry records a tombstone so a device that hasn't heard
  about the delete doesn't bring it back.
- What stays per-device: the active game tab, the current mode, all UI state.

### Merging (`src/crossplay/sync.js`, pure, run by the server)

The reviewer's case drove this: an iPad left on screen beside Crossplay, a move logged
on the iPhone, then a rack letter typed on the iPad. A whole-game "newest copy wins"
would throw away the iPhone's move. Instead the server merges **each part of a game
separately** (moves, rack, name), using what it knows about what each side changed:

- A part the device didn't change (not dirty) takes the server's value.
- A part the device changed, where the server's copy of that part hasn't changed since
  the device's `baseRev`, takes the device's value. (Normal case: one device edits.)
- A part both changed since `baseRev` is a real conflict:
  - **rack** or **name**: the device's value wins (it's what the person just typed, and
    cheap to retype).
  - **moves**: the device's log wins, and the server's log is kept as a **Saved** entry
    named "vs <opponent> (other device)", so no logged move disappears. Reopening it
    from Saved works like any saved game.
- A game the server doesn't have is added. A game whose tombstone is in the document is
  dropped, unless the device changed it after the delete (its moves are then kept as a
  Saved entry rather than resurrecting the game).
- **Saved games**: union, matched by `id + archivedAt`; newest first; cap 100 as today.
  Entries never change, so they can't conflict.
- **Tombstones**: union; pruned after 180 days.
- The response is the merged document with fresh `rev`s. The browser adopts it, keeping
  as dirty any part edited while the request was in flight.
- Games saved before this change have no sync fields; the first sync treats every part
  as dirty with `baseRev` 0, which simply uploads them.

### Browser side

- **When it syncs:** about 2 s after a local save of Crossplay games or Saved games (so
  quick edits go up once); every 10 s while the page is on screen; when the page comes
  back on screen (the existing `visibilitychange`/`pageshow` hooks); when the browser
  goes back online; right after sign-in. The response replaces the local copy and the UI
  re-renders from it, the same way it already re-syncs from `localStorage`.
- **Sign-in state:**
  - **No sync here** (`/api/status` isn't a JSON answer, e.g. on Netlify, or says
    `available: false`, e.g. the LAN address): no sync controls at all.
  - **Signed out** (401, or Access redirects to its login): a small "Sign in to sync"
    control in the Crossplay games strip, which opens `/api/login`.
  - **Signed in**: a quiet status (synced / syncing / offline / error) plus the email
    and a "Sign out" link (Cloudflare's `/cdn-cgi/access/logout`).
  - Requests use `redirect: 'manual'`, so an expired Access session (which answers with
    a redirect to Cloudflare's login) is seen as "signed out" rather than an error.
- **Whose games these are.** The browser records the email its synced games belong to
  (`crossplaySyncOwner`), and keeps each owner's games under their own storage keys.
  Games logged before anyone signed in have no owner.
  - **Session expires** (or Access logs out elsewhere): nothing is cleared. The games
    stay on screen and editable; edits stay dirty and go up when that same person signs
    in again, with no prompt.
  - **Sign-in with the same email**: sync silently.
  - **Sign-in with a different email** (a friend on your iPad): the previous owner's
    games are set aside on the device, not uploaded and not shown, and the new person's
    games load. When the previous owner signs in again, theirs come back and their
    lapse-time edits sync. Nobody's games enter another account, and nothing is lost.
  - **Games with no owner**, on first sign-in: ask "Add the N games on this device to
    your account?" Yes merges them in; No sets them aside the same way. Games with no
    moves and no rack are never counted or uploaded.
  - **Sign out** (explicit): one last sync, then that owner's games are removed from the
    device (they're on the server). If that last sync fails, say so and offer to stay
    signed in rather than drop unsynced moves.

### Deployment changes

- `wordfinder.service`: `ExecStart` runs the Bun server instead of `vite preview`, with
  the Access settings in `Environment=` lines. The update routine stays
  `git pull && bun run build && sudo systemctl restart wordfinder`.
- `CLAUDE.md` and the help text describe sync; the README of the server lists the
  Cloudflare dashboard steps.

### Testing

- `sync.js`: the on-screen-iPad case above keeps both the iPhone's move and the iPad's
  rack; each part follows its own rule; a moves conflict produces the "(other device)"
  Saved entry; delete vs later edit; Saved union and cap; legacy games without sync
  fields; merging the same document twice changes nothing.
- Server: token checks (bad signature, wrong `aud`, expired, header-only request → 401),
  size cap, malformed document → 400, two devices' documents converge.
- Browser storage: dirty parts set on edits (rack vs moves vs name); tombstones recorded
  on delete and Saved removal; owner switching (same email, different email, no owner);
  sign-out clears only after a successful sync.

## Left to the builder

- Exact look and placement of the sync status and sign-in control, following the games
  strip's existing pill style.
- Retry and backoff for failed syncs.
- How the server caches Cloudflare's signing keys.
- Whether static files get cache headers.
