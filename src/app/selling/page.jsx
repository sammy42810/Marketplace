'use client';

import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import Link from 'next/link';
import {useAuth} from '@/context/AuthContext';
import {authFetch} from '@/lib/authFetch';
import {auctionPhase, formatCountdown} from '@/lib/auction';
import {formatPrice} from '@/lib/format';
import {ROUTES} from '@/lib/routes';
import {getClockOffset, getSocket, isClockSynced, onClockSync, syncClock} from '@/lib/socketClient';
import {SellerOffer} from '../listings/[id]/OfferPanel';
import styles from './Selling.module.css';

// The auction job opens and closes auctions every 5 seconds; reload until it has.
const SETTLE_MS = 5_000;
const RESYNC_MS = 60_000;
const URGENT_MS = 60 * 60 * 1000;

const absolute = new Intl.DateTimeFormat('en-US', {month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit'});

const time = (value) => (value ? Date.parse(value) : null);

// live, upcoming, opening, closing or ended for auctions; offer or ended for fixed-price listings.
function phaseOf(listing, now) {
  if (listing.saleType !== 'auction') return listing.status === 'sold' ? 'ended' : 'offer';
  return auctionPhase({status: listing.status, startsAt: time(listing.startsAt), endsAt: time(listing.endsAt)}, now);
}

// Server time, ticking every second. Uses the socket's clock offset (KAN-29) once there is one,
// and until then the offset measured from the dashboard response's serverTime.
function useServerNow() {
  const offset = useRef(isClockSynced() ? getClockOffset() : 0);
  const [now, setNow] = useState(() => Date.now() + offset.current);

  useEffect(() => {
    const tick = () => setNow(Date.now() + offset.current);
    const timer = setInterval(tick, 1000);
    const unsubscribe = onClockSync((measured) => {
      offset.current = measured;
      tick();
    });
    return () => {
      clearInterval(timer);
      unsubscribe();
    };
  }, []);

  const correct = useCallback((serverTime, sentAt, receivedAt) => {
    if (isClockSynced() || typeof serverTime !== 'number') return;
    offset.current = serverTime + (receivedAt - sentAt) / 2 - receivedAt;
    setNow(Date.now() + offset.current);
  }, []);

  return [now, correct];
}

function Stat({label, urgent, children}) {
  return (
    <div className={styles.stat} data-urgent={urgent || undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

// "End early" and "Mark sold": a button, then a confirmation, then a POST.
function ConfirmAction({label, question, confirmLabel, busyLabel, url, onDone}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await authFetch(url, {method: 'POST'});
      await onDone();
    } catch (caught) {
      setError(caught.message);
      setConfirming(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {confirming ? (
        <div className={styles.confirm}>
          <p>{question}</p>
          <div className={styles.confirmButtons}>
            <button type='button' className='btn btn-primary' onClick={run} disabled={busy}>
              {busy ? busyLabel : confirmLabel}
            </button>
            <button type='button' className='btn btn-quiet' onClick={() => setConfirming(false)} disabled={busy}>
              Back
            </button>
          </div>
        </div>
      ) : (
        <button type='button' className='btn btn-quiet' onClick={() => setConfirming(true)}>
          {label}
        </button>
      )}
      {error && (
        <p className={styles.error} role='alert'>
          {error}
        </p>
      )}
    </>
  );
}

function Row({listing, meta, stats, actions, children}) {
  return (
    <li className={styles.row}>
      {listing.thumb ? (
        <img className={styles.thumb} src={listing.thumb} alt='' width={64} height={64} loading='lazy' />
      ) : (
        <span className={styles.thumb} aria-hidden='true' />
      )}
      <div className={styles.main}>
        <Link href={ROUTES.listing(listing._id)} className={styles.title}>
          {listing.title}
        </Link>
        <p className={styles.meta}>{meta}</p>
      </div>
      <dl className={styles.stats}>{stats}</dl>
      <div className={styles.actions}>{actions}</div>
      {children}
    </li>
  );
}

function AuctionRow({listing, phase, now, onDone}) {
  const hasBid = listing.currentBid != null;
  const startsAt = time(listing.startsAt);
  const endsAt = time(listing.endsAt);

  const meta =
    phase === 'ended'
      ? `Ended ${absolute.format(endsAt)}`
      : phase === 'upcoming' || phase === 'opening'
        ? `Opens ${absolute.format(startsAt)}`
        : `Ends ${absolute.format(endsAt)}`;

  let price;
  if (listing.status === 'sold') price = <Stat label='Sold for'>{formatPrice(listing.soldPrice)}</Stat>;
  else if (phase === 'ended') price = <Stat label='Result'>No bids</Stat>;
  else price = <Stat label={hasBid ? 'Current bid' : 'Starting bid'}>{formatPrice(listing.currentBid ?? listing.price)}</Stat>;

  let countdown = null;
  if (phase === 'live') {
    countdown = (
      <Stat label='Time left' urgent={endsAt - now < URGENT_MS}>
        {formatCountdown(endsAt - now)}
      </Stat>
    );
  } else if (phase === 'upcoming') {
    countdown = <Stat label='Opens in'>{formatCountdown(startsAt - now)}</Stat>;
  } else if (phase === 'opening' || phase === 'closing') {
    countdown = <Stat label='Time left'>{phase === 'opening' ? 'Opening...' : 'Closing...'}</Stat>;
  }

  // Same rule as PATCH /api/listings/:id: only until the first bid.
  const changeable = !hasBid && (phase === 'live' || phase === 'upcoming');

  return (
    <Row
      listing={listing}
      meta={meta}
      stats={
        <>
          {price}
          <Stat label='Bids'>{listing.bidCount}</Stat>
          {countdown}
        </>
      }
      actions={
        changeable && (
          <>
            <Link href={`${ROUTES.listing(listing._id)}/edit`} className='btn btn-quiet'>
              Edit
            </Link>
            <ConfirmAction
              label='End early'
              question='End this auction now? It has no bids, so it closes without a sale.'
              confirmLabel='End auction'
              busyLabel='Ending...'
              url={`/api/listings/${listing._id}/end`}
              onDone={onDone}
            />
          </>
        )
      }
    />
  );
}

function OfferRow({listing, onDone}) {
  if (listing.status === 'sold') {
    return (
      <Row
        listing={listing}
        meta={`Sold ${absolute.format(time(listing.soldAt))}`}
        stats={<Stat label='Sold for'>{formatPrice(listing.soldPrice)}</Stat>}
      />
    );
  }

  const pending = listing.pendingOffers;
  return (
    <Row
      listing={listing}
      meta={`Listed ${absolute.format(time(listing.createdAt))}`}
      stats={
        <>
          <Stat label='Price'>{formatPrice(listing.price)}</Stat>
          <Stat label='Pending offers'>{pending.length}</Stat>
        </>
      }
      actions={
        <>
          <Link href={`${ROUTES.listing(listing._id)}/edit`} className='btn btn-quiet'>
            Edit
          </Link>
          <ConfirmAction
            label='Mark sold'
            question={`Sold it outside the app? It is marked sold for ${formatPrice(listing.price)}${
              pending.length > 0 ? ' and its pending offers are declined' : ''
            }.`}
            confirmLabel='Mark sold'
            busyLabel='Saving...'
            url={`/api/listings/${listing._id}/sold`}
            onDone={onDone}
          />
        </>
      }
    >
      {pending.length > 0 && (
        <ul className={styles.offers} aria-label={`Pending offers on ${listing.title}`}>
          {pending.map((offer) => (
            <SellerOffer key={offer._id} offer={offer} onChange={onDone} />
          ))}
        </ul>
      )}
    </Row>
  );
}

function Section({id, title, items, empty, children}) {
  return (
    <section aria-labelledby={id}>
      <div className={styles.sectionHead}>
        <h2 id={id}>{title}</h2>
        <span className={styles.count}>{items.length}</span>
      </div>
      {items.length === 0 ? <p className={styles.empty}>{empty}</p> : <ul className={styles.rows}>{children}</ul>}
    </section>
  );
}

export default function SellingPage() {
  const {user, loading: authLoading} = useAuth();
  const uid = user?.uid ?? null;
  const [listings, setListings] = useState(null);
  const [error, setError] = useState('');
  const [announcement, setAnnouncement] = useState('');
  const [now, correctClock] = useServerNow();
  const listingsRef = useRef(listings);
  listingsRef.current = listings;

  const load = useCallback(async () => {
    try {
      const sentAt = Date.now();
      const data = await authFetch('/api/me/listings');
      correctClock(data.serverTime, sentAt, Date.now());
      setListings(data.listings);
      setError('');
    } catch (caught) {
      setError(caught.message);
    }
  }, [correctClock]);

  useEffect(() => {
    if (authLoading) return;
    setListings(null);
    if (uid) load();
  }, [uid, authLoading, load]);

  const groups = useMemo(() => {
    const result = {live: [], upcoming: [], offer: [], ended: []};
    for (const listing of listings ?? []) {
      const phase = phaseOf(listing, now);
      const group = phase === 'closing' ? 'live' : phase === 'opening' ? 'upcoming' : phase;
      result[group].push({listing, phase});
    }
    const finishedAt = ({listing}) => time(listing.soldAt ?? listing.endsAt);
    result.live.sort((a, b) => time(a.listing.endsAt) - time(b.listing.endsAt));
    result.upcoming.sort((a, b) => time(a.listing.startsAt) - time(b.listing.startsAt));
    result.ended.sort((a, b) => finishedAt(b) - finishedAt(a));
    return result;
  }, [listings, now]);

  // Auctions that can still change. The page joins their rooms for bids and status changes.
  const openAuctions = useMemo(
    () =>
      (listings ?? [])
        .filter((listing) => listing.saleType === 'auction' && ['active', 'scheduled'].includes(listing.status))
        .map((listing) => listing._id)
        .join(','),
    [listings]
  );

  // Join first, then fetch, so no bid falls between the two (as the bid panel does).
  useEffect(() => {
    if (!uid || !openAuctions) return undefined;
    const ids = openAuctions.split(',');
    const socket = getSocket();
    const join = () => {
      ids.forEach((listingId) => socket.emit('auction:join', {listingId}));
      load();
    };
    const onBid = (payload) => {
      const listing = listingsRef.current?.find((item) => item._id === payload?.listingId);
      // Every accepted bid beats the one before it, so one that doesn't is already counted.
      if (!listing || typeof payload.amount !== 'number' || (listing.currentBid ?? -Infinity) >= payload.amount) return;
      setListings((current) =>
        current.map((item) =>
          item._id === listing._id ? {...item, currentBid: payload.amount, bidCount: item.bidCount + 1} : item
        )
      );
      setAnnouncement(`New bid of ${formatPrice(payload.amount)} on "${listing.title}".`);
    };
    const onStatus = () => load();

    socket.on('connect', join);
    socket.on('auction:bid', onBid);
    socket.on('auction:status', onStatus);
    if (socket.connected) join();
    else socket.connect();

    return () => {
      socket.off('connect', join);
      socket.off('auction:bid', onBid);
      socket.off('auction:status', onStatus);
      if (socket.connected) ids.forEach((listingId) => socket.emit('auction:leave', {listingId}));
    };
  }, [uid, openAuctions, load]);

  // New offers, catching up after the tab was hidden, and keeping the clock in step.
  useEffect(() => {
    if (!uid) return undefined;
    const socket = getSocket();
    const onNotification = ({notification} = {}) => {
      if (notification?.type === 'offer_received') load();
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      syncClock();
      load();
    };
    socket.on('notification:new', onNotification);
    document.addEventListener('visibilitychange', onVisible);
    const resync = setInterval(syncClock, RESYNC_MS);
    return () => {
      socket.off('notification:new', onNotification);
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(resync);
    };
  }, [uid, load]);

  // A countdown reached zero but the auction job hasn't opened or closed the auction yet.
  const settling = [...groups.live, ...groups.upcoming].some(({phase}) => phase === 'closing' || phase === 'opening');
  useEffect(() => {
    if (!settling) return undefined;
    const timer = setInterval(load, SETTLE_MS);
    return () => clearInterval(timer);
  }, [settling, load]);

  if (authLoading) return <p>Loading...</p>;

  if (!user) {
    return (
      <>
        <h1>Selling</h1>
        <p>Please log in to see your auctions and listings.</p>
        <Link href={`${ROUTES.login}?next=${encodeURIComponent(ROUTES.selling)}`}>Log in</Link>
      </>
    );
  }

  return (
    <>
      <h1>Selling</h1>
      <p className={styles.lede}>Your auctions and listings, updated live as bids and offers come in.</p>

      {error && (
        <p className={styles.error} role='alert'>
          {error}
        </p>
      )}

      {listings === null ? (
        !error && <p>Loading your listings...</p>
      ) : (
        <>
          <Section id='live-auctions' title='Live auctions' items={groups.live} empty='No auctions are taking bids.'>
            {groups.live.map(({listing, phase}) => (
              <AuctionRow key={listing._id} listing={listing} phase={phase} now={now} onDone={load} />
            ))}
          </Section>

          <Section
            id='upcoming-auctions'
            title='Upcoming auctions'
            items={groups.upcoming}
            empty='No auctions are scheduled to start.'
          >
            {groups.upcoming.map(({listing, phase}) => (
              <AuctionRow key={listing._id} listing={listing} phase={phase} now={now} onDone={load} />
            ))}
          </Section>

          <Section id='offer-listings' title='For sale' items={groups.offer} empty='No fixed-price listings are for sale.'>
            {groups.offer.map(({listing}) => (
              <OfferRow key={listing._id} listing={listing} onDone={load} />
            ))}
          </Section>

          <Section id='ended-listings' title='Ended and sold' items={groups.ended} empty='Nothing has ended or sold yet.'>
            {groups.ended.map(({listing, phase}) =>
              listing.saleType === 'auction' ? (
                <AuctionRow key={listing._id} listing={listing} phase={phase} now={now} />
              ) : (
                <OfferRow key={listing._id} listing={listing} />
              )
            )}
          </Section>
        </>
      )}

      <p className='sr-only' role='status' aria-live='polite'>
        {announcement}
      </p>
    </>
  );
}
