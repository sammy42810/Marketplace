// Highest first. Every accepted bid beats the one before it, so that is also newest first.
export function mergeBids(current, incoming) {
  const byId = new Map(current.map((bid) => [bid._id, bid]));
  for (const bid of incoming) {
    const known = byId.get(bid._id);
    byId.set(bid._id, known ? {...known, ...bid, bidder: bid.bidder ?? known.bidder} : bid);
  }
  return [...byId.values()].sort(
    (a, b) => b.amount - a.amount || Date.parse(b.createdAt) - Date.parse(a.createdAt)
  );
}

export function auctionPhase({status, startsAt, endsAt}, now) {
  if (status === 'sold' || status === 'ended') return 'ended';
  if (startsAt != null && now < startsAt) return 'upcoming';
  if (endsAt == null || now >= endsAt) return 'closing';
  if (status === 'scheduled') return 'opening';
  return 'live';
}

export function formatCountdown(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const days = Math.floor(total / 86_400);
  const hours = Math.floor((total % 86_400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const pad = (value) => String(value).padStart(2, '0');
  if (days > 0) return `${days}d ${pad(hours)}h ${pad(minutes)}m`;
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  return `${minutes}:${pad(seconds)}`;
}
