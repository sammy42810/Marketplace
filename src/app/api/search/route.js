import {withErrors} from '@/lib/server/auth';
import {searchListings} from '@/lib/search/search';

export const runtime = 'nodejs';

export const GET = withErrors(async (request) => {
  const results = await searchListings(request.nextUrl.searchParams);
  return Response.json(results);
});