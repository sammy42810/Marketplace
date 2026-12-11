'use client';

import {useEffect, useState} from 'react';
import Link from 'next/link';
import {useAuth} from '@/context/AuthContext';
import {authFetch} from '@/lib/authFetch';

export default function EditListingButton({listingId, sellerId}) {
  const {user, loading} = useAuth();
  const [owner, setOwner] = useState(false);

  useEffect(() => {
    setOwner(false);

    if (loading || !user) return;

    let cancelled = false;

    async function checkOwner() {
      try {
        const data = await authFetch('/api/me');

        if (!cancelled) {
          setOwner(data.user.id === sellerId);
        }
      } catch {
        if (!cancelled) setOwner(false);
      }
    }

    checkOwner();

    return () => {
      cancelled = true;
    };
  }, [user, loading, sellerId]);

  if (loading || !user || !owner) return null;

  return (
    <Link
      href={`/listings/${listingId}/edit`}
      className="btn btn-quiet"
    >
      Edit listing
    </Link>
  );
}