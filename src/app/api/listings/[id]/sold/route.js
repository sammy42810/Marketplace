import {withUser} from '@/lib/server/auth';
import {markListingSold} from '@/lib/server/listings';
import {rateLimit} from '@/lib/server/rateLimit';

export const POST = withUser(async (request, context, user) => {
  // Notifies every buyer with a pending offer.
  rateLimit('mark-sold', user._id, {
    limit: 20,
    windowMs: 60_000,
    message: 'You are marking listings sold too fast. Wait a minute and try again.'
  });
  const {id} = await context.params;
  return Response.json({listing: await markListingSold(id, user)});
});
