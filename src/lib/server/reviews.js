import {ObjectId} from 'mongodb';
import {HttpError} from './auth.js';
import {getSellerRating} from './listings.js';
import {getDb} from './mongo.js';

const OBJECT_ID = /^[0-9a-f]{24}$/i;
const MAX_COMMENT = 1000;
const PROFILE_LIMIT = 50;

function objectIdOr404(id, label) {
  if (typeof id !== 'string' || !OBJECT_ID.test(id)) throw new HttpError(404, `${label} not found.`);
  return new ObjectId(id);
}

async function reviewsCollection() {
  const reviews = (await getDb()).collection('reviews');
  if (!globalThis.marketplaceReviewIndexes) {
    globalThis.marketplaceReviewIndexes = reviews
      .createIndexes([
        // One review per person per sale. This is what stops a double submit, not the read below.
        {key: {listingId: 1, reviewerId: 1}, unique: true},
        {key: {revieweeId: 1, createdAt: -1, _id: -1}}
      ])
      .catch((error) => {
        globalThis.marketplaceReviewIndexes = null;
        throw error;
      });
  }
  await globalThis.marketplaceReviewIndexes;
  return reviews;
}

// rating: a whole number from 1 to 5. comment: 1 to 1000 characters after trimming.
function validateReview(body) {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Send a JSON object.');
  const unknown = Object.keys(body).find((field) => field !== 'rating' && field !== 'comment');
  if (unknown) throw new HttpError(400, `"${unknown}" is not a review field.`);

  const {rating} = body;
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
    throw new HttpError(400, 'Rating must be a whole number from 1 to 5.');
  }
  const comment = typeof body.comment === 'string' ? body.comment.trim() : '';
  if (!comment) throw new HttpError(400, 'Write a few words about how it went.');
  if (comment.length > MAX_COMMENT) throw new HttpError(400, `Reviews must be ${MAX_COMMENT} characters or fewer.`);
  return {rating, comment};
}

function userSummary(user, id) {
  return user
    ? {_id: user._id.toString(), displayName: user.displayName, photoUrl: user.photoUrl}
    : {_id: id.toString(), displayName: null, photoUrl: null};
}

async function usersById(db, ids) {
  const unique = [...new Set(ids.map(String))].map((id) => new ObjectId(id));
  const users = await db
    .collection('users')
    .find({_id: {$in: unique}}, {projection: {displayName: 1, photoUrl: 1}})
    .toArray();
  return new Map(users.map((user) => [user._id.toString(), user]));
}

// role is what the reviewer was in the sale: 'buyer' or 'seller'.
function publicReview(review, users, listing) {
  return {
    _id: review._id.toString(),
    listingId: review.listingId.toString(),
    reviewerId: review.reviewerId.toString(),
    revieweeId: review.revieweeId.toString(),
    rating: review.rating,
    comment: review.comment,
    createdAt: review.createdAt.toISOString(),
    role: review.role,
    reviewer: userSummary(users.get(review.reviewerId.toString()), review.reviewerId),
    listing: listing ? {_id: listing._id.toString(), title: listing.title} : null
  };
}

// A buyer or seller of a completed sale reviews the other party. The reviewee is never sent by
// the client: it is whichever of sellerId and buyerId the reviewer isn't.
export async function createReview(user, listingIdParam, body) {
  const listingId = objectIdOr404(listingIdParam, 'Listing');
  const {rating, comment} = validateReview(body);

  const db = await getDb();
  const listing = await db
    .collection('listings')
    .findOne({_id: listingId, status: {$ne: 'removed'}}, {projection: {sellerId: 1, buyerId: 1, status: 1, title: 1}});
  if (!listing) throw new HttpError(404, 'Listing not found.');
  if (listing.status !== 'sold' || !listing.buyerId) {
    throw new HttpError(409, 'You can leave a review once the sale is complete.');
  }

  const isSeller = listing.sellerId.equals(user._id);
  const isBuyer = listing.buyerId.equals(user._id);
  if (!isSeller && !isBuyer) throw new HttpError(403, 'Only the buyer and the seller can review this sale.');

  const review = {
    listingId,
    reviewerId: user._id,
    revieweeId: isSeller ? listing.buyerId : listing.sellerId,
    role: isSeller ? 'seller' : 'buyer',
    rating,
    comment,
    createdAt: new Date()
  };

  const reviews = await reviewsCollection();
  try {
    const {insertedId} = await reviews.insertOne(review);
    review._id = insertedId;
  } catch (error) {
    if (error?.code === 11000) throw new HttpError(409, 'You already reviewed this sale.');
    throw error;
  }
  return publicReview(review, new Map([[user._id.toString(), user]]), listing);
}

// The (at most two) reviews left on one sale. Public, like the profile list.
export async function listListingReviews(listingIdParam) {
  const listingId = objectIdOr404(listingIdParam, 'Listing');
  const db = await getDb();
  const listing = await db
    .collection('listings')
    .findOne({_id: listingId, status: {$ne: 'removed'}}, {projection: {title: 1}});
  if (!listing) throw new HttpError(404, 'Listing not found.');

  const found = await (await reviewsCollection()).find({listingId}).sort({createdAt: 1, _id: 1}).toArray();
  const users = await usersById(db, found.map((review) => review.reviewerId));
  return found.map((review) => publicReview(review, users, listing));
}

// Reviews a user has received, newest first, with their average rating over all of them.
export async function listUserReviews(userIdParam) {
  const revieweeId = objectIdOr404(userIdParam, 'User');
  const db = await getDb();
  const exists = await db.collection('users').countDocuments({_id: revieweeId}, {limit: 1});
  if (!exists) throw new HttpError(404, 'User not found.');

  const [found, rating] = await Promise.all([
    (await reviewsCollection()).find({revieweeId}).sort({createdAt: -1, _id: -1}).limit(PROFILE_LIMIT).toArray(),
    getSellerRating(userIdParam)
  ]);

  const [users, listings] = await Promise.all([
    usersById(db, found.map((review) => review.reviewerId)),
    db
      .collection('listings')
      .find({_id: {$in: found.map((review) => review.listingId)}}, {projection: {title: 1, status: 1}})
      .toArray()
  ]);
  const listingMap = new Map(listings.filter((l) => l.status !== 'removed').map((l) => [l._id.toString(), l]));

  return {
    reviews: found.map((review) => publicReview(review, users, listingMap.get(review.listingId.toString()))),
    rating
  };
}
