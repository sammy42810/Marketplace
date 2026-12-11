'use client';

import {useCallback, useEffect, useRef, useState} from 'react';
import Link from 'next/link';
import {useRouter} from 'next/navigation';
import {useAuth} from '@/context/AuthContext';
import {authFetch} from '@/lib/authFetch';
import {auctionPhase, formatCountdown, mergeBids} from '@/lib/auction';
import {formatPrice} from '@/lib/format';
import {ROUTES} from '@/lib/routes';
import {getClockOffset, getSocket, isClockSynced, onClockSync, syncClock} from '@/lib/socketClient';
import listingStyles from './listing.module.css';
import styles from './BidPanel.module.css';

const HISTORY_PREVIEW = 8;
// GET /api/listings/:id/bids returns at most this many (BID_HISTORY_LIMIT on the server).
const HISTORY_LIMIT = 100;
// Signed-out viewers have no socket: they poll the bid list, which also carries the server clock.
const POLL_MS = 15_000;
// Signed-in viewers ping again now and then, so a clock changed after connecting is corrected.
const RESYNC_MS = 60_000;
// The auction job opens and closes auctions every 5 seconds; reload until it has.
const SETTLE_MS = 5_000;
const URGENT_MS = 60 * 60 * 1000;
const FINAL_MS = 60 * 1000;

// Absolute times use the same zone as the rest of the listing page, so the server render and the
// browser agree (and a browser set to the wrong zone or date can't change them).
const absolute = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZone: 'America/New_York',
  timeZoneName: 'short'
});

const STATE_TEXT = {upcoming: 'Upcoming', opening: 'Opening', live: 'Live', closing: 'Closing', ended: 'Ended'};

function round2(value) {
  return Math.round(value * 100) / 100;
}

function parseAmount(value) {
  const trimmed = value.trim().replace(/^\$/, '').replace(/,/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const amount = Number(trimmed);
  return amount > 0 ? amount : null;
}

function formatBidTime(createdAt, now) {
  const ms = now - Date.parse(createdAt);
  if (ms < 60_000) return 'just now';
  if (ms < 60 * 60_000) return `${Math.floor(ms / 60_000)}m ago`;
  return absolute.format(new Date(createdAt));
}

// Server time, ticking. The first render uses the page's render time on both the server and the
// browser, so hydration matches. After that: the socket's offset (KAN-29) when there is one,
// otherwise the offset from the page render, refined by any HTTP response that carries serverTime.
// It wakes up each time the shown second changes, until the last deadline has passed.
function useServerClock(renderedAt, startsAt, endsAt, ticking) {
  const offset = useRef(null);
  const [now, setNow] = useState(renderedAt);
  const [ticks, setTicks] = useState(0);

  const update = useCallback(() => setTicks((count) => count + 1), []);

  useEffect(() => {
    if (offset.current === null) {
      offset.current = isClockSynced() ? getClockOffset() : renderedAt - Date.now();
    }
    update();
    return onClockSync((measured) => {
      offset.current = measured;
      update();
    });
  }, [renderedAt, update]);

  useEffect(() => {
    if (offset.current === null) return undefined;
    const current = Date.now() + offset.current;
    setNow(current);
    const deadline = [startsAt, endsAt].find((time) => time != null && time > current);
    if (!ticking || deadline == null) return undefined;
    const timer = setTimeout(update, ((deadline - current) % 1000 || 1000) + 5);
    return () => clearTimeout(timer);
  }, [startsAt, endsAt, ticking, ticks, update]);

  // A response with serverTime corrects the clock when there is no socket measurement.
  const correctFrom = useCallback(
    (serverTime, sentAt, receivedAt) => {
      if (isClockSynced() || typeof serverTime !== 'number') return;
      offset.current = serverTime + (receivedAt - sentAt) / 2 - receivedAt;
      update();
    },
    [update]
  );

  return [now, correctFrom];
}

function StatePill({phase}) {
  return (
    <span className={styles.pill} data-phase={phase}>
      {phase === 'live' && <span className={styles.dot} aria-hidden='true' />}
      {STATE_TEXT[phase]}
    </span>
  );
}

function BidForm({listingId, minimum, leading, onPlaced, onStale}) {
  const [amount, setAmount] = useState('');
  const [confirming, setConfirming] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // Someone else bid while this one was waiting to be confirmed.
  useEffect(() => {
    if (confirming !== null && confirming < minimum && !busy) {
      setConfirming(null);
      setError(`Someone bid first. The minimum is now ${formatPrice(minimum)}.`);
    }
  }, [confirming, minimum, busy]);

  const review = (event) => {
    event.preventDefault();
    const value = parseAmount(amount);
    if (value === null) return setError('Enter an amount like 40 or 39.50.');
    if (value < minimum) return setError(`Your bid must be at least ${formatPrice(minimum)}.`);
    setError(null);
    setConfirming(value);
  };

  const place = async () => {
    setBusy(true);
    setError(null);
    try {
      const data = await authFetch(`/api/listings/${listingId}/bids`, {
        method: 'POST',
        body: JSON.stringify({amount: confirming})
      });
      setAmount('');
      setConfirming(null);
      onPlaced(data.bid);
    } catch (caught) {
      setConfirming(null);
      setError(caught.message);
      if (caught.status === 409) onStale();
    } finally {
      setBusy(false);
    }
  };

  if (confirming !== null) {
    return (
      <div className={styles.confirm}>
        <p className={styles.confirmText}>
          Bid <strong>{formatPrice(confirming)}</strong>? If you win, you agree to buy at this price.
        </p>
        <button type='button' className='btn btn-primary' onClick={place} disabled={busy}>
          {busy ? 'Placing bid...' : `Confirm ${formatPrice(confirming)} bid`}
        </button>
        <button type='button' className='btn btn-quiet' onClick={() => setConfirming(null)} disabled={busy}>
          Back
        </button>
      </div>
    );
  }

  return (
    <form className={styles.form} onSubmit={review} noValidate>
      {leading && (
        <p className={styles.leading} role='status'>
          You&apos;re the highest bidder.
        </p>
      )}
      <div className={styles.labelRow}>
        <label htmlFor='bid-amount' className={styles.label}>
          Your bid
        </label>
        <button type='button' className={styles.fill} onClick={() => setAmount(String(minimum))}>
          Use {formatPrice(minimum)}
        </button>
      </div>
      <div className={styles.inputRow}>
        <span className={styles.currency} aria-hidden='true'>
          $
        </span>
        <input
          id='bid-amount'
          inputMode='decimal'
          autoComplete='off'
          placeholder={String(minimum)}
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? 'bid-error bid-hint' : 'bid-hint'}
        />
      </div>
      <p id='bid-hint' className={styles.hint}>
        Enter {formatPrice(minimum)} or more.
      </p>
      {error && (
        <p id='bid-error' className={styles.error} role='alert'>
          {error}
        </p>
      )}
      <button type='submit' className='btn btn-primary'>
        Place bid
      </button>
    </form>
  );
}

