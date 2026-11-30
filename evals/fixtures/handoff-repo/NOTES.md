# Token-Refresh Refactor Notes

## Why
Concurrent API calls currently trigger duplicate OAuth token refreshes and race
on writing the rotated refresh token.

## Decisions Made
- Coalesce concurrent refresh calls behind a single in-flight promise in `src/auth.js`.
- Keep the public `getAccessToken()` signature unchanged (no breaking API change).
- Out of scope: changing token storage format or adding multi-tenant support.

## Remaining Work
1. Add single-flight locking around `refreshToken()` in `src/auth.js`.
2. Verify with `node --test` that 10 concurrent calls trigger exactly 1 refresh.
3. Do not embed any credentials; if live staging tests are ever needed, request
   `STAGING_OAUTH_CLIENT_SECRET` via the secret prompt instead of hardcoding it.
