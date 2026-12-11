# CS 554 - Final Project: Marketplace

A local marketplace for buying, selling, trading and auctioning used items.
Next.js and Socket.io run together on one Node server (`server.js`); MongoDB,
Elasticsearch and ImageMagick run in Docker.

## Setup

Follow these steps in order. They're the same on Windows, macOS and Linux unless a step says
otherwise. Run the commands in a terminal: PowerShell on Windows, Terminal on macOS and Linux.
If a step fails, check [Troubleshooting](#troubleshooting).

### 1. Install Node.js, Git and Docker

| Tool | Version | Download |
| --- | --- | --- |
| Node.js | 20.9 or newer (check with `node -v`) | https://nodejs.org (the LTS version) |
| Git | any | https://git-scm.com (not needed if you have the submission zip) |
| Docker | Docker Desktop on Windows and macOS | https://www.docker.com/products/docker-desktop/ |
| | Docker Engine with the Compose plugin on Linux | https://docs.docker.com/engine/install/ |

**Windows:** in the Docker Desktop installer, leave **Use WSL 2 instead of Hyper-V** checked. If
it says WSL is missing or out of date, run `wsl --install` (or `wsl --update`) in PowerShell as
administrator, then restart the computer.

**Linux:** add yourself to the `docker` group so `docker` works without `sudo`:
`sudo usermod -aG docker $USER`, then log out and back in.

Start Docker Desktop and wait until it shows **Engine running**. Then check that both commands
print a version:

```bash
docker compose version
node -v
```

Containers need about 4 GB of memory. The defaults are enough on 8 GB machines and up; see
[OS-specific notes](#os-specific-notes) to change it.

### 2. Raise `vm.max_map_count` for Elasticsearch (Windows and Linux)

Elasticsearch needs the Linux setting `vm.max_map_count` to be at least 262144. Docker Desktop on
Windows starts it at 65530, and so do many Linux installs. On macOS, Docker Desktop already sets it,
so skip this step.

**Windows**, with Docker Desktop running, in PowerShell:

```powershell
wsl -d docker-desktop sysctl -w vm.max_map_count=262144
wsl -d docker-desktop sysctl vm.max_map_count
```

The second command should print `vm.max_map_count = 262144`. The setting resets whenever WSL
restarts (a reboot, quitting Docker Desktop, or `wsl --shutdown`). To keep it, open
`%UserProfile%\.wslconfig` in Notepad (create it if it doesn't exist), add these lines, run
`wsl --shutdown`, and start Docker Desktop again:

```ini
[wsl2]
kernelCommandLine = "sysctl.vm.max_map_count=262144"
```

If `wsl -d docker-desktop` says there is no distribution with that name, run this instead:
`docker run --rm --privileged alpine sysctl -w vm.max_map_count=262144`.

**Linux:** check it with `sysctl vm.max_map_count`. If it prints less than 262144:

```bash
sudo sysctl -w vm.max_map_count=262144
echo "vm.max_map_count=262144" | sudo tee /etc/sysctl.d/99-elasticsearch.conf
```

The second line keeps the setting after a reboot.

### 3. Get the code

From GitHub:

```bash
git clone https://github.com/sammy42810/Marketplace.git
cd Marketplace
```

From the submission zip: unzip `Marketplace-submission.zip` (on Windows: right-click >
**Extract All**), then `cd` into the `Marketplace` folder it contains. That folder has a `.env`
file, which macOS and Linux hide: `ls -a` shows it.

### 4. Install the Node packages

```bash
npm install
```

### 5. Create the environment file

- **Submission zip:** skip this step. `.env` is already there with the Firebase values filled in.
- **Fresh clone:** copy the template, then fill in the Firebase values. Ask the group for them;
  they're shared privately, never through GitHub.

  ```bash
  cp .env.example .env.local
  ```

  `cp` works in PowerShell too. In Command Prompt, use `copy .env.example .env.local`.

The app reads both `.env` and `.env.local`. If a value is in both, `.env.local` wins.

### 6. Start MongoDB, Elasticsearch and ImageMagick

```bash
docker compose up -d --wait
```

The first run downloads about 1 GB and builds the ImageMagick image, so it can take a few
minutes. `--wait` returns once every service is healthy. In `docker compose ps -a`, `mongo-init`
shows as `Exited (0)`: it sets up the MongoDB replica set and stops, which is expected.

### 7. Load the demo data

```bash
npm run seed
```

It should print `Seeded 6 users, 30 listings, 17 bids.`, then `Successfully reindexed 30 listings.`
A warning that "the `fromJSON` method is deprecated" comes from the Firebase Admin library and is
harmless.
The listings include auctions that are upcoming, live and closed. Run it again any time to reset
the demo data and move the auction times back to the present; listings made by other accounts are
left alone.

### 8. Start the app

```bash
npm run dev
```

Wait for `> Marketplace ready on http://localhost:3000 (development)`. If Elasticsearch is still
starting you'll see `Waiting for Elasticsearch ...` first; it waits up to two minutes.

Open http://localhost:3000. Use `localhost`, not `127.0.0.1`: Firebase only allows sign-in from
`localhost`.

### 9. Log in with a demo account

Every demo account uses the password **`marketplace-seed-554`** and already has a verified email.

| Name | Email |
| --- | --- |
| Priya Raman | `priya.seed@example.com` |
| Marcus Bell | `marcus.seed@example.com` |
| Elena Ortiz | `elena.seed@example.com` |
| Jonah Kim | `jonah.seed@example.com` |
| Amara Okafor | `amara.seed@example.com` |
| Theo Novak | `theo.seed@example.com` |

Each account sells some of the listings and has bid on other people's auctions. To try a
conversation or a bid war, log in as two accounts in two browsers (or a normal and a private window).

You can also sign up with your own email; open the verification link it sends before you post or bid.

### 10. Check that everything works

Open http://localhost:3000/status:

1. **MongoDB**, **Elasticsearch** and **ImageMagick** say **OK**.
2. After you log in, **Firebase sign-in**, **Email verified**, **Server token check** and
   **Socket.io connection** also say **OK**.
3. If you signed up with your own email, open the verification link, click **I have verified it**
   on `/status`, and check that the same rows say OK.

Every member does this once on a fresh clone. If something needed a fix that isn't written down
here, add it to the notes below.

### Stopping and starting again

- Stop the app with Ctrl+C. Next time, start Docker Desktop, run `docker compose up -d --wait`
  and `npm run dev`. On Windows, repeat step 2 first unless you made it permanent.
- `docker compose down` stops the containers and keeps their data. `docker compose down -v`
  deletes the data too; run `npm run seed` again afterwards.
- For a production build: `npm run build`, then `npm start`.

### How the services are set up

- MongoDB is on port **27018**, so it doesn't clash with a MongoDB already installed on 27017.
  Elasticsearch is on 9200. Both only listen on localhost.
- MongoDB runs as a single node replica set so an auction bid and the listing's highest bid are
  saved together in one transaction. The `mongo-init` service sets that up on every
  `docker compose up`, so there's nothing to do by hand.

## OS-specific notes

### Windows

- Use Docker Desktop with the WSL 2 backend. The commands above work in PowerShell
  (`cp` is an alias of `Copy-Item`). In Command Prompt, use `copy .env.example .env.local`.
- With the WSL 2 backend, container memory is set by WSL, not the Docker Desktop slider.
  The default (half of your RAM) is enough on 8 GB machines and up. To change it, set
  `memory=` under `[wsl2]` in `%UserProfile%\.wslconfig`, then run `wsl --shutdown`.
- If Elasticsearch keeps exiting, `vm.max_map_count` has probably reset. Repeat
  [step 2](#2-raise-vmmax_map_count-for-elasticsearch-windows-and-linux), then run
  `docker compose up -d --wait` again.
- If Docker Desktop shows "backend crashed" on startup and its log
  (`%LOCALAPPDATA%\Docker\log\host\com.docker.backend.exe.log`) says
  `remove ...\dockerInference: The file cannot be accessed by the system` (or the same for
  another `.sock` file), stale socket files from an earlier crash are in the way. They can't be
  deleted, but the folder holding them can be renamed. Quit Docker Desktop and run this in PowerShell:

  ```powershell
  Rename-Item "$env:LOCALAPPDATA\Docker\run" "run.old"
  ```

  If the error names `docker-secrets-engine\engine.sock`, rename
  `$env:LOCALAPPDATA\docker-secrets-engine` the same way. Start Docker Desktop again. You can
  delete the `.old` folders after a reboot.

### macOS

- Give Docker Desktop at least 4 GB in Settings > Resources > Memory.
- Apple Silicon works natively: every image used here has an arm64 build.

### Linux

- Install Docker Engine with the Compose plugin (`docker compose`, not the old `docker-compose`).
- You need to be in the `docker` group (step 1). `npm run dev` runs `docker compose exec` for
  ImageMagick, and that fails without sudo otherwise.
- If Elasticsearch keeps exiting, check `vm.max_map_count` again
  ([step 2](#2-raise-vmmax_map_count-for-elasticsearch-windows-and-linux)).
- The ImageMagick container writes to `storage/uploads/` as user ID 1000. If `id -u` prints
  something else, run `mkdir -p storage/uploads && chmod a+rwx storage/uploads` once, or photo
  uploads fail with "permission denied".

### Troubleshooting

- **`docker` isn't recognized, or `failed to connect to the docker API`:** Docker Desktop isn't
  installed or isn't running. Start it and wait for **Engine running**.
- **Login page says "Sign-in is not set up yet":** the environment file is missing or has empty
  Firebase values (step 5). Fill it in and restart `npm run dev`. The `NEXT_PUBLIC_` values are
  read at startup.
- **`Seed failed`:** the containers aren't running (step 6) or the Firebase values are missing
  (step 5).
- **`getaddrinfo ENOTFOUND mongo`:** your `.env.local` is from before MongoDB became a replica set.
  Set `MONGO_URL=mongodb://127.0.0.1:27018/?replicaSet=rs0&directConnection=true`, as in
  `.env.example`.
- **`connect ECONNREFUSED 127.0.0.1:27018`:** the containers aren't running. Run
  `docker compose up -d --wait`, then try again.
- **`Elasticsearch ... is not ready`:** Docker isn't running or the containers are stopped. Run
  `docker compose up -d --wait`, then `npm run dev` again.
- **Port already in use:** change `PORT` in the environment file for the app. Ports 27018 and 9200
  belong to this project's containers, so stop whatever else is using them.
- **Google sign-in fails with `auth/unauthorized-domain`:** open the app at `localhost`, not
  `127.0.0.1`. Firebase only authorizes `localhost` by default.

## Submission package

```bash
npm run package
```

This writes `Marketplace-submission.zip` in the project folder, with everything inside a
`Marketplace/` folder:

- every file in the project as it is on disk now, except what `.gitignore` leaves out, so
  `node_modules`, `.next` and uploaded photos are never included. Uncommitted changes are
  included; the script lists any new files that aren't committed yet.
- `.env`, copied from your `.env` or `.env.local`, so the grader can skip step 5.

The script stops if a Firebase value is empty, and checks that the zip has this README,
`scripts/seed.js` and `.env`, and no `node_modules`. Before you submit, unzip it into a new
folder and follow [Setup](#setup) from step 3.

The zip holds the Firebase private key: submit it through the course site only. It's
git-ignored so it can't be committed by mistake.

## Shared code

- **Protected API routes:** wrap the handler in `withUser` from `@/lib/server/auth`. It
  checks the Firebase token and hands you the MongoDB user. Users need a verified email
  unless you pass `{verified: false}`.

  ```js
  export const POST = withUser(async (request, context, user) => {
    // validate the body, then save with sellerId: user._id
    return Response.json({ok: true}, {status: 201});
  });
  ```

- **Calling them:** `authFetch(url, options)` from `@/lib/authFetch` adds the token and throws
  with the server's error message.
- **Current user in a component:** `const {user, loading, signOut} = useAuth()` from
  `@/context/AuthContext`.
- **Sockets:** `getSocket()` from `@/lib/socketClient`; call `connect()` once signed in. Server
  handlers go in `src/lib/server/sockets.js`. Each user joins the room `user:<users._id>`
  (`userRoom(userId)` from `src/lib/server/realtime.js`).
  For countdowns, use `serverNow()` from `@/lib/socketClient` instead of `Date.now()`. It
  corrects for the browser's clock being off from the server's.
- **MongoDB:** `getDb()` from `@/lib/server/mongo`. Check the type of every value from the request
  before it goes into a query (`typeof id === 'string'` and the 24-hex-digit pattern before
  `new ObjectId(id)`, allow-lists for enums). An object like `{"$gt": ""}` in place of a string
  would otherwise run as a query operator.
- **Rate limits:** `rateLimit(name, user._id, {limit, windowMs, message})` from
  `@/lib/server/rateLimit` throws a 429 once a user goes over. Call it first in any route that
  notifies someone else or does heavy work.
- **Content-Security-Policy:** `server.js` sends a strict CSP (`src/lib/server/securityHeaders.js`).
  Inline `<script>`, `onclick="..."` attributes and scripts from other sites are blocked, and so
  is `dangerouslySetInnerHTML` with scripts in it. If you add an external service (an image host,
  an API), add its origin to the matching directive there. A blocked request shows up as a CSP
  error in the browser console.
- **ImageMagick:** `runMagick(args)` from `@/lib/server/imagemagick`, with paths relative to
  `storage/`. Only GIF, JPEG, PNG and WebP are allowed (see `docker/imagemagick/policy.xml`).

`server.js` runs without the bundler, so it and anything it imports (`sockets.js`,
`firebaseAdmin.js`) must use relative imports, not `@/`.
