'use client';

import {useEffect, useState} from 'react';
import Link from 'next/link';
import {useAuth} from '@/context/AuthContext';
import {authFetch} from '@/lib/authFetch';
import styles from './Watchlist.module.css';

export default function WatchlistPage() {
  const {user, loading: authLoading} = useAuth();
  const [listings, setListings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(null);

  useEffect(() => {
    if (authLoading) return;

    setListings([]);
    setError('');

    if (!user) {
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);

    async function loadWatchlist() {
      try {
        const data = await authFetch('/api/watchlist');

        if (!cancelled) {
          setListings(data.listings);
        }
      } catch (error) {
        if (!cancelled) setError(error.message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadWatchlist();

    return () => {
      cancelled = true;
    };
  }, [user, authLoading]);

  async function removeListing(id) {
    setRemoving(id);
    setError('');

    try {
      await authFetch(`/api/watchlist/${id}`, {
        method: 'DELETE'
      });

      setListings((previous) =>
        previous.filter((listing) => listing._id !== id)
      );
    } catch (error) {
      setError(error.message);
    } finally {
      setRemoving(null);
    }
  }

  if (authLoading) {
    return <p>Loading...</p>;
  }

  if (!user) {
    return (
      <main className={styles.container}>
        <h1>My Watchlist</h1>
        <p>Please log in to view your watchlist.</p>
        <Link href="/login?next=%2Fwatchlist">
          Log in
        </Link>
      </main>
    );
  }

  return (
    <main className={styles.container}>
      <h1>My Watchlist</h1>
      <p>Keep track of listings you are interested in.</p>

      {loading && <p>Loading watchlist...</p>}

      {error && <p className={styles.error}>{error}</p>}

      {!loading && !error && listings.length === 0 && (
        <div className={styles.empty}>
          <p>Your watchlist is empty.</p>
          <Link href="/">Browse listings</Link>
        </div>
      )}

      <div className={styles.grid}>
        {listings.map((listing) => (
          <div className={styles.card} key={listing._id}>
            <Link href={`/listings/${listing._id}`}>
              <h2>{listing.title}</h2>
            </Link>

            <p className={styles.price}>
              ${listing.price.toFixed(2)}
            </p>

            <p>Condition: {listing.condition}</p>
            <p>Status: {listing.status}</p>

            <button
              type="button"
              onClick={() => removeListing(listing._id)}
              disabled={removing !== null}
            >
              {removing === listing._id
                ? 'Removing...'
                : 'Remove from watchlist'}
            </button>
          </div>
        ))}
      </div>
    </main>
  );
}