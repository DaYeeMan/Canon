# Canon

A private journal organized as seasons and episodes. This pilot contains only a synthetic journal fixture. Supabase Auth is wired up; journal storage and ownership policies are not part of this card. The UI gate is not a substitute for those policies. Static bundles include the fictional fixture and must not contain private data.

## Local checks

Use Node.js 24 or 26. With dependencies installed, run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`. Auth tests use synthetic UI mocks and SDK transport fixtures only. Without configuration, the app fails closed.

## Auth setup and verification

In an authorized test project, manually provision a test account and disable **Allow new users to sign up** (and anonymous sign-ins) in Supabase Auth. No public signup UI is provided, but the project setting must enforce it. Set `VITE_SUPABASE_URL` to the HTTPS public project URL and `VITE_SUPABASE_PUBLISHABLE_KEY` to the publishable key (or set `VITE_SUPABASE_ANON_KEY` to the legacy anon key instead). Never provide service-role or secret keys. HTTP is accepted only for a loopback Supabase instance in Vite development mode.

The direct recovery route is `/#/reset-password`. Allowlist the exact app origin with its root slash in Auth redirect URLs; Canon sends that root as `redirectTo`. Configure the **Reset Password** email template with this link, replacing the default confirmation link:

```html
<a href="{{ .RedirectTo }}#/reset-password?type=recovery&amp;token_hash={{ .TokenHash }}">Reset your Canon password</a>
```

The fragment avoids a server rewrite and keeps the token hash out of frontend HTTP requests. Canon removes it from the address bar before rendering, then verifies the recovery OTP when the user continues. The recovery session is separate from journal sign-in and is not persisted. Reloading after the address is cleaned requires a fresh link. Default implicit bearer-token callbacks and PKCE-code callbacks are not accepted by this route.

Local browser verification passed with a provisioned synthetic user and Supabase/Mailpit: the user signed in, received the reset email, opened the direct recovery link, and changed the password. Public signup was disabled on the local backend. Hosted email delivery and Auth configuration remain release checks; repeat the recovery flow there, including expired-link and used-link rejection and signing in with the new password instead of the old one.
