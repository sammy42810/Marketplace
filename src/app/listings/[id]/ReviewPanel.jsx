'use client';

import {useEffect, useState} from 'react';
import {useRouter} from 'next/navigation';
import ReviewList from '@/components/ReviewList';
import {useAuth} from '@/context/AuthContext';
import {authFetch} from '@/lib/authFetch';
import styles from './ReviewPanel.module.css';

const MAX_COMMENT = 1000;
const STAR_WORDS = ['', 'Poor', 'Fair', 'Good', 'Very good', 'Excellent'];

function ReviewForm({listingId, otherName, onSaved}) {
  const [rating, setRating] = useState(0);
  const [comment, setComment] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    event.preventDefault();
    if (!rating) return setError('Pick a star rating.');
    if (!comment.trim()) return setError('Write a few words about how it went.');
    setBusy(true);
    setError(null);
    try {
      const {review} = await authFetch(`/api/listings/${listingId}/reviews`, {
        method: 'POST',
        body: JSON.stringify({rating, comment})
      });
      onSaved(review);
    } catch (caught) {
      setError(caught.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className={styles.form} onSubmit={submit} noValidate>
      <fieldset className={styles.stars}>
        <legend className={styles.label}>Rate {otherName}</legend>
        {[1, 2, 3, 4, 5].map((value) => (
          <label key={value} className={styles.star} data-on={value <= rating ? 'true' : undefined}>
            <input
              type='radio'
              name='rating'
              value={value}
              checked={rating === value}
              onChange={() => setRating(value)}
              className='sr-only'
            />
            <span aria-hidden='true'>★</span>
            <span className='sr-only'>
              {value} {value === 1 ? 'star' : 'stars'}
            </span>
          </label>
        ))}
        <span className={styles.word}>{STAR_WORDS[rating]}</span>
      </fieldset>
      <label className={styles.label} htmlFor='review-comment'>
        Your review
      </label>
      <textarea
        id='review-comment'
        className={styles.textarea}
        rows={4}
        maxLength={MAX_COMMENT}
        value={comment}
        onChange={(event) => setComment(event.target.value)}
        placeholder='Was the item as described? Was pickup easy?'
      />
      <p className={styles.hint}>
        {comment.length}/{MAX_COMMENT}. Reviews are public and can&apos;t be changed later.
      </p>
      {error && (
        <p className={styles.error} role='alert'>
          {error}
        </p>
      )}
      <button type='submit' className='btn btn-primary' disabled={busy}>
        {busy ? 'Posting...' : 'Post review'}
      </button>
    </form>
  );
}

// Shown on a sold listing. Everyone sees the reviews left on the sale; the buyer and the seller
// each get a form to review the other until they have.
export default function ReviewPanel({listingId, sellerId, buyerId, sellerName, buyerName}) {
  const router = useRouter();
  const {user} = useAuth();
  const [reviews, setReviews] = useState(null);
  const [meId, setMeId] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    authFetch(`/api/listings/${listingId}/reviews`).then(
      (data) => !cancelled && setReviews(data.reviews),
      () => !cancelled && setError('Reviews couldn’t load right now.')
    );
    return () => {
      cancelled = true;
    };
  }, [listingId]);

  useEffect(() => {
    if (!user) {
      setMeId(null);
      return undefined;
    }
    let cancelled = false;
    authFetch('/api/me').then(
      ({user: me}) => !cancelled && setMeId(me.id),
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, [user]);

  const isSeller = meId === sellerId;
  const isBuyer = meId === buyerId;

  // Notifications link to #review, but the panel only appears once the reviews load.
  const shown = Boolean(reviews || error);
  useEffect(() => {
    if (shown && window.location.hash === '#review') document.getElementById('review')?.scrollIntoView();
  }, [shown, meId]);

  const mine = reviews?.find((review) => review.reviewerId === meId);
  const canReview = (isSeller || isBuyer) && reviews && !mine;
  const otherName = isSeller ? buyerName || 'the buyer' : sellerName || 'the seller';

  const saved = (review) => {
    setReviews((current) => [...(current ?? []), review]);
    router.refresh(); // the seller card's average comes from the server
  };

  if (!reviews && !error) return null;
  if (reviews?.length === 0 && !isSeller && !isBuyer) return null;

  return (
    <section id='review' aria-labelledby='listing-reviews' className={styles.panel}>
      <h2 id='listing-reviews'>Reviews of this sale</h2>
      {error && <p className={styles.hint}>{error}</p>}
      {canReview && <ReviewForm listingId={listingId} otherName={otherName} onSaved={saved} />}
      {mine && <p className={styles.done}>Thanks, your review is posted.</p>}
      {reviews?.length > 0 && <ReviewList reviews={reviews} />}
    </section>
  );
}