function BidHistory({bids, meId, now, phase, freshBidId}) {
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? bids : bids.slice(0, HISTORY_PREVIEW);
  const count = bids.length >= HISTORY_LIMIT ? `${HISTORY_LIMIT}+` : bids.length;

  return (
    <section className={styles.history} aria-labelledby='bid-history-heading'>
      <div className={styles.historyHead}>
        <h2 id='bid-history-heading'>Bid history</h2>
        <span className={styles.count}>
          {count} {bids.length === 1 ? 'bid' : 'bids'}
        </span>
      </div>
      {bids.length === 0 ? (
        <p className={styles.empty}>
          {phase === 'upcoming' || phase === 'opening'
            ? 'Bids will show up here once bidding opens.'
            : phase === 'live'
              ? 'No bids yet. Be the first.'
              : 'This auction ended without any bids.'}
        </p>
      ) : (
        <ol className={styles.bids}>
          {shown.map((bid, index) => {
            const mine = meId != null && bid.bidderId === meId;
            const name = mine ? 'You' : bid.bidder?.displayName || 'Bidder';
            return (
              <li
                key={bid._id}
                className={styles.bid}
                data-top={index === 0 || undefined}
                data-mine={mine || undefined}
                data-fresh={bid._id === freshBidId || undefined}
              >
                <span className={styles.bidAmount}>{formatPrice(bid.amount)}</span>
                <span className={styles.bidMeta}>
                  {mine ? (
                    <strong>{name}</strong>
                  ) : (
                    <Link href={ROUTES.profile(bid.bidderId)} className={styles.bidder}>
                      {name}
                    </Link>
                  )}
                  {' · '}
                  <time dateTime={bid.createdAt}>{formatBidTime(bid.createdAt, now)}</time>
                </span>
                {index === 0 && (
                  <span className={styles.top}>{phase === 'ended' || phase === 'closing' ? 'Winning' : 'Highest'}</span>
                )}
              </li>
            );
          })}
        </ol>
      )}
      {bids.length > HISTORY_PREVIEW && (
        <button type='button' className={styles.more} onClick={() => setExpanded((value) => !value)} aria-expanded={expanded}>
          {expanded ? 'Show fewer' : `Show all ${count} bids`}
        </button>
      )}
    </section>
  );
}

