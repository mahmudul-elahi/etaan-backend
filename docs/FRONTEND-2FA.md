# Staff sign-in without the 6-digit code

The backend can now switch two-step sign-in for staff off and on. While it is off, the website should skip
the page "Enter your code". That takes a change in two files, below.

## What the backend does

One setting in the backend's `.env`: `STAFF_TWO_STEP=false` is off, `true` (the default) is on.

| Call                          | Two-step on                                      | Two-step off                                   |
| ----------------------------- | ------------------------------------------------ | ---------------------------------------------- |
| `POST /admin/auth/login`      | `{ challengeId, expiresAt, codeRequired: true }` | the same, with `codeRequired: false`           |
| `POST /admin/auth/verify-2fa` | needs the right `code`                           | `code` can be left out; any 6 digits also work |

Everything else stays the same: both calls are still needed, `verify-2fa` still answers `{ staff, tokens }`, and
a wrong password is still 401 `INVALID_CREDENTIALS`.

**Nothing breaks if you change nothing.** The code page then still shows, and any 6 digits get through.

## The change

When the answer says `codeRequired: false`, the website's server makes the second call itself and sets the staff
cookies. The browser needs no change: it still opens `/admin/login/2fa?returnTo=…`, and `adminGate` already
sends signed-in staff from there to `returnTo`.

```diff
diff --git a/src/lib/api-handlers/admin/staff-login.ts b/src/lib/api-handlers/admin/staff-login.ts
--- a/src/lib/api-handlers/admin/staff-login.ts
+++ b/src/lib/api-handlers/admin/staff-login.ts
@@ -3,7 +3,7 @@ import "server-only";
 import type { NextRequest } from "next/server";

 import { RATE_LIMITS } from "@/constants/security/rate-limits";
-import { setChallengeCookie } from "@/lib/admin/admin-cookies";
+import { setAdminCookies, setChallengeCookie } from "@/lib/admin/admin-cookies";
 import { staffHeaders } from "@/lib/admin/staff-headers";
 import { checkLimits } from "@/lib/api-handlers/auth/check-limits";
 import { byIdentity } from "@/lib/api-handlers/auth/limit-keys";
@@ -17,6 +17,7 @@ import { clientIp } from "@/lib/rate-limit/client-ip";
 import { callDataSource } from "@/lib/data-source/call-data-source";
 import {
   backendStaffChallengeSchema,
+  backendStaffSessionSchema,
   staffLoginRequestSchema,
 } from "@/validations/api/admin/auth-schemas";
 import type { StaffLoginRequest } from "@/types/api/admin/auth";
@@ -49,8 +50,20 @@ export async function staffLogin(request: NextRequest) {
     backendStaffChallengeSchema,
   );
   if (!result.ok) return jsonError(result.error, requestId);
-  return setChallengeCookie(
-    jsonData({ next: "2fa" }, undefined, requestId),
-    result.data.challengeId,
+  const { challengeId, codeRequired } = result.data;
+  const answer = jsonData({ next: "2fa" }, undefined, requestId);
+  if (codeRequired) return setChallengeCookie(answer, challengeId);
+  // Two-step sign-in is off: finish it here. The browser still goes to the code page, and
+  // adminGate sends whoever is signed in straight on to returnTo.
+  const session = await callDataSource(
+    {
+      method: "POST",
+      path: "/admin/auth/verify-2fa",
+      body: { challengeId },
+      headers: staffHeaders(request, requestId),
+    },
+    backendStaffSessionSchema,
   );
+  if (!session.ok) return jsonError(session.error, requestId);
+  return setAdminCookies(answer, session.data.tokens);
 }
diff --git a/src/validations/api/admin/auth-schemas.ts b/src/validations/api/admin/auth-schemas.ts
--- a/src/validations/api/admin/auth-schemas.ts
+++ b/src/validations/api/admin/auth-schemas.ts
@@ -14,6 +14,8 @@ export const staffLoginRequestSchema = z.object({
 export const backendStaffChallengeSchema = z.object({
   challengeId: z.string().min(16).max(128),
   expiresAt: z.number().int().positive(),
+  // false: the backend has two-step sign-in off (STAFF_TWO_STEP=false). Older backends: always true.
+  codeRequired: z.boolean().default(true),
 });

 // Browser → BFF: only the code; the challenge comes from the cookie.
```

`default(true)` keeps the mock and older backends working as they do now.

## Tested

On a copy of `32c580d` with this change, in a real browser against the backend:

- off: password, then straight to the page that was asked for (`/admin/products`)
- on: password, then the code page, as before

Lint, the build and `mock-admin-auth.test.ts` pass. A test of your own for `codeRequired: false` is still
missing: the mock always asks for the code.

## Please don't remove the code page

Two-step sign-in comes back before real orders start, because the console shows customers' names, phones and
addresses. The page then has to be there again. The code comes from an authenticator app on the phone, so it
needs no email or SMS service.
