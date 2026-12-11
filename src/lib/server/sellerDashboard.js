import {getDb} from './mongo.js';
import {publicOffer} from './offers.js';

// A seller with more listings than this sees the newest ones.
const DASHBOARD_LIMIT = 200;

const FIELDS = {
  title: 1,
  saleType: 1,
  status: 1,
  price: 1,
  startsAt: 1,
  endsAt: 1,
  currentBid: 1,
  soldPrice: 1,
  soldAt: 1,
  createdAt: 1,
  photos: {$slice: 1}
};

// GET /api/me/listings: the seller's listings, with bid counts for auctions and the pending
// offers on fixed-price listings that are still for sale.
export async function getSellerDashboard(user) {
  const db = await getDb();
  const listings = await db
    .collection('listings')
    .find({sellerId: user._id, status: {$ne: 'removed'}})
    .project(FIELDS)
    .sort({createdAt: -1, _id: -1})
    .limit(DASHBOARD_LIMIT)
    .toArray();

  const auctionIds = listings.filter((listing) => listing.saleType === 'auction').map((listing) => listing._id);
  const forSaleIds = listings
    .filter((listing) => listing.saleType === 'offer' && listing.status === 'active')
    .map((listing) => listing._id);

  const [bidCounts, offers] = await Promise.all([
    db
      .collection('bids')
      .aggregate([{$match: {listingId: {$in: auctionIds}}}, {$group: {_id: '$listingId', count: {$sum: 1}}}])
      .toArray(),
    db
      .collection('offers')
      .find({listingId: {$in: forSaleIds}, status: 'pending'})
      .sort({amount: -1, createdAt: 1})
      .toArray()
  ]);

  const buyerIds = [...new Map(offers.map((offer) => [offer.buyerId.toString(), offer.buyerId])).values()];
  const buyers = await db
    .collection('users')
    .find({_id: {$in: buyerIds}}, {projection: {displayName: 1, photoUrl: 1}})
    .toArray();
  const buyerById = new Map(
    buyers.map((buyer) => [
      buyer._id.toString(),
      {_id: buyer._id.toString(), displayName: buyer.displayName ?? null, photoUrl: buyer.photoUrl ?? null}
    ])
  );
  const bidCountById = new Map(bidCounts.map((row) => [row._id.toString(), row.count]));

  return {
    listings: listings.map(({photos, ...listing}) => {
      const id = listing._id.toString();
      return {
        ...listing,
        _id: id,
        thumb: photos?.[0]?.thumb ?? null,
        bidCount: listing.saleType === 'auction' ? (bidCountById.get(id) ?? 0) : null,
        pendingOffers:
          listing.saleType === 'offer'
            ? offers
                .filter((offer) => offer.listingId.equals(listing._id))
                .map((offer) => publicOffer(offer, buyerById.get(offer.buyerId.toString()) ?? null))
            : null
      };
    }),
    serverTime: Date.now()
  };
}
