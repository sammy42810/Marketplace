// Week 4 end-to-end check: two bidders on one auction, server restarted mid-auction, the auction
// still closes with the right winner and everyone gets the right notifications.
//
// Usage: stop `npm run dev` first (this starts and kills its own server on PORT), then
//   npm run check:auction            (cleans up its listings afterwards)
//   npm run check:auction -- --keep  (leaves them so you can open them in the browser)
//
// Two auctions run at once, each between two "browsers" (two seed users with their own token
// and their own Socket.io connection), sold by a third seed user:
//   A: the server is killed mid-auction and stays down past endsAt. It must close on restart.
//   B: the server is killed mid-auction and comes back before endsAt. Bidding continues after
//      the restart and it closes live, with the notifications pushed over the sockets.
import { spawn } from "node:child_process";
import net from "node:net";
import nextEnv from "@next/env";
import { ObjectId } from "mongodb";
import { io } from "socket.io-client";
import { getAdminAuth } from "../src/lib/server/firebaseAdmin.js";
import { getDb, getMongoClient } from "../src/lib/server/mongo.js";
import { syncListing } from "../src/lib/search/sync.js";

nextEnv.loadEnvConfig(process.cwd(), true);

const PORT = Number(process.env.PORT) || 3000;
const BASE = `http://localhost:${PORT}`;
const KEEP = process.argv.includes("--keep");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const results = [];
let server = null;

function log(message) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${message}`);
}

function check(label, ok, detail = "") {
  results.push({ label, ok });
  console.log(`  ${ok ? "PASS" : "FAIL"}  ${label}${detail ? `  (${detail})` : ""}`);
}

function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
    socket.once("error", () => resolve(false));
  });
}

function startServer() {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["server.js"], {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => reject(new Error("Server did not start in 3 minutes.")), 180_000);
    const onData = (chunk) => {
      const text = chunk.toString();
      for (const line of text.split(/\r?\n/).filter(Boolean)) console.log(`    server | ${line}`);
      if (text.includes("Marketplace ready")) {
        clearTimeout(timer);
        resolve(child);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Server exited with code ${code} before it was ready.`));
    });
  });
}

function killServer() {
  return new Promise((resolve) => {
    if (!server || server.exitCode !== null) return resolve();
    server.removeAllListeners("exit");
    server.once("exit", () => resolve());
    server.kill("SIGKILL");
  });
}

// An ID token for a seed user, the same kind the browser sends after signing in.
async function idToken(uid) {
  const customToken = await getAdminAuth().createCustomToken(uid);
  const response = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=${process.env.NEXT_PUBLIC_FIREBASE_API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: customToken, returnSecureToken: true }),
    },
  );
  const body = await response.json();
  if (!response.ok) throw new Error(`Token exchange failed: ${body.error?.message}`);
  return body.idToken;
}

async function api(user, method, path, body) {
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(user ? { Authorization: `Bearer ${user.token}` } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await response.json().catch(() => ({}));
  return { status: response.status, body: json };
}

// One "browser": a socket that rejoins the auction rooms after every reconnect, like a page would.
function openBrowser(user, listingIds) {
  const events = { bids: [], notifications: [], connects: 0 };
  const socket = io(BASE, {
    auth: (callback) => callback({ token: user.token }),
    reconnectionDelay: 500,
    reconnectionDelayMax: 2000,
  });
  socket.on("connect", () => {
    events.connects += 1;
    for (const listingId of listingIds) socket.emit("auction:join", { listingId });
  });
  socket.on("auction:bid", (payload) => events.bids.push(payload));
  socket.on("notification:new", ({ notification }) => events.notifications.push(notification));
  return { socket, events };
}

async function waitFor(label, condition, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await condition()) return true;
    await sleep(500);
  }
  log(`Timed out waiting for ${label}.`);
  return false;
}

async function bid(user, listing, amount) {
  const { status, body } = await api(user, "POST", `/api/listings/${listing._id}/bids`, { amount });
  check(`${user.name} bids $${amount} on ${listing.label}`, status === 201, status === 201 ? "" : `${status} ${body.error}`);
  await sleep(300);
}

