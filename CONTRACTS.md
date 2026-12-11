
# Marketplace API Contracts

**Jira:** KAN-21 (schemas), KAN-30 (API routes), KAN-27 (notification format)

**Status:** Draft

## 1. Database Schemas

### Users (Existing)

| Field | Type |
| --- | --- |
| _id | ObjectId |
| firebaseUid | String (unique) |
| email | String |
| displayName | String |
| photoUrl | String |
| emailVerified | Boolean |
| createdAt, updatedAt | Date |

### Listings (Existing)

| Field | Type |
| --- | --- |
| _id | ObjectId |
| sellerId | ObjectId |
| title | String |
| description | String |
| category | String |
| condition | String |
| price | Number |
| saleType | String (offer/auction) |
| photos | Array of {thumb, card, full} URLs |
| zip | String |
| location | GeoJSON Point |
| status | String (scheduled/active/sold/ended/removed) |
| startsAt, endsAt | Date or null |
| minIncrement | Number or null |
| currentBid | Number or null |
| currentBidder | ObjectId or null |
| createdAt, updatedAt | Date |
| buyerId, soldPrice, soldAt | ObjectId, Number, Date; set when an offer is accepted or an auction ends with a winner. Marking a listing sold (below) sets soldPrice and soldAt with `buyerId: null` |

Auction statuses:
- scheduled: Auction has not reached startsAt.
- active: Auction is live and accepts bids.
- sold: Auction ended with a winning bidder.
- ended: Auction ended without any bids.
- removed: Listing was removed.

The auction job starts scheduled auctions at startsAt and closes expired auctions. When an auction has a winner, buyerId, soldPrice, and soldAt are saved.

The `location` field uses GeoJSON coordinates `[longitude, latitude]` and a 2dsphere index for nearby searches.

### Other Collections (Planned)

**Offers**
- _id: ObjectId
- listingId, buyerId: ObjectId
- amount: Number
- status: pending/accepted/rejected/cancelled
- createdAt, updatedAt: Date

**Bids**
- _id: ObjectId
- listingId, bidderId: ObjectId
- amount: Number
- createdAt: Date

**Messages**
- _id: ObjectId
- senderId, recipientId: ObjectId
- conversationId: String
- listingId: ObjectId or null
- body: String
- readAt: Date or null
- createdAt: Date

**Conversations** (KAN-44)
- _id: ObjectId
- listingId, buyerId, sellerId: ObjectId (one per listing and buyer, unique on `{listingId, buyerId}`)
- lastMessage: {body, senderId, createdAt} or null
- createdAt, updatedAt: Date

Messages are stored in the shape above, with `conversationId` holding the conversation's `_id` as a string and `body` limited to 2000 characters.

**Reviews** (built)
- _id: ObjectId
- listingId, reviewerId, revieweeId: ObjectId
- role: String (`buyer` or `seller`: what the reviewer was in the sale)
- rating: Number (whole number, 1-5)
- comment: String (1-1000 characters)
- createdAt: Date

Unique on `{listingId, reviewerId}` (one review per person per sale), and indexed on `{revieweeId, createdAt, _id}` for profiles.

