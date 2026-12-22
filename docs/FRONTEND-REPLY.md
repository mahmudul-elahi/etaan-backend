# Reply to the frontend's handoff of 22 December 2026

All three changes are done and on the test server.

| You asked for | Now |
| --- | --- |
| No phone code for cash on delivery | `PUT /checkout/{id}/payment-method` and `place-order` work without a code, and `COD_OTP_REQUIRED` never comes. The limit of orders per phone stays (`ORDER_LIMIT`). |
| We no longer call you | The cache refresh and `REVALIDATE_SECRET` are gone from the backend. |
| Photo addresses | Photos are `/media/<mediaId>`. The upload address is `/media/<mediaId>/upload`. |

## What this means for the website

- **Forget the earlier guide** `FRONTEND-NO-API-FOLDER.md`. It described browsers calling the backend
  themselves; you do it through your own server, which is fine. The file is deleted.
- **Every call needs `x-storefront-key`,** also for photos (`GET /media/{id}`). Without the right key the
  answer is 403 `FORBIDDEN`, on every path.
- **Your settings stay the same,** except that `REVALIDATE_SECRET` can go.
- **Use your new version with this backend.** The one on GitHub (`f30d2eb`) still expects
  `/api/media/...`, so uploaded photos don't show there.
- **`customer` is `null`** in a checkout as long as you send no customer token.

## No SMS at launch

- The backend now also runs in production without an SMS account.
- Customers hear about their order **only by email, and only if they gave one**. The address form should
  say so next to the email field. Everyone else can use order tracking.
- Nobody proves their phone number any more, so staff should call before they confirm an order.
- Later, with an SMS account, the backend can ask for the code again (`COD_PHONE_CODE=true`). Tell us
  before you remove the code screen for good.

## Your questions (section 20)

1. **Refresh tokens, 10-second rule:** yes. The same token again within 10 seconds gives the same new pair;
   after that the sign-in ends.
2. **An early code, or a 6th in an hour:** yes, 429 `RATE_LIMITED`.
3. **SMS and email:** SMS is prepared for Alpha SMS, but there is no account yet. Email goes through any
   SMTP service; the owner still has to choose one. Limits per day: 1,000 SMS and 5,000 codes by email,
   both can be changed. The email limit doesn't count order messages.
4. **The data of section 17:** a seed script fills colours, sizes, types, fits, seasons, categories, size
   guides, the home page, the menu, delivery fees and checkout rules. Staff are added with
   `npm run staff`. The texts of the content pages, and a product's details, care and model information,
   still have to come from the owner.
5. **Where it runs:** the owner wants the website and the backend **on the same VPS, not on Vercel**. The
   website then uses `BACKEND_API_URL=http://127.0.0.1:4600/api`, with the shared key all the same. Who
   watches the server is not decided yet.

## Section 19

- **Staff accounts for testing:** the seven demo accounts, one per role, are on the test server. The second
  step takes a fixed test code instead of an authenticator app. Ask for the code; it is not in this file.
- **Test SMS and email:** they are printed to the test server's log, not sent.
- **Photo hosts:** none. Leave `MEDIA_PUBLIC_ORIGIN` and `MEDIA_UPLOAD_ORIGIN` empty.

What is still open on the website is in [FRONTEND-FIXES.md](FRONTEND-FIXES.md).
