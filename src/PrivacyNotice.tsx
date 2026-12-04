export function PrivacyNotice() {
  return <article className="auth privacy-notice" aria-labelledby="privacy-title">
    <h1 id="privacy-title">Privacy</h1>
    <p>Canon is a private, single-owner journal. It has no public signup or sharing. Vercel hosts the site, Supabase handles sign-in and stores entries and resized photos, and Google’s email service sends password-reset messages. Journal content is access-controlled, not end-to-end encrypted.</p>
    <p>This browser stores your sign-in session and may keep unsaved drafts. Drafts can remain after sign-out, so avoid writing on a shared browser.</p>
    <p>Entries in Trash can be restored until permanent deletion begins. Downloaded backups are not encrypted and may still contain entries you delete later.</p>
    <p>Privacy questions? Contact Emmanuel Zhang at <a href="mailto:dymteam23@gmail.com">dymteam23@gmail.com</a>.</p>
    <a href="#/">Back to Canon</a>
  </article>;
}
