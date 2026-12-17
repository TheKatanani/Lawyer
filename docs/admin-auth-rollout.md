# Admin sign-in and Next.js rollout

This branch is separate from the client reviews work. It does not configure or deploy the site.

## Pre-release checks

- Configure a production server-only `SESSION_SECRET` of at least 32 characters, using a securely generated value. A missing or short signing secret deliberately disables sign-in. Keep the existing value if it is strong and valid; rotation invalidates signed sessions and can affect stored links because payment token signing uses this same configuration. Plan any required rotation before release; keep payments off unless separately approved.
- Verify the intended production owner already has an enabled database account with the correct role and either a securely set individual password or a matching verified Firebase identity. Check other staff records as needed. Existing accounts with legacy shared/bootstrap passwords need a reset or deactivation through the approved operational process. An identity-provider account does not grant a site admin role by itself. Runtime provisioning from `SUPER_ADMIN_EMAILS` and runtime password fallback are removed. The sample admin seed only runs against an explicitly configured emulator with an explicit test initial password.
- Confirm a recovery operator has approved access, arrange a maintenance window, and verify login, settings, logout and the public consultation path on the real deployment before domain cutover. Do not test with live client records. No payment activation is part of this release.
- Next.js 15.5.31 is the smaller supported bridge for this codebase. The vendor support policy ends 15.x maintenance on Jan. 31, 2027. Test and plan migration to a currently patched 16.x release before that date.

## Local verification

Use a synthetic project on the Firestore emulator, an explicit synthetic signing secret and initial admin seed password, with payment access off. Do not point tests at production. Verify normal authorized sign-in, revoked/inactive and uninvited identities denied, weak/missing configuration fail-closed, and normal editor/dashboard save behavior in both locales where relevant.

Vendor advisories: https://nextjs.org/support-policy and https://nextjs.org/blog/december-2026-security-release .
