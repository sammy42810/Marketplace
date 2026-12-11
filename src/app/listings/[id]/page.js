import {cache} from 'react';
import {ObjectId} from 'mongodb';
import Link from 'next/link';
import {notFound} from 'next/navigation';
import MessageSellerButton from '@/components/MessageSellerButton';
import WatchlistButton from '@/components/WatchlistButton';
import EditListingButton from '@/components/EditListingButton';
import {HttpError} from '@/lib/server/auth';
import {getBidHistory} from '@/lib/server/bids';
import {getListing, getSellerRating} from '@/lib/server/listings';
import {getProfile} from '@/lib/server/profiles';
import {ROUTES} from '@/lib/routes';
import {formatLabel, formatPrice} from '@/lib/format';
import BidPanel from './BidPanel';
import Gallery from './Gallery';
import OfferPanel from './OfferPanel';
import ReviewPanel from './ReviewPanel';
import styles from './listing.module.css';


export const dynamic = 'force-dynamic';

const dateOnly = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeZone: 'America/New_York'
});

const loadListing = cache(async (id) => {
  try {
    return {listing: await getListing(id), failed: false};
  } catch (error) {
    if (error instanceof HttpError && error.status === 404) notFound();
    console.error('Listing failed to load:', error.message);
    return {listing: null, failed: true};
  }
});

export async function generateMetadata({params}) {
  const {id} = await params;
  const {listing} = await loadListing(id);
  return listing
    ? {title: listing.title, description: listing.description?.slice(0, 160)}
    : {title: 'Listing'};
}

function saleState(listing, now) {
  if (listing.status === 'sold') return 'sold';
  if (listing.saleType !== 'auction') return 'offer';
  if (listing.startsAt && new Date(listing.startsAt) > now) return 'upcoming';
  if (!listing.endsAt || new Date(listing.endsAt) <= now) return 'ended';
  return 'live';
}

function SellerCard({seller, rating}) {
  if (!seller) {
    return (
      <div className={styles.seller}>
        <span className={styles.avatar} aria-hidden='true'>?</span>
        <div>
          <p className={styles.sellerName}>Unknown seller</p>
        </div>
      </div>
    );
  }

  const name = seller.displayName || 'Seller';

  return (
    <div className={styles.seller}>
      {seller.photoUrl ? (
        <img
          className={styles.avatar}
          src={seller.photoUrl}
          alt=''
          width={48}
          height={48}
          referrerPolicy='no-referrer'
        />
      ) : (
        <span className={styles.avatar} aria-hidden='true'>
          {name.charAt(0).toUpperCase()}
        </span>
      )}
      <div>
        <p className={styles.sellerLabel}>Sold by</p>
        <Link
          href={ROUTES.profile(seller._id)}
          className={styles.sellerName}
        >
          {name}
        </Link>
        <p className={styles.rating}>
          {rating.count > 0 ? (
            <>
              <span className={styles.stars} aria-hidden='true'>
                ★
              </span>
              <strong>{rating.average.toFixed(1)}</strong>
              <span className='sr-only'> out of 5</span>
              {' '}({rating.count} {rating.count === 1 ? 'review' : 'reviews'})
            </>
          ) : (
            'No reviews yet'
          )}
        </p>
      </div>
    </div>
  );
}

