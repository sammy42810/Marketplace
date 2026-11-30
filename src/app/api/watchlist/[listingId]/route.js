import {withUser} from '@/lib/server/auth';
import {
  addToWatchlist,
  removeFromWatchlist
} from '@/lib/server/watchlist';

export const runtime = 'nodejs';

export const POST = withUser(async (request, context, user) => {
  const {listingId} = await context.params;
  return Response.json(await addToWatchlist(listingId, user));
});

export const DELETE = withUser(async (request, context, user) => {
  const {listingId} = await context.params;
  return Response.json(await removeFromWatchlist(listingId, user));
});