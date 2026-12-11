import {withUser} from '@/lib/server/auth';
import {getSellerDashboard} from '@/lib/server/sellerDashboard';

// The signed-in user's own listings, for the seller dashboard (/selling).
export const GET = withUser(async (request, context, user) => Response.json(await getSellerDashboard(user)));