export default async function ListingPage({params}) {
  const {id} = await params;
  const {listing, failed} = await loadListing(id);

  if (failed) {
    return (
      <div className={styles.notice} role='alert'>
        <p>This listing couldn&apos;t load right now.</p>
        <a href={ROUTES.listing(id)} className='btn btn-quiet'>
          Try again
        </a>
      </div>
    );
  }

  const now = new Date();
  const state = saleState(listing, now);
  const completedSale = state === 'sold' && listing.buyerId;
  const isAuction = listing.saleType === 'auction';
  const [rating, buyer, bids] = await Promise.all([
    getSellerRating(listing.seller?._id).catch(() => ({average: null, count: 0})),
    completedSale ? getProfile(String(listing.buyerId)).catch(() => null) : null,
    isAuction ? getBidHistory(new ObjectId(listing._id)).catch(() => []) : null
  ]);

  const shownPrice = state === 'sold' && listing.soldPrice != null
    ? listing.soldPrice
    : listing.price;
  const time = (value) => (value ? new Date(value).getTime() : null);

  const secondaryActions = (
    <div className={styles.secondary}>
      <MessageSellerButton
        listingId={listing._id}
        sellerId={listing.sellerId}
      />
      <WatchlistButton
        listingId={listing._id}
        sellerId={listing.sellerId}
      />
    </div>
  );

  return (
    <>
      {state === 'sold' && (
        <p className={`${styles.banner} ${styles.bannerSold}`} role='status'>
          This item has been sold.
        </p>
      )}

      {state === 'ended' && (
        <p className={`${styles.banner} ${styles.bannerEnded}`} role='status'>
          This auction has ended.
        </p>
      )}

      <div className={styles.layout}>
        <div className={styles.media}>
          <Gallery photos={listing.photos ?? []} title={listing.title} />
        </div>

        <aside className={styles.panel}>
          <div className={styles.tags}>
            {listing.category && (
              <Link
                href={ROUTES.category(listing.category)}
                className={styles.tagLink}
              >
                {formatLabel(listing.category)}
              </Link>
            )}

            {listing.condition && (
              <span className={styles.tagPlain}>
                {formatLabel(listing.condition)}
              </span>
            )}

            {isAuction && (
              <span className={styles.tagAuction}>Auction</span>
            )}
          </div>

          <h1 className={styles.title}>{listing.title}</h1>

          {isAuction ? (
            <BidPanel
              listingId={listing._id}
              sellerId={listing.sellerId}
              status={listing.status}
              price={listing.price}
              minIncrement={listing.minIncrement}
              startsAt={time(listing.startsAt)}
              endsAt={time(listing.endsAt)}
              currentBid={listing.currentBid ?? null}
              currentBidder={listing.currentBidder}
              soldPrice={listing.soldPrice ?? null}
              initialBids={bids}
              renderedAt={now.getTime()}
            >
              {state !== 'sold' && secondaryActions}
            </BidPanel>
          ) : (
            <>
              <div className={styles.priceBlock}>
                <span className={styles.priceLabel}>
                  {state === 'sold' ? 'Sold for' : 'Price'}
                </span>
                <span className={styles.price}>
                  {formatPrice(shownPrice)}
                </span>
              </div>

              {state === 'offer' && (
                <OfferPanel
                  listingId={listing._id}
                  sellerId={listing.sellerId}
                  price={listing.price}
                >
                  {secondaryActions}
                </OfferPanel>
              )}
            </>
            )}
          {listing.status === 'active' && listing.currentBid == null && (
            <EditListingButton
              listingId={listing._id}
              sellerId={listing.sellerId}
              />
            )}
          <SellerCard seller={listing.seller} rating={rating} />
        </aside>

        <div className={styles.about}>
          <section aria-labelledby='listing-description'>
            <h2 id='listing-description'>Description</h2>
            <p className={styles.description}>{listing.description}</p>
          </section>

          <section aria-labelledby='listing-details'>
            <h2 id='listing-details'>Details</h2>

            <dl className={styles.details}>
              {listing.category && (
                <div>
                  <dt>Category</dt>
                  <dd>{formatLabel(listing.category)}</dd>
                </div>
              )}

              {listing.condition && (
                <div>
                  <dt>Condition</dt>
                  <dd>{formatLabel(listing.condition)}</dd>
                </div>
              )}

              <div>
                <dt>Sale type</dt>
                <dd>{formatLabel(listing.saleType)}</dd>
              </div>

              {listing.zip && (
                <div>
                  <dt>Location</dt>
                  <dd>ZIP {listing.zip}</dd>
                </div>
              )}

              <div>
                <dt>Listed</dt>
                <dd>
                  <time dateTime={new Date(listing.createdAt).toISOString()}>
                    {dateOnly.format(new Date(listing.createdAt))}
                  </time>
                </dd>
              </div>
            </dl>
          </section>

          {completedSale && (
            <ReviewPanel
              listingId={listing._id}
              sellerId={listing.sellerId}
              buyerId={String(listing.buyerId)}
              sellerName={listing.seller?.displayName}
              buyerName={buyer?.displayName}
            />
          )}
        </div>
      </div>
    </>
  );
}