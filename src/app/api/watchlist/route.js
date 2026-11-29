import {withUser} from '@/lib/server/auth';
import {getWatchlist} from '@/lib/server/watchlist';

export const runtime = 'nodejs';

export const GET = withUser(async (request, context, user) => {
  return Response.json(await getWatchlist(user));
});