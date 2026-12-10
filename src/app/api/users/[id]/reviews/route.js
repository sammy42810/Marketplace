import {withErrors} from '@/lib/server/auth';
import {listUserReviews} from '@/lib/server/reviews';

export const runtime = 'nodejs';

export const GET = withErrors(async (request, context) => {
  const {id} = await context.params;
  return Response.json(await listUserReviews(id));
});
