import {withErrors, withUser} from '@/lib/server/auth';
import {rateLimit} from '@/lib/server/rateLimit';
import {createReview, listListingReviews} from '@/lib/server/reviews';

export const runtime = 'nodejs';

export const GET = withErrors(async (request, context) => {
  const {id} = await context.params;
  return Response.json({reviews: await listListingReviews(id)});
});

export const POST = withUser(async (request, context, user) => {
  rateLimit('review', user._id, {
    limit: 5,
    windowMs: 60_000,
    message: 'Too many reviews. Please wait a minute and try again.'
  });
  const {id} = await context.params;
  const body = await request.json().catch(() => null);
  return Response.json({review: await createReview(user, id, body)}, {status: 201});
});
