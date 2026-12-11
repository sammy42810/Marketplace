import {ObjectId} from 'mongodb';
import {getDb} from './mongo.js';
import {cardListing} from './listings.js';
import {searchListings} from '../search/search.js';

const CARD_FIELDS = {
  title: 1,
  price: 1,
  condition: 1,
  category: 1,
  zip: 1,
  saleType: 1,
  status: 1,
  startsAt: 1,
  endsAt: 1,
  currentBid: 1,
  createdAt: 1,
  photos: {$slice: 1}
};

export async function searchListingsForPage(params) {
  const {listings: hits, page, limit, total} = await searchListings(params);

  if (hits.length === 0) {
    return {listings: [], page, limit, total};
  }

  const db = await getDb();
  const docs = await db
    .collection('listings')
    .find({_id: {$in: hits.map((hit) => new ObjectId(hit._id))}})
    .project(CARD_FIELDS)
    .toArray();

  const byId = new Map(docs.map((doc) => [doc._id.toString(), doc]));
  const listings = hits
    .map((hit) => byId.get(hit._id))
    .filter(Boolean)
    .map(cardListing);

  return {listings, page, limit, total};
}