async function main() {
  if (await portInUse(PORT)) {
    throw new Error(`Port ${PORT} is in use. Stop npm run dev first; this check starts its own server.`);
  }

  const db = await getDb();
  const users = {};
  for (const [key, slug] of [["seller", "priya"], ["alice", "marcus"], ["bob", "elena"]]) {
    const doc = await db.collection("users").findOne({ email: `${slug}.seed@example.com` });
    if (!doc) throw new Error(`Seed user ${slug} is missing. Run npm run seed first.`);
    users[key] = { id: doc._id.toString(), name: doc.displayName, token: await idToken(doc.firebaseUid) };
  }
  const { seller, alice, bob } = users;
  log(`Seller ${seller.name}; bidders ${alice.name} and ${bob.name}.`);

  log("Starting the server ...");
  server = await startServer();

  await api(null, "GET", "/api/listings?limit=1");
  await api(alice, "GET", "/api/notifications");
  await api(null, "GET", "/api/listings/000000000000000000000000/bids");

  const createdAt = Date.now();
  const make = async (label, price, endsInMs) => {
    const { status, body } = await api(seller, "POST", "/api/listings", {
      title: `[restart check] ${label}`,
      description: "Created by scripts/check-auction-restart.js.",
      category: "other",
      condition: "good",
      price,
      saleType: "auction",
      zip: "07030",
      endsAt: new Date(createdAt + endsInMs).toISOString(),
      minIncrement: 1,
    });
    if (status !== 201) throw new Error(`Creating ${label} failed: ${status} ${body.error}`);
    return { ...body.listing, label, endsAt: new Date(body.listing.endsAt) };
  };
  const auctionA = await make("Auction A (closes while server is down)", 10, 80_000);
  const auctionB = await make("Auction B (closes after restart)", 20, 160_000);
  const ids = [auctionA._id, auctionB._id];
  log(`Created ${auctionA._id} (ends ${auctionA.endsAt.toISOString()}) and ${auctionB._id} (ends ${auctionB.endsAt.toISOString()}).`);

  const browsers = {
    alice: openBrowser(alice, ids),
    bob: openBrowser(bob, ids),
    seller: openBrowser(seller, ids),
  };
  await waitFor("sockets", () => Object.values(browsers).every((b) => b.socket.connected), 15_000);
  await sleep(500);

  console.log("\nBidding before the restart");
  await bid(alice, auctionA, 11);
  await bid(bob, auctionA, 12);
  await bid(alice, auctionA, 13);
  await bid(bob, auctionA, 14);
  await bid(bob, auctionB, 21);
  await bid(alice, auctionB, 22);
  {
    const { status } = await api(alice, "POST", `/api/listings/${auctionA._id}/bids`, { amount: 14 });
    check("A bid that doesn't beat the current bid is rejected", status === 409, `got ${status}`);
  }
  await sleep(1000);

  const bidsOn = (who, id) => browsers[who].events.bids.filter((b) => b.listingId === id).length;
  check("Both browsers saw all 4 live bids on A", bidsOn("alice", auctionA._id) === 4 && bidsOn("bob", auctionA._id) === 4,
    `alice ${bidsOn("alice", auctionA._id)}, bob ${bidsOn("bob", auctionA._id)}`);
  const liveOutbid = (who) => browsers[who].events.notifications.filter((n) => n.type === "outbid").length;
  check(`${alice.name} got 2 live outbid notifications on A`, liveOutbid("alice") === 2, `got ${liveOutbid("alice")}`);
  check(`${bob.name} got 2 live outbid notifications (A once, B once)`, liveOutbid("bob") === 2, `got ${liveOutbid("bob")}`);

  if (Date.now() > auctionA.endsAt.getTime() - 5000) {
    throw new Error("Bidding took too long: auction A ends before the server could be killed.");
  }

  console.log("\nRestart");
  log("Killing the server mid-auction (hard kill) ...");
  await killServer();
  const waitMs = auctionA.endsAt.getTime() + 3000 - Date.now();
  log(`Server down. Waiting ${Math.round(waitMs / 1000)}s until auction A has expired ...`);
  await sleep(Math.max(0, waitMs));
  const stillActive = await db.collection("listings").findOne({ _id: new ObjectId(auctionA._id) });
  check("A is still active in MongoDB while the server is down", stillActive?.status === "active", stillActive?.status);

  log("Starting the server again ...");
  server = await startServer();
  check("Server was back up before auction B ended", Date.now() < auctionB.endsAt.getTime() - 20_000);

  await waitFor("browsers to reconnect", () => Object.values(browsers).every((b) => b.socket.connected && b.events.connects >= 2), 30_000);
  check("All three browsers reconnected", Object.values(browsers).every((b) => b.events.connects >= 2));
  await sleep(1000);

  console.log("\nAuction A (expired while the server was down)");
  const closedA = await waitFor("auction A to close", async () => {
    const { body } = await api(null, "GET", `/api/listings/${auctionA._id}`);
    return body.listing?.status === "sold";
  }, 30_000);
  check("A closed after the restart", closedA);

  console.log("\nBidding after the restart");
  const bidsBeforeB = bidsOn("alice", auctionB._id);
  await bid(bob, auctionB, 23);
  await bid(alice, auctionB, 25);
  await sleep(1000);
  check("Both browsers saw the post-restart bids live (rooms rejoined)",
    bidsOn("alice", auctionB._id) === bidsBeforeB + 2 && bidsOn("bob", auctionB._id) === bidsBeforeB + 2);

  console.log("\nAuction B (closes live)");
  const liveBefore = Object.fromEntries(Object.entries(browsers).map(([k, b]) => [k, b.events.notifications.length]));
  const waitB = auctionB.endsAt.getTime() - Date.now();
  log(`Waiting ${Math.round(waitB / 1000)}s for B to end ...`);
  await sleep(Math.max(0, waitB - 1000));
  const closedB = await waitFor("auction B to close", async () => {
    const { body } = await api(null, "GET", `/api/listings/${auctionB._id}`);
    return body.listing?.status === "sold";
  }, waitB + 30_000);
  check("B closed on time", closedB);
  await sleep(1500);

  const liveAfter = (who) => browsers[who].events.notifications.slice(liveBefore[who]).filter((n) => n.listingId === auctionB._id);
  check(`${alice.name} got auction_won for B live`, liveAfter("alice").some((n) => n.type === "auction_won"));
  check(`${bob.name} got auction_ended for B live`, liveAfter("bob").some((n) => n.type === "auction_ended"));
  check(`${seller.name} got auction_ended for B live`, liveAfter("seller").some((n) => n.type === "auction_ended"));

  console.log("\nFinal state in MongoDB and over the API");
  const expectations = [
    { auction: auctionA, winner: bob, loser: alice, price: 14, bidCount: 4, outbids: { [alice.id]: 2, [bob.id]: 1 } },
    { auction: auctionB, winner: alice, loser: bob, price: 25, bidCount: 4, outbids: { [bob.id]: 2, [alice.id]: 1 } },
  ];
  for (const { auction, winner, loser, price, bidCount, outbids } of expectations) {
    const doc = await db.collection("listings").findOne({ _id: new ObjectId(auction._id) });
    check(`${auction.label}: sold to ${winner.name} for $${price}`,
      doc.status === "sold" && String(doc.buyerId) === winner.id && doc.soldPrice === price && doc.soldAt instanceof Date,
      `status ${doc.status}, buyer ${doc.buyerId}, price ${doc.soldPrice}`);
    const { body: bidsBody } = await api(null, "GET", `/api/listings/${auction._id}/bids`);
    check(`${auction.label}: ${bidCount} bids in history, highest first`,
      bidsBody.bids?.length === bidCount && bidsBody.bids[0].amount === price && bidsBody.bids[0].bidderId === winner.id);

    const notes = await db.collection("notifications").find({ listingId: new ObjectId(auction._id) }).toArray();
    const count = (userId, type) => notes.filter((n) => String(n.userId) === userId && n.type === type).length;
    check(`${auction.label}: exactly one auction_won, for ${winner.name}`,
      notes.filter((n) => n.type === "auction_won").length === 1 && count(winner.id, "auction_won") === 1);
    check(`${auction.label}: one auction_ended each for ${seller.name} and ${loser.name}, none for the winner`,
      count(seller.id, "auction_ended") === 1 && count(loser.id, "auction_ended") === 1 && count(winner.id, "auction_ended") === 0);
    check(`${auction.label}: outbid counts right`,
      count(alice.id, "outbid") === (outbids[alice.id] ?? 0) && count(bob.id, "outbid") === (outbids[bob.id] ?? 0) && count(seller.id, "outbid") === 0,
      `${alice.name} ${count(alice.id, "outbid")}, ${bob.name} ${count(bob.id, "outbid")}`);
    check(`${auction.label}: ${notes.length} notifications in total, no duplicates`, notes.length === 3 + Object.values(outbids).reduce((a, b) => a + b, 0));
    const soldText = notes.find((n) => n.type === "auction_ended" && String(n.userId) === seller.id)?.message ?? "";
    check(`${auction.label}: seller message names the price`, soldText.includes(`$${price}.00`), soldText);
  }

  for (const [user, wanted] of [[alice, ["auction_ended", "auction_won"]], [bob, ["auction_won", "auction_ended"]], [seller, ["auction_ended", "auction_ended"]]]) {
    const { body } = await api(user, "GET", "/api/notifications");
    const typeFor = (id) => body.notifications?.find((n) => n.listingId === id && n.type !== "outbid")?.type;
    check(`${user.name}'s notification list shows ${wanted[0]} for A and ${wanted[1]} for B`,
      typeFor(auctionA._id) === wanted[0] && typeFor(auctionB._id) === wanted[1]);
  }

  for (const b of Object.values(browsers)) b.socket.close();

  if (!KEEP) {
    for (const id of ids.map((id) => new ObjectId(id))) {
      await db.collection("bids").deleteMany({ listingId: id });
      await db.collection("notifications").deleteMany({ listingId: id });
      await db.collection("listings").updateOne({ _id: id }, { $set: { status: "removed", updatedAt: new Date() } });
      await syncListing({ _id: id, status: "removed" });
    }
    log("Cleaned up the test listings, bids and notifications (pass --keep to leave them).");
  } else {
    log(`Kept the test listings: ${BASE}/listings/${auctionA._id} and ${BASE}/listings/${auctionB._id}`);
  }
}

let exitCode = 0;
try {
  await main();
} catch (error) {
  console.error(`\nERROR: ${error.message}`);
  exitCode = 1;
} finally {
  await killServer();
  await (await getMongoClient()).close().catch(() => {});
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed.`);
if (failed.length || exitCode) {
  for (const r of failed) console.log(`  FAIL  ${r.label}`);
  process.exit(1);
}
process.exit(0);
