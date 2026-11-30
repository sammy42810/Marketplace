import {ObjectId} from 'mongodb';
import {HttpError} from './auth.js';
import {getDb} from './mongo.js';
import {createNotification} from './notifications.js';

function listingObjectId(id) {
  if (typeof id !== 'string' || !/^[0-9a-f]{24}$/i.test(id)) {
    throw new HttpError(404, 'Listing not found.');
  }
  return new ObjectId(id);
}

async function watchlistCollection() {
  const db = await getDb();
  const watchlist = db.collection('watchlist');

  await watchlist.createIndex(
    {userId: 1, listingId: 1},
    {unique: true}
  );

  await watchlist.createIndex({listingId: 1});

  return watchlist;
}

export async function addToWatchlist(id, user) {
  const listingId = listingObjectId(id);
  const db = await getDb();

  const listing = await db.collection('listings').findOne({
    _id: listingId,
    status: 'active'
  });

  if (!listing) {
    throw new HttpError(404, 'Listing not found.');
  }

  if (listing.sellerId.equals(user._id)) {
    throw new HttpError(400, 'You cannot watch your own listing.');
  }

  const watchlist = await watchlistCollection();

  await watchlist.updateOne(
    {userId: user._id, listingId},
    {$setOnInsert: {createdAt: new Date()}},
    {upsert: true}
  );

  return {watching: true};
}

export async function removeFromWatchlist(id, user) {
  const listingId = listingObjectId(id);
  const watchlist = await watchlistCollection();

  await watchlist.deleteOne({
    userId: user._id,
    listingId
  });

  return {watching: false};
}

export async function getWatchlist(user) {
  const watchlist = await watchlistCollection();

  const listings = await watchlist.aggregate([
    {$match: {userId: user._id}},
    {$sort: {createdAt: -1}},
    {
      $lookup: {
        from: 'listings',
        localField: 'listingId',
        foreignField: '_id',
        as: 'listing'
      }
    },
    {$unwind: '$listing'},
    {$match: {'listing.status': {$ne: 'removed'}}},
    {$replaceRoot: {newRoot: '$listing'}}
  ]).toArray();

  return {
    listings: listings.map((listing) => ({
      ...listing,
      _id: listing._id.toString(),
      sellerId: listing.sellerId.toString(),
      currentBidder: listing.currentBidder?.toString() ?? null
    }))
  };
}

export async function notifyPriceDrop(previous, updated) {
  if (updated.price >= previous.price) return;

  try {
    const watchlist = await watchlistCollection();

    const watchers = await watchlist.find({
      listingId: updated._id
    }).toArray();

    await Promise.allSettled(
      watchers.map(async (watcher) => {
        try {
          await createNotification({
            userId: watcher.userId,
            type: 'price_drop',
            listingId: updated._id,
            actorId: updated.sellerId,
            message: `"${updated.title}" dropped from $${previous.price.toFixed(2)} to $${updated.price.toFixed(2)}.`
          });
        } catch (error) {
          console.error('Price drop notification failed:', error);
        }
      })
    );
  } catch (error) {
    console.error('Could not notify watchers:', error);
  }
}