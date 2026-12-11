import { ObjectId } from "mongodb";
import { HttpError, withErrors, withUser } from "@/lib/server/auth";
import { getDb, getMongoClient } from "@/lib/server/mongo";
import { getBidHistory, minimumBid, publicBid } from "@/lib/server/bids";
import { createNotification } from "@/lib/server/notifications";
import { rateLimit } from "@/lib/server/rateLimit";
import { emitToAuction } from "@/lib/server/realtime";

export const runtime = "nodejs";

// check why a bid was rejected and return the reason
async function notifyRejectedBid(listings, listingId, userId, amount, now) {
  const listing = await listings.findOne({ _id: listingId });

  if (!listing) throw new HttpError(404, "Listing not found.");

  if (listing.saleType !== "auction" || listing.status !== "active") {
    throw new HttpError(409, "This auction is not live.");
  }

  if (listing.startsAt && listing.startsAt > now) {
    throw new HttpError(409, "This auction has not started yet.");
  }

  if (!(listing.endsAt instanceof Date) || listing.endsAt <= now) {
    throw new HttpError(409, "This auction has ended.");
  }

  if (String(listing.sellerId) === String(userId)) {
    throw new HttpError(403, "You cannot bid on your own listing.");
  }

  if (
    !Number.isFinite(listing.price) ||
    !Number.isFinite(listing.minIncrement) ||
    listing.minIncrement <= 0
  ) {
    throw new HttpError(409, "This auction is not configured for bidding yet.");
  }

  if (amount < minimumBid(listing)) {
    throw new HttpError(
      409,
      `Bid must be at least $${minimumBid(listing).toFixed(2)}.`,
    );
  }

  throw new HttpError(409, "Bid could not be accepted. Please try again.");
}

export const POST = withUser(async (request, context, user) => {
  const { id } = await context.params;

  if (typeof id !== "string" || !/^[0-9a-f]{24}$/i.test(id)) {
    throw new HttpError(400, "Invalid listing ID.");
  }

  rateLimit("bid", user._id, {
    limit: 5,
    windowMs: 10_000,
    message: "Too many bids. Please try again in a few seconds.",
  });

  const body = await request.json().catch(() => null);
  const amount = body?.amount;

  if (
    typeof amount !== "number" ||
    !Number.isFinite(amount) ||
    amount <= 0 ||
    amount > 1000000000 ||
    Math.abs(Math.round(amount * 100) - amount * 100) > 1e-6
  ) {
    throw new HttpError(
      400,
      "Amount must be a positive number with at most two decimal places.",
    );
  }

  const listingId = new ObjectId(id);
  const db = await getDb();
  const client = await getMongoClient();
  const listings = db.collection("listings");
  let now = new Date();

  const session = client.startSession();
  let transactionResult;

  try {
    // update the highest bid and save the bid together in a transaction
    transactionResult = await session.withTransaction(
      async () => {
        now = new Date();
        const previousListing = await listings.findOneAndUpdate(
          {
            _id: listingId,
            saleType: "auction",
            status: "active",
            endsAt: { $gt: now },
            $or: [{ startsAt: null }, { startsAt: { $lte: now } }],
            sellerId: { $ne: user._id },
            price: { $type: "number" },
            minIncrement: { $type: "number", $gt: 0 },
            $expr: {
              $gte: [
                amount,
                {
                  $round: [
                    {
                      $add: [
                        { $ifNull: ["$currentBid", "$price"] },
                        "$minIncrement",
                      ],
                    },
                    2,
                  ],
                },
              ],
            },
          },
          {
            $set: {
              currentBid: amount,
              currentBidder: user._id,
              updatedAt: now,
            },
          },
          { returnDocument: "before", session },
        );

        if (!previousListing) return null;

        // save the accepted bid in the same transaction
        const bid = {
          listingId,
          bidderId: user._id,
          amount,
          createdAt: now,
        };

        const res = await db.collection("bids").insertOne(bid, { session });

        return { previousListing, bid: { ...bid, _id: res.insertedId } };
      },
      { writeConcern: { w: "majority" } },
    );
  } finally {
    await session.endSession();
  }

  if (!transactionResult) {
    await notifyRejectedBid(listings, listingId, user._id, amount, now);
  }

  const { previousListing, bid } = transactionResult;
  const saved = publicBid(bid, user);

  // notify everyone viewing this auction, after the transaction has committed
  emitToAuction(listingId, "auction:bid", {
    listingId: saved.listingId,
    amount,
    bidderId: saved.bidderId,
    bid: saved,
    minimumBid: minimumBid({ ...previousListing, currentBid: amount }),
  });

  // notify the previous highest bidder of the new bid
  const previousBidderId = previousListing.currentBidder;

  if (previousBidderId && String(previousBidderId) !== String(user._id)) {
    try {
      await createNotification({
        userId: previousBidderId,
        type: "outbid",
        listingId,
        actorId: user._id,
        message: `You have been outbid. The new highest bid is $${amount.toFixed(2)}.`,
      });
    } catch (error) {
      console.error("Could not create outbid notification:", error);
    }
  }

  return Response.json({ bid: saved, currentBid: amount }, { status: 201 });
});

export const GET = withErrors(async (request, context) => {
  const { id } = await context.params;

  if (typeof id !== "string" || !/^[0-9a-f]{24}$/i.test(id)) {
    throw new HttpError(400, "Invalid listing ID.");
  }

  const db = await getDb();
  const listingId = new ObjectId(id);

  const listing = await db.collection("listings").findOne({
    _id: listingId,
    status: { $ne: "removed" },
  });

  if (!listing) throw new HttpError(404, "Listing not found.");

  if (listing.saleType !== "auction")
    throw new HttpError(400, "This listing is not an auction.");

  // newest first. serverTime lets viewers without a socket (signed out) correct their clock.
  const bids = await getBidHistory(listingId);

  return Response.json(
    { bids, serverTime: Date.now() },
    { headers: { "Cache-Control": "no-store" } },
  );
});