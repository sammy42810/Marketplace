import {withErrors} from '@/lib/server/auth';
import {searchListingsForPage} from '@/lib/server/searchResults';

export const runtime = 'nodejs';

export const GET = withErrors(async (request) => {
  const results = await searchListingsForPage(request.nextUrl.searchParams);
  return Response.json(results);
});
