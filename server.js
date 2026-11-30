import { createServer } from "node:http";
import next from "next";
import nextEnv from "@next/env";
import { attachSockets } from "./src/lib/server/sockets.js";
import { runAuctionJob } from "./src/lib/server/auctionJob.js";
import { ensureListingsIndex, waitForElasticsearch } from "./src/lib/search/client.js";
import { serveUploads } from "./src/lib/server/serveUploads.js";
import { applySecurityHeaders } from "./src/lib/server/securityHeaders.js";

const dev = !process.argv.includes("--production");

// Same env loading as `next dev`; must run before anything reads process.env.
nextEnv.loadEnvConfig(process.cwd(), dev);

const hostname = "localhost";
const port = Number(process.env.PORT) || 3000;

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();
await app.prepare();

try {
  await waitForElasticsearch();
  await ensureListingsIndex();
} catch (error) {
  console.error(error.message);
  process.exit(1);
}

// Socket.io can't live in Next.js API routes, so both share this server.
const httpServer = createServer((req, res) => {
  applySecurityHeaders(req, res, { dev });

  if (req.url.startsWith("/uploads/")) {
    return serveUploads(req, res);
  }

  return handle(req, res);
});
globalThis.marketplaceIo = attachSockets(httpServer);

let auctionJobRunning = false;

async function checkAuctions() {
  if (auctionJobRunning) return;

  auctionJobRunning = true;

  try {
    await runAuctionJob();
  } catch (error) {
    console.error("Auction job failed:", error);
  } finally {
    auctionJobRunning = false;
  }
}

httpServer.listen(port, () => {
  console.log(
    `> Marketplace ready on http://${hostname}:${port} (${dev ? "development" : "production"})`,
  );

  checkAuctions();
  setInterval(checkAuctions, 5000);
});
