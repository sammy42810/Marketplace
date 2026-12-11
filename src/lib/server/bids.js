import { getDb } from "./mongo.js";

// The bid panel shows this many; older bids are never needed to place a new one.
export const BID_HISTORY_LIMIT = 100;

// The lowest amount the bid route accepts next. Mirrors the $expr in POST /api/listings/:id/bids.
export function minimumBid(listing) {
  const current = listing.currentBid ?? listing.price;
  return Math.round((current + listing.minIncrement) * 100) / 100;
}

// One bid as the API and the auction:bid event send it.
export function publicBid(bid, bidder) {
  return {
    _id: bid._id.toString(),
    listingId: bid.listingId.toString(),
    bidderId: bid.bidderId.toString(),
    amount: bid.amount,
    createdAt: bid.createdAt.toISOString(),
    bidder: bidder ? { _id: bidder._id.toString(), displayName: bidder.displayName ?? null } : null,
  };
}

// Newest first, each with the bidder's public name.
export async function getBidHistory(listingId) {
  const db = await getDb();
  const bids = await db
    .collection("bids")
    .find({ listingId })
    .sort({ createdAt: -1, _id: -1 })
    .limit(BID_HISTORY_LIMIT)
    .toArray();

  const bidderIds = [...new Map(bids.map((bid) => [bid.bidderId.toString(), bid.bidderId])).values()];
  const bidders = bidderIds.length
    ? await db
        .collection("users")
        .find({ _id: { $in: bidderIds } }, { projection: { displayName: 1 } })
        .toArray()
    : [];
  const byId = new Map(bidders.map((user) => [user._id.toString(), user]));

  return bids.map((bid) => publicBid(bid, byId.get(bid.bidderId.toString())));
}