**Notifications** (format agreed; see [section 4](#4-notifications))
- _id: ObjectId
- userId: ObjectId (recipient)
- type: String (one of the nine types in section 4)
- listingId: ObjectId or null
- actorId: ObjectId or null
- message: String
- read: Boolean
- createdAt: Date

## 2. API Routes

The following routes are either already implemented or planned for future development.

### Existing Routes

| Method | Route | Auth | Response |
| --- | --- | --- | --- |
| GET | /api/health | No | Service health information |
| GET | /api/me | Signed in | {user} |
| PATCH | /api/me | Signed in, verified | {displayName} -> {user} (public fields) |
| GET | /api/users/:id | No | -> {user: {_id, displayName, photoUrl, createdAt}} |
| GET | /api/me/listings | Signed in | -> {listings, serverTime}, for the seller dashboard |

`PATCH /api/me` only changes `displayName`: a string of 1 to 50 characters after trimming. Any other field is a 400. It also updates the name in Firebase so the header matches. `GET /api/users/:id` never returns the email or Firebase uid; a malformed or unknown id is a 404.

The profile page is `/users/:id` (MongoDB `_id`). `/users/me` redirects the signed-in user to their own profile.

### Listings (Existing)

| Method | Route | Auth | Request / Response |
| --- | --- | --- | --- |
| GET | /api/listings | No | Query filters -> {listings, page, limit, total} |
| POST | /api/listings | Yes | Listing fields -> {listing} |
| GET | /api/listings/:id | No | -> {listing}, with `seller: {_id, displayName, photoUrl}` |
| PATCH | /api/listings/:id | Owner | Updated fields -> {listing} |
| DELETE | /api/listings/:id | Owner | -> {ok: true} |
| POST | /api/listings/:id/end | Owner, verified | -> {listing} |
| POST | /api/listings/:id/sold | Owner, verified | -> {listing} |

DELETE marks the listing as removed, and removed listings return 404.

**Browse filters:** `page`, `limit` (default 24, max 50), `category`, `condition`, `saleType`, `seller` (user `_id`), `minPrice`, `maxPrice`, `sort` (`newest`, `price_asc`, `price_desc`). Only active listings are returned.

**Allowed values:** `category` is electronics, furniture, textbooks, clothing, tickets, sports, home or other. `condition` is new, like-new, good, fair or poor.

**Required on create:** title, description, category, condition, price, saleType, zip. Auctions also need `endsAt` and `minIncrement`; `startsAt` defaults to now, and an auction runs from 1 minute to 30 days. `photos` must be `{thumb, card, full}` objects exactly as `POST /api/listings/photos` returned them (`/uploads/<uuid>-<size>.webp`). `location` is optional. Each user can create 10 listings per 10 minutes.

**PATCH** can change title, description, category, condition, price, photos, zip and location. Any other field is a 400. Listings that have sold or have bids can't be edited or removed (409).

**Seller dashboard (KAN-53).** The page is `/selling`. `GET /api/me/listings` returns `{listings, serverTime}`: the signed-in user's newest 200 listings that aren't removed, and the server clock in ms since epoch. Each listing has `_id, title, saleType, status, price, startsAt, endsAt, currentBid, soldPrice, soldAt, createdAt`, plus `thumb` (the first photo's thumb URL or null), `bidCount` (auctions; null otherwise) and `pendingOffers` (offer listings, empty unless still for sale; null for auctions). Pending offers are highest first, in the shape `GET /api/offers` gives the seller. The page joins each open auction's room for `auction:bid` and `auction:status`, and reloads on `offer_received`.

`POST /api/listings/:id/end` ends an upcoming or live auction with no bids now: `status` becomes `ended` and `endsAt` becomes now. It sends `auction:status` with `ended` to the auction room. An offer listing, an auction with bids, or one that is over is a 409.

`POST /api/listings/:id/sold` marks an active offer listing sold outside the app, at its asking price. In one transaction the listing becomes `sold` with `soldPrice`, `soldAt` and `buyerId: null` (so there is no review), and its pending offers become `rejected`; then those buyers get `listing_sold`. An auction, or a listing that isn't for sale, is a 409. Each user can mark 20 listings sold per minute.

**Errors** are `{error: message}`: 400 invalid input, 401 not signed in, 403 not the seller or email unverified, 404 not found or malformed ID, 409 locked, 429 rate limited.

### Listing Photos

| Method | Route | Auth | Request / Response |
| --- | --- | --- | --- |
| POST | /api/listings/photos | Signed in, verified | multipart/form-data (`photos`) -> {photos: [{thumb, card, full}]} |
| GET | /uploads/:filename | No | -> WebP image |

Uploads accept 1 to 8 photos, with a maximum of 10 MB per photo. JPEG, PNG, GIF and WebP images are validated using signature bytes.

Images are processed using ImageMagick, saved with random filenames in `storage/uploads/` and served through `server.js`. The returned `photos` array can be used when creating or updating a listing.

Uploads are limited to 5 attempts per minute and one concurrent upload per user.

**Errors** are `{error: message}`: 400 invalid input, 401 not signed in, 403 email unverified, 413 upload too large, 422 processing failed, 429 rate limited.

### Offers and Bids (Planned)

| Method | Route | Auth | Request / Response |
| --- | --- | --- | --- |
| POST | /api/listings/:id/offers | Yes | {amount} -> {offer} |
| GET | /api/listings/:id/offers | Seller | -> {offers} |
| PATCH | /api/offers/:id | Authorized user | {status} -> {offer} |
| POST | /api/listings/:id/bids | Yes | {amount} -> {bid, currentBid} |
| GET | /api/listings/:id/bids | No | -> {bids} |
| GET | /api/offers?listingId=:id | Yes | -> {offers} |

Each user can make 10 offers per minute and 5 bids per 10 seconds; more get a 429.

Bids are built (KAN-51). Each bid is `{_id, listingId, bidderId, amount, createdAt, bidder: {_id, displayName} or null}`. `GET /api/listings/:id/bids` returns `{bids, serverTime}`: the newest 100 bids, newest first, and the server clock in ms since epoch. `POST` returns `{bid, currentBid}` with status 201. A bid must be at least `(currentBid ?? price) + minIncrement`; a bid that is too low, on an auction that hasn't started or has ended, or that lost a race is a 409, and bidding on your own listing is a 403.

`GET /api/offers?listingId=` and `PATCH /api/offers/:id` are built (KAN-49). The GET gives the seller every offer on the listing, newest first, each with `buyer: {_id, displayName, photoUrl}`; anyone else gets only their own offers on it. The PATCH only changes a pending offer: the seller sends `accepted` or `rejected`, the buyer sends `cancelled`. Accepting runs in one transaction: the listing becomes `sold` with `buyerId`, `soldPrice` and `soldAt`, and the other pending offers become `rejected`. It sends `offer_accepted` or `offer_declined` to the buyer, and `listing_sold` to the buyers whose offers were closed by the sale.

### Messages (Planned)

| Method | Route | Auth | Request / Response |
| --- | --- | --- | --- |
| GET | /api/messages | Yes | -> {messages} |
| POST | /api/messages | Yes | {recipientId, listingId, body} -> {message} |

### Reviews

| Method | Route | Auth | Request / Response |
| --- | --- | --- | --- |
| POST | /api/listings/:id/reviews | Buyer or seller, verified | {rating, comment} -> {review} (201) |
| GET | /api/listings/:id/reviews | No | -> {reviews} (at most two, oldest first) |
| GET | /api/users/:id/reviews | No | -> {reviews, rating: {average, count}} |

This replaces the planned `POST /api/reviews`. A review can only be left on a completed sale: a listing with `status: "sold"` and a `buyerId`. The buyer reviews the seller and the seller reviews the buyer; the client never sends `revieweeId`, the server picks the other party. The body must be exactly `{rating, comment}`: `rating` a whole number from 1 to 5, `comment` a string of 1 to 1000 characters after trimming. Reviews can't be edited or deleted.

Each review is `{_id, listingId, reviewerId, revieweeId, role, rating, comment, createdAt, reviewer: {_id, displayName, photoUrl}, listing: {_id, title} or null}`. `GET /api/users/:id/reviews` returns the newest 50 reviews the user received, and `rating` averages all of them (rounded to one decimal; `average` is null when `count` is 0). Each user can post 5 reviews per minute.

**Errors** are `{error: message}`: 400 invalid input, 401 not signed in, 403 not the buyer or seller of the sale or email unverified, 404 malformed or unknown listing or user, 409 the sale isn't complete or you already reviewed it, 429 rate limited.

The listing page shows the reviews of a sold listing, and a form for the buyer and seller until each has posted (anchor `#review`). `offer_accepted`, `auction_won` and `auction_ended` notifications link there. The profile page (`/users/:id`) shows the average rating and the reviews.

### Notifications (KAN-47)

| Method | Route | Auth | Request / Response |
| --- | --- | --- | --- |
| GET | /api/notifications | Yes | `?before=<notificationId>` -> {notifications, hasMore, unread} |
| PATCH | /api/notifications/:id | Recipient | {read: true} -> {notification} |
| POST | /api/notifications/read-all | Yes | -> {updated} (count marked read) |

Notifications use the format in [section 4](#4-notifications). `GET` returns 30 at a time, newest first; pass the last one's `_id` as `before` for older ones. `unread` is the user's total unread count, for the header badge; after that, add 1 for each `notification:new` the socket receives. `PATCH` accepts exactly `{"read": true}` (anything else is a 400). Someone else's notification, or a malformed or unknown id, is a 404.

### Search suggestions (KAN-40)

| Method | Route | Auth | Request / Response |
| --- | --- | --- | --- |
| GET | /api/search/suggest | No | `?q=<text>` -> {suggestions: [{_id, title}]} |

Returns up to 6 active listings whose title has a word starting with the typed text, from the Elasticsearch `listings` index (`title.autocomplete`). Text shorter than 2 characters returns an empty list; over 100 is a 400; Elasticsearch being down is a 503. The header search box opens `/listings/:id` for a picked suggestion. **The listing sync (KAN-38) must index each listing with its MongoDB `_id` as the Elasticsearch document `_id`, and keep `title` and `status` up to date.**

### Search results page (KAN-42)

| Method | Route | Auth | Request / Response |
| --- | --- | --- | --- |
| GET | /api/search/results | No | same query params as `/api/search` -> {listings, page, limit, total} |

`/search` renders the first page of `GET /api/search` server-side, with its filter panel (category, condition, sale type, price range, ZIP distance) and sort dropdown. `GET /api/search` only returns what the Elasticsearch index carries (title, description, category, condition, saleType, status, price, location, createdAt), so `/api/search/results` runs the same search and hydrates each hit from Mongo with the photo, zip and auction timers the listing cards show. The filter panel calls `/api/search/results` directly as filters change; filter state is kept in the URL (`history.replaceState`, no navigation) so results are shareable and survive a reload.

### Conversations (KAN-44)

Chat is built per listing, so these routes are used instead of the planned `/api/messages` ones. Sending goes over the socket (`chat:send`), not REST.

| Method | Route | Auth | Request / Response |
| --- | --- | --- | --- |
| GET | /api/conversations | Yes | -> {conversations} |
| POST | /api/conversations | Yes | {listingId} -> {conversation} |
| GET | /api/conversations/:id | Buyer or seller | -> {conversation} |
| GET | /api/conversations/:id/messages | Buyer or seller | `?before=<messageId>` -> {messages, hasMore} |
| POST | /api/conversations/:id/read | Buyer or seller | -> {updated} (messages to you marked read) |

`POST /api/conversations` opens the buyer's conversation about a listing, creating it the first time; the seller can't open one on their own listing (403). `GET /api/conversations` lists conversations that have at least one message, most recently active first, each with `listing: {_id, title, price, status, saleType, thumb}`, `otherUser: {_id, displayName, photoUrl}`, `role` (`buyer` or `seller`) and `unread`. Anyone who isn't the buyer or seller gets a 404. Messages come 50 at a time, oldest first within the page; pass the first message's `_id` as `before` for older ones.

### Example: Create Listing

POST /api/listings

Authentication: Firebase ID token required

Request:
```json
{
  "title": "Used bicycle",
  "description": "Good condition",
  "category": "sports",
  "condition": "good",
  "price": 100,
  "saleType": "offer",
  "photos": [],
  "zip": "07030",
  "location": {
    "type": "Point",
    "coordinates": [-74.03, 40.74]
  }
}
```

Response: HTTP 201

```json
{
  "listing": {
    "_id": "generated-id",
    "title": "Used bicycle",
    "price": 100,
    "status": "active"
  }
}
```

## 3. Socket.IO Events

Sockets use Firebase authentication. The client sends `{token}` (a Firebase ID token) in the handshake `auth` payload. Connections with a missing or invalid token are rejected with a `connect_error` whose message is `unauthorized` (or `server_error` if the user record can't be loaded). Each connected socket joins a `user:<userId>` room, where `userId` is the user's `users._id` (the same id as `/api/me`'s `user.id`), so every tab the user has open gets their events. Server code sends to it with `emitToUser(userId, event, data)` from `src/lib/server/realtime.js`.

| Event | Direction | Data | Status |
| --- | --- | --- | --- |
| clock | Server -> Socket, on connect | {serverTime} (ms since epoch) | Existing |
| ping | Client -> Server | Acknowledgement -> {serverTime} | Existing |
| auction:join | Client -> Server | {listingId}, ack -> {ok} or {error, status} | Existing (KAN-51) |
| auction:leave | Client -> Server | {listingId}, ack -> {ok} | Existing (KAN-51) |
| auction:bid | Server -> Auction room | {listingId, amount, bidderId, bid, minimumBid} | Existing (KAN-51) |
| auction:status | Server -> Auction room | {listingId, status} (`active`, `sold` or `ended`) | Existing (KAN-51) |
| message:new | Server -> User | {message} | Planned |
| notification:new | Server -> User | {notification}, see section 4 | Existing (KAN-47) |
| chat:join | Client -> Server | {conversationId}, ack -> {ok} or {error} | Existing (KAN-44) |
| chat:leave | Client -> Server | {conversationId} | Existing (KAN-44) |
| chat:send | Client -> Server | {conversationId, body}, ack -> {message} or {error, status} | Existing (KAN-44) |
| chat:typing | Client -> Server | {conversationId, typing} | Existing (KAN-46) |
| chat:typing | Server -> Chat room | {conversationId, userId, typing} | Existing (KAN-46) |
| chat:read | Server -> Chat room and both users | {conversationId, readerId, readAt} | Existing (KAN-46) |

Client -> Server events with an acknowledgement reply `{error, status}` on bad input (for example `auction:join` with a malformed `listingId` gets status 400). A payload that isn't an object is treated as `{}`.

Chat rooms are named `chat:<conversationId>`; only the buyer and seller can join. `chat:send` needs a verified email and allows 10 messages per 10 seconds per user. The server saves the message, updates the conversation's `lastMessage`, emits `message:new` with `{message}` to the chat room and to both users' rooms (each socket gets it once), then sends the recipient a `new_message` notification.

`chat:typing` is only relayed for a chat room the socket has joined, at most once a second per socket while `typing` is true; the sender's own socket doesn't get it back. Clients send `typing: true` every 2 seconds while the draft has text and `typing: false` when it is cleared, sent or blurred, and hide the indicator after 5 seconds without a new event. `POST /api/conversations/:id/read` emits `chat:read` when it marks at least one message read, so the sender can show a read receipt and the reader's other tabs clear the inbox unread count.

Auction rooms are named `auction:<listingId>`. Being outbid has no event of its own: the bidder gets a `notification:new` of type `outbid`, and the auction room's `auction:bid` carries the live price.

`auction:bid` is sent after the bid's transaction commits. `bid` is the saved bid in the same shape as `GET /api/listings/:id/bids` returns it, and `minimumBid` is the lowest amount the next bid must be. `auction:status` is sent by the auction job when it opens a scheduled auction (`active`) or closes one (`sold` or `ended`, after the transaction commits); the listing page reloads to show the result. Rooms are left on disconnect, so clients join again on every `connect` and then refetch the bid list to catch anything they missed.

**Bid panel countdown (KAN-51).** The listing page counts down to the server's `startsAt`/`endsAt` using server time: `serverNow()` from `src/lib/socketClient.js`, which applies the offset from the `clock` event (KAN-29) and pings again every minute. Signed-out viewers have no socket, so the page starts from its own render time and corrects it with the `serverTime` of `GET /api/listings/:id/bids`, which they poll every 15 seconds. A wrong browser clock changes neither the countdown nor which state (upcoming, live, ended) is shown. When the countdown reaches zero the page shows "closing" until the auction job's `auction:status` arrives.

## 4. Notifications

**Status:** Proposed, waiting for roles D and E to sign off (see [Sign-off](#sign-off) at the end of this section).

One format is used for the MongoDB document, `GET /api/notifications`, and the `notification:new` socket event.

### Fields

| Field | Stored as | Sent as | Notes |
| --- | --- | --- | --- |
| _id | ObjectId | String | |
| userId | ObjectId | String | Recipient, a `users._id` |
| type | String | String | One of the types below |
| listingId | ObjectId or null | String or null | The listing it is about. Null only for a `new_message` with no listing |
| actorId | ObjectId or null | String or null | The user who caused it. Null for system events (auction end) |
| message | String | String | Plain text written by the server, at most 280 characters. Clients show it as text, never as HTML |
| read | Boolean | Boolean | `false` when created |
| createdAt | Date | ISO 8601 string | |

User references are `users._id`, never Firebase UIDs, the same as `sellerId`, `buyerId` and `bidderId`. Clients link to the listing from `listingId`, and look up the actor's name through the user APIs if they need more than the message.

### Types

| Type | Sent to | actorId | When |
| --- | --- | --- | --- |
| offer_received | Seller | Buyer | A buyer makes an offer |
| offer_accepted | Buyer | Seller | The seller accepts the offer |
| offer_declined | Buyer | Seller | The seller declines the offer (offer status `rejected`) |
| outbid | Previous high bidder | New high bidder | Someone places a higher bid |
| auction_won | Winning bidder | null | An auction ends with bids |
| auction_ended | Seller and losing bidders | null | An auction ends, with or without bids |
| price_drop | Everyone watching the listing (KAN-37) | Seller | The seller lowers the price |
| listing_sold | Other buyers with a pending offer | null | The listing sells to someone else |
| new_message | Message recipient | Sender | A chat message arrives |

Example messages: `Alex offered $80 on "Used bicycle"`, `You were outbid on "Desk lamp": the bid is now $25`, `"Desk lamp" sold for $30`.

### Rules

1. **Save, then emit.** The server inserts the document into MongoDB first, then emits `notification:new` with `{notification}` to `user:<userId>`. If the insert fails, nothing is emitted. If the user is offline, nothing is lost: they get it from `GET /api/notifications`. For auction closing, notifications are saved in the same MongoDB transaction as the listing update. Live events are emitted only after the transaction commits.
2. **One helper.** Features create notifications only through `createNotification({userId, type, listingId, actorId, message, session})` in `src/lib/server/notifications.js`. It validates the type and IDs, trims the message, and saves the notification. Without a session, it also emits the notification immediately. With a session, the caller emits it after the transaction commits.
3. **No self-notifications.** If `actorId` equals `userId`, nothing is stored or sent and the helper returns null.
4. **Read state.** Only the recipient can change a notification, and only `read` to `true`: one at a time (`PATCH /api/notifications/:id`) or all at once (`POST /api/notifications/read-all`). Notifications are never edited otherwise.
5. **Order.** Newest first (`createdAt`, then `_id`, descending). Indexed on `{userId, createdAt, _id}`.
6. **Chat.** A chat message sends both `message:new` (the full message, for an open chat) and a `new_message` notification (for the bell).

### Example socket payload

```json
{
  "notification": {
    "_id": "6650f1c2a9e4b1d2c3f4a5b6",
    "userId": "6650e0a1a9e4b1d2c3f4a001",
    "type": "offer_received",
    "listingId": "6650e9b7a9e4b1d2c3f4a100",
    "actorId": "6650e0a1a9e4b1d2c3f4a002",
    "message": "Alex offered $80 on \"Used bicycle\"",
    "read": false,
    "createdAt": "2026-11-09T18:30:00.000Z"
  }
}
```

### Sign-off

These points differ from, or go beyond, the KAN-27 ticket text. Roles D and E confirm them (or ask for changes), then this section's status changes to **Agreed**.

- [ ] The ticket's "recipient uid" and "actor uid" are `userId` and `actorId`, holding `users._id`, not Firebase UIDs. Socket rooms are `user:<users._id>`.
- [ ] The ticket's "message text" is the `message` field, written by the server.
- [ ] Recipients per type, as in the Types table. In particular: `auction_ended` goes to the seller and losing bidders, and `listing_sold` goes to other buyers with a pending offer.
- [ ] Being outbid is a `notification:new` of type `outbid`, with no separate `outbid` event.
- [ ] Mark-all-read is `POST /api/notifications/read-all`.

| Role | Name | Agreed on |
| --- | --- | --- |
| D | | |
| E | | |