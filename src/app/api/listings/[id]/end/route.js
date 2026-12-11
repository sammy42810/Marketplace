import {withUser} from '@/lib/server/auth';
import {endAuctionEarly} from '@/lib/server/listings';

export const POST = withUser(async (request, context, user) => {
  const {id} = await context.params;
  return Response.json({listing: await endAuctionEarly(id, user)});
});
