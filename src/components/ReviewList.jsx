import Link from 'next/link';
import {ROUTES} from '@/lib/routes';
import styles from './ReviewList.module.css';

const reviewDate = new Intl.DateTimeFormat('en-US', {dateStyle: 'medium', timeZone: 'America/New_York'});

function Stars({rating}) {
  return (
    <span className={styles.stars} role='img' aria-label={`${rating} out of 5 stars`}>
      {'★'.repeat(rating)}
      <span className={styles.off}>{'★'.repeat(5 - rating)}</span>
    </span>
  );
}

// reviews come from GET /api/users/:id/reviews or /api/listings/:id/reviews.
// showListing adds a link to the sale each review is about (the profile page wants it).
export default function ReviewList({reviews, showListing = false}) {
  return (
    <ul className={styles.list}>
      {reviews.map((review) => (
        <li key={review._id} className={styles.item}>
          <div className={styles.head}>
            <Stars rating={review.rating} />
            <time className={styles.date} dateTime={review.createdAt}>
              {reviewDate.format(new Date(review.createdAt))}
            </time>
          </div>
          <p className={styles.comment}>{review.comment}</p>
          <p className={styles.by}>
            <Link href={ROUTES.profile(review.reviewer._id)}>{review.reviewer.displayName || 'Member'}</Link>
            {review.role === 'seller' ? ', the seller' : ', the buyer'}
            {showListing && review.listing && (
              <>
                {' · '}
                <Link href={ROUTES.listing(review.listing._id)}>{review.listing.title}</Link>
              </>
            )}
          </p>
        </li>
      ))}
    </ul>
  );
}