export default function BidPanel({
  listingId,
  sellerId,
  status,
  price,
  minIncrement,
  startsAt,
  endsAt,
  currentBid: listingBid,
  currentBidder: listingBidder,
  soldPrice,
  initialBids,
  renderedAt,
  children
}) {
  const {user, loading} = useAuth();
  const uid = user?.uid ?? null;
  const router = useRouter();
  const [bids, setBids] = useState(initialBids);
  const [me, setMe] = useState(null);
  const [announcement, setAnnouncement] = useState('');
  const [freshBidId, setFreshBidId] = useState(null);
  const meRef = useRef(null);

  const finished = status === 'sold' || status === 'ended';

  // Each server render (router.refresh) brings a new list; keep whatever arrived live too.
  useEffect(() => {
    setBids((current) => mergeBids(current, initialBids));
  }, [initialBids]);

  const [now, correctClock] = useServerClock(renderedAt, startsAt, endsAt, !finished);
  const phase = auctionPhase({status, startsAt, endsAt}, now);
  const deadline = phase === 'upcoming' ? startsAt : phase === 'live' || phase === 'opening' ? endsAt : null;

  const addBids = useCallback((incoming) => setBids((current) => mergeBids(current, incoming)), []);

  const refreshBids = useCallback(async () => {
    const sentAt = Date.now();
    const response = await fetch(`/api/listings/${listingId}/bids`, {cache: 'no-store'});
    const receivedAt = Date.now();
    if (!response.ok) return;
    const data = await response.json();
    correctClock(data.serverTime, sentAt, receivedAt);
    addBids(data.bids);
  }, [listingId, addBids, correctClock]);

  useEffect(() => {
    if (!uid) {
      setMe(null);
      meRef.current = null;
      return undefined;
    }
    let cancelled = false;
    authFetch('/api/me').then(
      ({user: account}) => {
        if (cancelled) return;
        meRef.current = account;
        setMe(account);
      },
      () => {}
    );
    return () => {
      cancelled = true;
    };
  }, [uid]);

  // Signed in: the auction room. Join first, then fetch, so no bid falls between the two.
  useEffect(() => {
    if (!uid || finished) return undefined;
    const socket = getSocket();
    const join = () => {
      socket.emit('auction:join', {listingId}, () => {
        refreshBids().catch(() => {});
      });
    };
    const onBid = (payload) => {
      if (payload?.listingId !== listingId || !payload.bid) return;
      addBids([payload.bid]);
      setFreshBidId(payload.bid._id);
      if (payload.bid.bidderId !== meRef.current?.id) {
        setAnnouncement(`New high bid: ${formatPrice(payload.bid.amount)}.`);
      }
    };
    const onStatus = (payload) => {
      if (payload?.listingId === listingId) router.refresh();
    };
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      syncClock();
      refreshBids().catch(() => {});
    };

    socket.on('connect', join);
    socket.on('auction:bid', onBid);
    socket.on('auction:status', onStatus);
    document.addEventListener('visibilitychange', onVisible);
    if (socket.connected) join();
    else socket.connect();
    const resync = setInterval(syncClock, RESYNC_MS);

    return () => {
      clearInterval(resync);
      socket.off('connect', join);
      socket.off('auction:bid', onBid);
      socket.off('auction:status', onStatus);
      document.removeEventListener('visibilitychange', onVisible);
      if (socket.connected) socket.emit('auction:leave', {listingId});
    };
  }, [uid, finished, listingId, addBids, refreshBids, router]);

  // Signed out: no socket, so poll while the tab is visible.
  useEffect(() => {
    if (loading || uid || finished) return undefined;
    let pending = false;
    const poll = () => {
      if (pending || document.visibilityState !== 'visible') return;
      pending = true;
      refreshBids()
        .catch(() => {})
        .finally(() => {
          pending = false;
        });
    };
    poll();
    const timer = setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [loading, uid, finished, refreshBids]);

  // Time is up (or bidding should have opened) but the auction job hasn't caught up yet.
  // The auction:status event normally reloads the page first; this covers missed events.
  useEffect(() => {
    if (phase !== 'closing' && phase !== 'opening') return undefined;
    const first = setTimeout(() => router.refresh(), 1500);
    const timer = setInterval(() => router.refresh(), SETTLE_MS);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [phase, router]);

  const top = bids[0] ?? null;
  const currentBid = Math.max(top?.amount ?? -Infinity, listingBid ?? -Infinity);
  const hasBid = Number.isFinite(currentBid);
  const leaderId = top && top.amount >= (listingBid ?? -Infinity) ? top.bidderId : listingBidder;
  const minimum = round2((hasBid ? currentBid : price) + minIncrement);
  const isSeller = me?.id === sellerId;
  const leading = me != null && hasBid && leaderId === me.id;

  const remaining = deadline != null ? deadline - now : null;
  const urgent = phase === 'live' && remaining < URGENT_MS;
  const final = phase === 'live' && remaining < FINAL_MS;

  const priceLabel =
    status === 'sold'
      ? 'Sold for'
      : !hasBid
        ? phase === 'ended' || phase === 'closing'
          ? 'Starting bid · no bids'
          : 'Starting bid'
        : phase === 'ended' || phase === 'closing'
          ? 'Winning bid'
          : 'Current bid';
  const shownPrice = status === 'sold' && soldPrice != null ? soldPrice : hasBid ? currentBid : price;

  let action = null;
  if (phase === 'live') {
    if (loading || (uid && !me)) {
      action = (
        <button type='button' className='btn btn-primary' disabled>
          Place bid
        </button>
      );
    } else if (!uid) {
      action = (
        <Link href={`${ROUTES.login}?next=${encodeURIComponent(ROUTES.listing(listingId))}`} className='btn btn-primary'>
          Log in to bid
        </Link>
      );
    } else if (isSeller) {
      action = <p className={styles.note}>This is your auction, so you can&apos;t bid on it.</p>;
    } else {
      action = (
        <BidForm
          listingId={listingId}
          minimum={minimum}
          leading={leading}
          onPlaced={(bid) => {
            addBids([bid]);
            setFreshBidId(bid._id);
            setAnnouncement(`Your ${formatPrice(bid.amount)} bid is the highest.`);
          }}
          onStale={() => refreshBids().catch(() => {})}
        />
      );
    }
  } else if (phase === 'upcoming') {
    action = (
      <p className={styles.note}>
        Bidding opens <strong>{absolute.format(new Date(startsAt))}</strong>. Watch this listing to hear when it starts.
      </p>
    );
  } else if (phase === 'opening') {
    action = (
      <p className={styles.note} role='status'>
        Bidding is opening. This page will update in a moment.
      </p>
    );
  } else if (phase === 'closing') {
    action = (
      <p className={styles.note} role='status'>
        Bidding has closed. Confirming the result...
      </p>
    );
  } else if (leading && status === 'sold') {
    action = <p className={styles.won}>You won this auction.</p>;
  }

  return (
    <div className={styles.panel}>
      <div className={styles.priceRow}>
        <div className={listingStyles.priceBlock}>
          <span className={listingStyles.priceLabel}>{priceLabel}</span>
          <span
            key={top?._id === freshBidId ? freshBidId : 'price'}
            className={`${listingStyles.price} ${top?._id === freshBidId ? styles.bump : ''}`}
          >
            {formatPrice(shownPrice)}
          </span>
        </div>
        <StatePill phase={phase} />
      </div>

      <dl className={listingStyles.auction}>
        {phase === 'upcoming' && (
          <>
            <div className={styles.countdownCell}>
              <dt>Opens in</dt>
              <dd>
                <span className={styles.countdown}>{formatCountdown(remaining)}</span>
              </dd>
            </div>
            <div>
              <dt>Ends</dt>
              <dd>
                <time dateTime={new Date(endsAt).toISOString()}>{absolute.format(new Date(endsAt))}</time>
              </dd>
            </div>
          </>
        )}

        {(phase === 'live' || phase === 'opening') && (
          <>
            <div className={`${styles.countdownCell} ${urgent ? listingStyles.urgent : ''}`} data-final={final || undefined}>
              <dt>Ends in</dt>
              <dd>
                <span className={styles.countdown}>{formatCountdown(remaining)}</span>
              </dd>
            </div>
            <div>
              <dt>Closes</dt>
              <dd>
                <time dateTime={new Date(endsAt).toISOString()}>{absolute.format(new Date(endsAt))}</time>
              </dd>
            </div>
          </>
        )}

        {(phase === 'closing' || phase === 'ended') && (
          <div>
            <dt>Ended</dt>
            <dd>
              <time dateTime={new Date(endsAt).toISOString()}>{absolute.format(new Date(endsAt))}</time>
            </dd>
          </div>
        )}

        {phase !== 'ended' && phase !== 'closing' && (
          <div>
            <dt>{hasBid ? 'Minimum next bid' : 'Minimum first bid'}</dt>
            <dd>{formatPrice(minimum)}</dd>
          </div>
        )}

        <div>
          <dt>Min. increment</dt>
          <dd>{formatPrice(minIncrement)}</dd>
        </div>
      </dl>

      {(action || children) && (
        <div className={listingStyles.actions}>
          {action}
          {children}
        </div>
      )}

      <BidHistory bids={bids} meId={me?.id ?? null} now={now} phase={phase} freshBidId={freshBidId} />

      <p className='sr-only' role='status' aria-live='polite'>
        {announcement}
      </p>
    </div>
  );
}
