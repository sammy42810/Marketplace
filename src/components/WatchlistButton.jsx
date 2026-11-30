'use client';

import {useEffect, useState} from 'react';
import Link from 'next/link';
import {useAuth} from '@/context/AuthContext';
import {authFetch} from '@/lib/authFetch';
import {ROUTES} from '@/lib/routes';

export default function WatchlistButton({listingId, sellerId}) {
  const {user, loading} = useAuth();
  const [meId, setMeId] = useState(null);
  const [watching, setWatching] = useState(false);
  const [checking, setChecking] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (loading) return;

    setMeId(null);
    setWatching(false);
    setError('');

    if (!user) {
      setChecking(false);
      return;
    }

    let cancelled = false;
    setChecking(true);

    async function checkWatchlist() {
      try {
        const [profile, data] = await Promise.all([
          authFetch('/api/me'),
          authFetch('/api/watchlist')
        ]);

        if (!cancelled) {
          setMeId(profile.user.id);
          setWatching(
            data.listings.some(
              (listing) => listing._id === listingId
            )
          );
        }
      } catch (error) {
        if (!cancelled) setError(error.message);
      } finally {
        if (!cancelled) setChecking(false);
      }
    }

    checkWatchlist();

    return () => {
      cancelled = true;
    };
  }, [user, loading, listingId]);

  async function toggleWatchlist() {
    setBusy(true);
    setError('');

    try {
      const data = await authFetch(
        `/api/watchlist/${listingId}`,
        {
          method: watching ? 'DELETE' : 'POST'
        }
      );

      setWatching(data.watching);
    } catch (error) {
      setError(error.message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <button className='btn btn-quiet' disabled>
        Watch
      </button>
    );
  }

  if (!user) {
    return (
      <Link
        href={`${ROUTES.login}?next=${encodeURIComponent(ROUTES.listing(listingId))}`}
        className='btn btn-quiet'
      >
        Watch
      </Link>
    );
  }

  if (meId === sellerId) return null;

  return (
    <div>
      <button
        type='button'
        className='btn btn-quiet'
        onClick={toggleWatchlist}
        disabled={busy || checking || !meId}
        aria-pressed={watching}
      >
        {busy ? 'Updating...' : watching ? 'Unwatch' : 'Watch'}
      </button>

      {error && <p role='alert'>{error}</p>}
    </div>
  );
}