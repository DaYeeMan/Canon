# Canon

A private, single-owner journal organized as seasons and episodes. Supabase policies protect journal records and photos; the sign-in screen is not a substitute for those policies. Static bundles include only a fictional demo fixture and must not contain private data.

## Local checks

Use Node.js 24 or 26. With dependencies installed, run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`. Auth tests use synthetic UI mocks and SDK transport fixtures only. Without configuration, the app fails closed.

## Auth setup and verification

In an authorized test project, manually provision a test account and disable **Allow new users to sign up** (and anonymous sign-ins) in Supabase Auth. No public signup UI is provided, but the project setting must enforce it. Set `VITE_SUPABASE_URL` to the HTTPS public project URL and `VITE_SUPABASE_PUBLISHABLE_KEY` to the publishable key (or set `VITE_SUPABASE_ANON_KEY` to the legacy anon key instead). Never provide service-role or secret keys. HTTP is accepted only for a loopback Supabase instance in Vite development mode.

The direct recovery route is `/#/reset-password`. Allowlist the exact app origin with its root slash in Auth redirect URLs; Canon sends that root as `redirectTo`. Configure the **Reset Password** email template with this link, replacing the default confirmation link:

```html
<a href="{{ .RedirectTo }}#/reset-password?type=recovery&amp;token_hash={{ .TokenHash }}">Reset your Canon password</a>
```

The fragment avoids a server rewrite and keeps the token hash out of frontend HTTP requests. Canon removes it from the address bar before rendering, then verifies the recovery OTP when the user continues. The recovery session is separate from journal sign-in and is not persisted. Reloading after the address is cleaned requires a fresh link. Default implicit bearer-token callbacks and PKCE-code callbacks are not accepted by this route.

## Authenticator setup and rollout

The owner needs an authenticator app that generates six-digit time-based codes (TOTP). At first sign-in on the new frontend, choose **Set up authenticator**, scan the QR code (or enter the setup key), and enter the current code. Set up on a trusted device; anyone with the password before first enrollment could attempt to configure a factor. If setup is interrupted before verification, start it again and scan the new QR code. Keep a secure backup of the authenticator entry, and never share its QR code, setup key, or one-time codes. Later sign-ins need the password and a current code. A verified session does not prompt again when opening photos or exporting. After enrollment, password reset requires a code from the existing authenticator, and does not replace it or sign you into the journal. If the authenticator is lost and has no backup, contact the trusted Supabase operator for identity-verified factor recovery; Canon does not issue recovery codes.

The trusted operator must confirm both TOTP enrollment and verification are enabled in the target project's Auth settings. Local `config.toml` does not set hosted options. Rehearse with synthetic data in the isolated test environment: enroll, reload and revisit a deep link without another prompt, sign out and sign in again, reject a wrong code, and verify email recovery followed by password plus TOTP sign-in. With the MFA migration applied, verify journal records, both photo variants, and backup access are denied before MFA and available only to the verified owner.

Production rollout requires separate owner approval. Deploy the MFA-capable frontend before applying its enforcement migration, then have the owner enroll and confirm a second sign-in in a fresh browser. Apply the reviewed migration immediately after that confirmation, verify the actual hosted policies and access, and do not leave the database on the old policy as a completed rollout. An old frontend cannot complete MFA; do not roll back the frontend alone after enforcing it.
