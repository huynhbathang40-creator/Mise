# Flow 2: Optional accounts (D17)

Task UX1, part 2. Sign up, log in, log out, forgot password (email and password), and Continue with Google.
Technology is Supabase Auth with a `public.profiles` table (D17). This doc is only the experience. Auth mechanics
(redirect URLs, RLS, role checks) belong to `supabase-auth-engineer` (SA1) and `security-privacy-expert`.

## The rule that shapes everything

**An account is never needed and never in the way.** Upload, Health Score, Learn, Auto-Clean, dashboard, insights,
Starter Kit, recipes, World Bank samples and install hints all work signed out, on first launch, offline. So:

- No login wall, no modal on launch, no "sign in to download", no nag banner, no badge counts, no "you're missing out".
- No pricing, plan, upgrade or payment wording anywhere (D11).
- Signing in or out never clears the user's file, recipes or settings on the device.
- The only route that needs a login is `/agents`, and only `super_admin` passes (D1, D17).

## What an account gives a user in v1 (honest answer)

**Nothing beyond sign-in itself.** Decisions keep every file, recipe and dashboard on the device (D0, D17: Supabase
holds `auth.users` and `profiles` only). The only thing an account unlocks is `/agents`, and that is for the owner.
For an ordinary user, v1 gives: an email address and a role of `user` stored in Supabase, and a place to sign out.

The UI must say this plainly (no invented benefits). Copy: "Accounts are optional. Everything in Mise works without
one. For now, an account only saves your email so we can offer more later." Nothing is promised.

**Owner question O1:** if ordinary accounts give no benefit yet, should public sign-up be visible in v1? Options:
- **A (recommended, matches D17 literally):** show Account in Settings with honest copy as above.
- **B:** build sign-up in the code but keep the entry hidden (the Account row appears only at `/agents` and by direct
  route) until there is a real benefit. Less to explain, no surprise data collection.
- Candidate future benefits, **not to be shown or promised**: syncing recipes between devices (this would need recipes
  stored server-side, which D17 and the decisions "Consequences" currently forbid), sharing a recipe link, saved
  language and settings. Each needs an owner decision first.

**Owner question O2:** can an ordinary user delete their account and data? Users expect it when an email is stored.
Doing it without the service-role key (never set) needs a database function the signed-in user can call on their own
row only. Ask `supabase-auth-engineer`. Until decided, the Account screen shows a "Delete my account" row only if the
function exists. If not shipped, Settings shows "To delete your account, email the owner" (needs a contact address
from the owner, O3).

## Where the entry point lives

- **Not in the tab bar.** The bar is for the core flow (Check, Clean, Dashboard, Kit, Learn; maximum 5).
- **Settings sheet** (a person/gear icon button, top corner of the large-title header on every tab, 44 x 44, accessible name "Settings"). Inside Settings: Language (EN/VI), AI on/off, "What we send", Install help, and one row **Account (optional)**. On wide screens Settings sits at the bottom of the sidebar.
- The Account row shows "Not signed in" or the email when signed in. It opens the Account sheet.
- A signed-in `super_admin` also sees an **Agent Console** row (convenience only; the server checks the role on every request). Ordinary users and signed-out people never see this row.
- Auth screens are sheets over whatever the person was doing, so the work behind them stays visible and untouched. Three
  deep routes exist because emails and Google return to the site: `/account/callback` (Google return), `/account/reset`
  (password reset link) and `/account/confirm` (email confirmation link). Route names are proposals for the
  front end and PWA tasks. The service worker must never serve these from cache (PW1), and they must work when opened
  from a mail app into the installed PWA or into the browser.

## Flow overview

```mermaid
flowchart TD
  any["Any screen (core flow)"] -->|"Settings"| settings["Settings sheet"]
  settings -->|"Account (optional)"| acct{"Signed in?"}
  acct -->|"no"| choose["Account sheet: Log in / Sign up / Continue with Google"]
  acct -->|"yes"| me["Account sheet: email, Sign out, (Agent Console if owner)"]

  choose -->|"Log in"| login["Log in form"]
  choose -->|"Sign up"| signup["Sign up form"]
  choose -->|"Continue with Google"| google["Leave for Google"]

  login -->|"Success"| back["Back to where you were + 'Signed in'"]
  login -->|"Wrong password"| login
  login -->|"Email not confirmed"| unconf["Confirm your email screen"]
  login -->|"Forgot password?"| forgot["Forgot password form"]

  signup -->|"Success, confirmation needed"| check["Check your email screen"]
  signup -->|"Success, no confirmation (not planned)"| back
  check -->|"Link opened"| confirm["/account/confirm"] --> back
  unconf -->|"Resend"| check

  forgot -->|"Send"| sent["Check your email (same wording whether or not the account exists)"]
  sent -->|"Link opened"| reset["/account/reset: choose new password"]
  reset -->|"Saved"| back
  reset -->|"Link expired or used"| expired["Link expired screen"]
  expired -->|"Send a new link"| forgot

  google -->|"Allowed"| cb["/account/callback"] --> back
  google -->|"Cancelled or failed"| gfail["Back at the Account sheet with a message"]

  me -->|"Sign out"| out["Signed out; work untouched"]
  back -.->|"Close at any point"| any
```

Every state has a way back to the core app: Close (x) top corner, Escape, and the Back link on each form.

## Screens

### S1. Account sheet, signed out

- Title **Account (optional)**. Under it, one honest sentence: "Everything in Mise works without an account. An account only saves your email for now."
- Privacy line with the on-device badge: "Your files stay on this device, with or without an account. An account stores your email address, nothing else."
- Buttons, stacked, full width, 48 px high, 12 px apart:
  1. **Continue with Google** (primary look; follows Google's sign-in branding rules for the logo and label, owner to confirm).
  2. **Log in with email** (secondary).
  3. **Create an account** (secondary).
  4. Text button **Not now** (closes; this is the same as the close control but visible, so nobody hunts for it).
- Primary action per screen is Continue with Google because it is one tap and has no password to remember. If the owner would rather not lead with Google, swap with Log in.

### S2. Log in

Fields (visible labels, not placeholders): **Email**, **Password** (with a **Show password** toggle button, 44 x 44, `aria-pressed`).
Links: **Forgot password?**, **Create an account**. Primary: **Log in**. Secondary: **Continue with Google**, **Back**.

| State | Behaviour |
|---|---|
| Empty | Fields empty; password manager can fill both. Log in button enabled (errors come on submit, not while typing) |
| Loading | Button shows "Logging in..." with `aria-busy="true"`, fields keep values, focus stays on the button. Cancel is not needed (short), but Close stays active. After 8 s with no answer: "This is taking longer than usual. You can wait or try again." with a Try again button |
| Wrong email or password | One message for both: "That email and password don't match. Check them and try again, or reset your password." Focus moves to the error summary (`role="alert"`), the fields get `aria-invalid="true"` and `aria-describedby`. Password is cleared, email kept. The message never says which one was wrong |
| Email not confirmed | Switches to S5 with the email shown and a **Resend confirmation email** button. (Whether Supabase reveals this before checking the password is for SA1 to confirm; if it does, it only shows after correct credentials) |
| Too many attempts (rate limit) | "Too many tries. Wait a few minutes, then try again." Plain text, no countdown that disappears |
| Offline or request failed | "You're offline, or Mise can't reach the sign-in service. Mise still works without an account. Check your connection and try again." Button **Try again**. Entered text is kept |
| Success | Sheet closes, focus returns to the Settings button (or to where the person was), a persistent `role="status"` line "Signed in as {email}" with **Dismiss** (no timer) |

### S3. Sign up

Fields: **Email**, **Password** (Show password toggle; helper "At least {min} characters. Paste from your password manager if you like."). **No** composition rules (no "one symbol and one capital"), **no** repeat-password field (the Show toggle replaces it), **no** CAPTCHA puzzle or "what is 4 + 7" test (WCAG 3.3.8). Primary: **Create account**. Also: **Continue with Google**, **I already have an account**, **Back**. A short note: "By creating an account you agree to the privacy note." linking the privacy page (owner to confirm there is one; no terms-of-sale wording).

| State | Behaviour |
|---|---|
| Empty | As S2 |
| Loading | "Creating your account..." busy button |
| Email invalid | Inline, linked to the field: "That doesn't look like an email address. Check it, for example name@example.com." |
| Password too short or too common | "Use at least {min} characters." / "That password is easy to guess. Try a longer one." |
| Success, needs confirmation | S4 (Check your email). Nothing says whether the email already existed (anti-enumeration; SA1 confirms Supabase behaviour with confirmation on) |
| Already registered | The same S4 screen is shown; the real owner of that email gets a sensible message by email. The UI never says "this email is taken" |
| Offline or failure | As S2 |

### S4. Check your email (after sign up or forgot password)

- Title **Check your email**. Body: "We sent a link to {email}. Open it on this device to finish." For forgot password: "If {email} has an account, we sent a link to reset the password."
- Actions: **Resend email** (disabled for {seconds} s after a send; the remaining time is plain text updated at most every 10 s so a screen reader is not flooded; the button also has `aria-disabled` text "Available in {seconds} seconds"), **Use a different email** (back), **Close**. Help: "Nothing arrived? Look in spam or junk, and check the address above."
- No auto-advance, no timeout. If the person opens the link on another device, that device completes it (the first device remains signed out and the text says so).

### S5. Confirm your email (unconfirmed account logs in)

"{email} isn't confirmed yet. Open the link we sent, or ask for a new one." Buttons: **Resend confirmation email**, **Use a different email**. Same cooldown as S4.

### S6. Email confirmation link (`/account/confirm`)

| State | Behaviour |
|---|---|
| Loading | "Confirming your email..." in the page body, `aria-live="polite"` |
| Success | "Your email is confirmed. You're signed in." Primary **Continue to Mise** (to the saved return place, see below) |
| Expired or used | "This link has expired or was already used." Button **Send a new link** (asks for the email), **Log in** |
| Error | "We couldn't confirm your email. Try the link again, or ask for a new one." |

### S7. Forgot password

Field **Email**. Primary **Send reset link**. Back to Log in.

- On send, always S4 (reset wording), whether or not the account exists. Never "no account with that email".
- Rate limited: "We just sent one. Wait a minute before asking again."
- Offline: as S2.

### S8. Reset link landing (`/account/reset`)

| State | Behaviour |
|---|---|
| Loading | "Checking your link..." |
| Ready | Title **Choose a new password**; field **New password** with Show toggle; same rules as S3; primary **Save password**. `autocomplete="new-password"` so a password manager offers to update the saved entry |
| Saving | Busy button |
| Success | "Password changed. You're signed in." **Continue to Mise** (also signs out other devices if SA1 recommends; copy "Other devices were signed out" only if true) |
| **Expired or already used link** | Title **This reset link no longer works**. "Links expire after a short time and work once. Ask for a new one." Primary **Send a new link** (email field, prefilled if known), **Back to log in**. No technical codes shown |
| Error | "We couldn't save the new password. Try again, or ask for a new link." |
| Offline | As S2, the typed password stays in the field |

### S9. Continue with Google

1. Tapping the button first **saves the current work to IndexedDB** (the app already persists session state across reloads) and stores a `returnTo` path in local storage. `returnTo` must be a same-site path from an allow-list of app routes (never a full URL), so it cannot become an open redirect.
2. The page leaves for Google. Below the button, while loading: "Opening Google..." (`role="status"`).
3. On return to `/account/callback`:

| Outcome | UI |
|---|---|
| Success | "Signed in as {email}" and the person lands on `returnTo` with their file, score and recipes intact |
| **Cancelled by the person** (`access_denied` or Back from Google) | Account sheet reopens with "Google sign-in was cancelled. Nothing changed." Buttons: **Try Google again**, **Log in with email**, **Not now** |
| **Failure** (provider error, state mismatch, network) | "Google sign-in didn't work. Try again, or use your email instead." Same buttons. No raw error text, but a short code in small type for support ("Code: {code}") |
| Offline on return | "You're offline. Sign in needs a connection. Mise still works without an account." |
| Email already used with a password account | Whatever Supabase's linking setting does (SA1 to decide). If not linked: "An account with this email already exists. Log in with your email and password." No hint about the Google side beyond that |

Verify on real devices (PW1, Kai, QA): OAuth redirects from the **installed iOS PWA** and the Android WebAPK; Google refuses embedded
webviews, so check the flow opens correctly and returns into the installed app. If the return lands in Safari, show
"Signed in. You can return to the Mise app." instead of a dead end.

### S10. Account sheet, signed in

Shows: **{email}** (and "Signed in with Google" or "with email"), a short line "Your account stores your email only. Your files and recipes stay on this device.", **Sign out**, and for `super_admin` only **Agent Console**. Optional **Delete my account** (see O2). Link to the privacy note.

### S11. Log out

- **Sign out** acts immediately: no confirm dialog (signing back in is cheap, so confirmation is noise). Result: a persistent status "Signed out. Your files and recipes on this device were not changed." with **Dismiss**.
- Sign out never clears IndexedDB. A line in the signed-in sheet says so ("Signing out keeps your files and recipes on this device. Clear them in Settings if this is a shared device"), and Settings offers a clearly-labelled **Clear data on this device** with a confirm, which is not part of this flow.
- On `/agents`, sign out returns to the public Home. Any in-flight chat draft is lost with a warning if there is unsent text ("You have an unsent message. Sign out anyway?"), the only confirm in this flow because Undo is impossible.
- Session expired while the app is open: no interruption of the core app. If the person is in `/agents`, see below.

## `/agents` for people who are not the owner

The Agent Console is not a feature for end users, so it must not tease. States, in the order `/agents` resolves:

```mermaid
flowchart TD
  open["Open /agents"] --> load["Checking your access (no console UI yet)"]
  load -->|"no session"| login["Owner sign-in: same log in form + note"]
  load -->|"session, role = super_admin"| console["Agent Console"]
  load -->|"session, any other role"| denied["Not available for this account"]
  load -->|"network error"| neterr["Can't check your access"]
  login -->|"signed in as super_admin"| console
  login -->|"signed in as user"| denied
  denied -->|"Back to Mise"| home["Home"]
  denied -->|"Sign out"| login
  console -->|"401 from a Function"| expired["Session ended: Log in again"]
  console -->|"403 from a Function"| denied
```

| State | What shows |
|---|---|
| **Checking** | A plain full-page skeleton and the line "Checking your access..." No console layout, agent names or chat box render before the check. The console code should not even be fetched for non-owners (ask Otto and Vera to code-split it) |
| **Signed out** | Title **Owner sign-in**. "This area is for the Mise owner. The rest of Mise works without an account." The standard log in form (email, password, Google), plus **Back to Mise**. No sign-up link here |
| **Signed in, not `super_admin`** | Title **This area isn't available for your account**. Body: "The Agent Console is for the Mise owner. Your account works fine and everything else in Mise is open to you." Primary **Back to Mise**, secondary **Sign out**. It shows **no** list of agents, no role names, no hint about how to get access, no contact for promotion. The role value is never shown |
| **Role check failed** (offline, server down) | "We couldn't check your access. Check your connection and try again." **Try again**, **Back to Mise**. This is not shown as "denied" |
| **Function returns 403 mid-use** (role changed) | Switch to the "not available" screen and discard cached console data |
| **Function returns 401** (token expired) | "Your session ended. Log in again to continue." Log in form; the unsent chat text is kept in memory while the sheet is open |
| **Sign-up attempts to become owner** | There is no UI for it. Roles only change in the database by the owner (D17). The UI makes no claim about roles beyond what the server returns |

The client-side role display is a convenience. The server decides on every request (D17), and a screen showing the console to the wrong person is a bug, never a rule.

## Language, privacy and "What we send"

- Auth sheets switch EN/VI with the app and carry `lang` on the container. Email text is in the language chosen when the person signed up (SA1 sets Supabase email templates; Insight Writer provides EN and VI template text, task IW1).
- Privacy: each auth screen has the short line "Your files stay on this device". "What we send" gets a new entry: **Account**: email address and hashed password go to the sign-in service only when you sign up or log in; files, rows and schema are never sent to it. For Google: Google sees that you are signing in to Mise. Owner and Vera to confirm wording.
- No analytics or tracking on auth screens.

## Accessibility

- Each auth screen is a `role="dialog"` sheet (or the page body on the deep routes) with `aria-labelledby`. On open, focus goes to the title (`tabindex="-1"`). Focus is trapped and returns to the invoking Settings button on close. On the deep routes, focus goes to the main heading.
- Real `<form>`, `<label for>`, `<button type="submit">`. Enter submits. Labels are visible and persist, never placeholder-only. `autocomplete` values: Log in `username` and `current-password`; Sign up `email` or `username` and `new-password`; Reset `new-password`. `type="email"`, `inputmode="email"`, `autocapitalize="none"`, `spellcheck="false"`. Pasting is allowed everywhere. No input is disabled on paste. Password managers must work in the installed PWA (WCAG 3.3.8).
- Errors: an error summary at the top (`role="alert"`) says what happened and what to do; each invalid field has `aria-invalid="true"`, an inline message linked with `aria-describedby`, and the first invalid field gets focus after the summary is read. Messages are never colour-only (icon plus words).
- Show password toggle is a `<button>` with an accessible name that changes ("Show password" and "Hide password") plus `aria-pressed`. The password type is switched without losing the caret or value.
- Targets 44 x 44, 12 px gap, buttons full width on phones, safe-area padding at the bottom. Primary actions in the thumb zone at the bottom of the sheet.
- `aria-live="polite"` for "Signing in...", "Signed in", cooldown text (throttled), and "Opening Google...". Nothing that carries an action disappears on a timer; every status has Dismiss.
- The Google button has a text label "Continue with Google" (the logo is decorative, `aria-hidden`), contrast 4.5:1 against its own background in light and dark.
- 200% text: the sheet scrolls and reflows, buttons wrap their labels, no horizontal scroll. `prefers-reduced-motion`: fade only. `prefers-reduced-transparency`: solid sheet.
- Reading order matches visual order: title, explanation, fields, errors near their fields, primary, secondary.
- Verify with VoiceOver (iPhone) and TalkBack (Pixel) before release, including the Show password toggle and the error summary.

## Offline and the service worker

- Core app: unaffected.
- Auth forms: when the browser reports offline, a persistent line at the top of the sheet reads "You're offline. Sign in needs a connection. Mise still works without an account." The submit buttons stay enabled (navigator.onLine can be wrong); a failed request shows the S2 offline error and keeps what was typed.
- A session already stored on the device keeps the signed-in label offline. `/agents` and every `/api/agents/*` call need a connection and show the "couldn't check your access" state.
- The service worker never caches `/account/*`, `/auth/*` or the Supabase calls; deep-link returns always hit the network (task PW1). A stale callback page would break sign-in.

## Copy keys (Insight Writer fills EN and VI)

No VI yet. Seed EN is a draft for judging the screens. Keys are `account.*`. Shared words in `common.*` already exist.

| Key | Where | Seed EN |
|---|---|---|
| `account.entry.row` | Settings row | Account (optional) |
| `account.entry.signedOut` | row value | Not signed in |
| `account.entry.settingsButton` | icon button name | Settings |
| `account.intro.title` | S1 | Account (optional) |
| `account.intro.honest` | S1 | Everything in Mise works without an account. An account only saves your email for now. |
| `account.intro.privacy` | S1, all auth screens | Your files stay on this device, with or without an account. An account stores your email address, nothing else. |
| `account.cta.google` | button | Continue with Google |
| `account.cta.login` | button | Log in with email |
| `account.cta.signup` | button | Create an account |
| `account.cta.notNow` | button | Not now |
| `account.cta.back` | link | Back |
| `account.login.title` | S2 | Log in |
| `account.login.email` | label | Email |
| `account.login.password` | label | Password |
| `account.login.submit` | button | Log in |
| `account.login.loading` | busy | Logging in... |
| `account.login.slow` | after 8 s | This is taking longer than usual. You can wait or try again. |
| `account.login.forgot` | link | Forgot password? |
| `account.login.wrong` | error | That email and password don't match. Check them and try again, or reset your password. |
| `account.login.rateLimit` | error | Too many tries. Wait a few minutes, then try again. |
| `account.signup.title` | S3 | Create an account |
| `account.signup.passwordHelp` | helper | At least {min} characters. Paste from your password manager if you like. |
| `account.signup.submit` | button | Create account |
| `account.signup.loading` | busy | Creating your account... |
| `account.signup.haveAccount` | link | I already have an account |
| `account.signup.privacyNote` | note | By creating an account you agree to the privacy note. |
| `account.error.emailInvalid` | field error | That doesn't look like an email address. Check it, for example name@example.com. |
| `account.error.passwordShort` | field error | Use at least {min} characters. |
| `account.error.passwordWeak` | field error | That password is easy to guess. Try a longer one. |
| `account.error.offline` | error | You're offline, or Mise can't reach the sign-in service. Mise still works without an account. Check your connection and try again. |
| `account.error.generic` | error | Something went wrong. Try again in a moment. |
| `account.error.retry` | button | Try again |
| `account.password.show` / `.hide` | toggle names | Show password / Hide password |
| `account.check.title` | S4 | Check your email |
| `account.check.signup` | S4 | We sent a link to {email}. Open it on this device to finish. |
| `account.check.reset` | S4 | If {email} has an account, we sent a link to reset the password. |
| `account.check.help` | S4 | Nothing arrived? Look in spam or junk, and check the address above. |
| `account.check.resend` | button | Resend email |
| `account.check.resendWait` | disabled text | Available in {seconds} seconds |
| `account.check.otherDevice` | S4 | If you open the link on another device, you'll be signed in there. |
| `account.check.changeEmail` | link | Use a different email |
| `account.unconfirmed.title` | S5 | Your email isn't confirmed yet |
| `account.unconfirmed.body` | S5 | {email} isn't confirmed yet. Open the link we sent, or ask for a new one. |
| `account.unconfirmed.resend` | button | Resend confirmation email |
| `account.confirm.loading` | S6 | Confirming your email... |
| `account.confirm.success` | S6 | Your email is confirmed. You're signed in. |
| `account.confirm.expired` | S6 | This link has expired or was already used. |
| `account.confirm.error` | S6 | We couldn't confirm your email. Try the link again, or ask for a new one. |
| `account.confirm.continue` | button | Continue to Mise |
| `account.forgot.title` | S7 | Forgot your password? |
| `account.forgot.body` | S7 | Enter your email and we'll send a link to choose a new one. |
| `account.forgot.submit` | button | Send reset link |
| `account.forgot.rateLimit` | error | We just sent one. Wait a minute before asking again. |
| `account.reset.checking` | S8 | Checking your link... |
| `account.reset.title` | S8 | Choose a new password |
| `account.reset.newPassword` | label | New password |
| `account.reset.submit` | button | Save password |
| `account.reset.saving` | busy | Saving... |
| `account.reset.success` | S8 | Password changed. You're signed in. |
| `account.reset.expiredTitle` | S8 | This reset link no longer works |
| `account.reset.expiredBody` | S8 | Links expire after a short time and work once. Ask for a new one. |
| `account.reset.sendNew` | button | Send a new link |
| `account.reset.error` | S8 | We couldn't save the new password. Try again, or ask for a new link. |
| `account.google.opening` | S9 | Opening Google... |
| `account.google.success` | S9 | Signed in as {email} |
| `account.google.cancelled` | S9 | Google sign-in was cancelled. Nothing changed. |
| `account.google.failed` | S9 | Google sign-in didn't work. Try again, or use your email instead. |
| `account.google.code` | S9 | Code: {code} |
| `account.google.again` | button | Try Google again |
| `account.google.exists` | S9 | An account with this email already exists. Log in with your email and password. |
| `account.google.openApp` | S9, iOS return fallback | Signed in. You can return to the Mise app. |
| `account.status.signedIn` | status | Signed in as {email} |
| `account.status.signedOut` | status | Signed out. Your files and recipes on this device were not changed. |
| `account.status.dismiss` | button | Dismiss |
| `account.me.method.email` / `.google` | S10 | Signed in with email / Signed in with Google |
| `account.me.stores` | S10 | Your account stores your email only. Your files and recipes stay on this device. |
| `account.me.signOut` | button | Sign out |
| `account.me.signOutKeeps` | S10 | Signing out keeps your files and recipes on this device. |
| `account.me.agentConsole` | owner row | Agent Console |
| `account.me.delete` | row (if O2 shipped) | Delete my account |
| `account.signOut.unsentDraft` | `/agents` only | You have an unsent message. Sign out anyway? |
| `account.offline.banner` | auth sheets | You're offline. Sign in needs a connection. Mise still works without an account. |
| `agents.gate.checking` | `/agents` | Checking your access... |
| `agents.gate.signedOutTitle` | `/agents` | Owner sign-in |
| `agents.gate.signedOutBody` | `/agents` | This area is for the Mise owner. The rest of Mise works without an account. |
| `agents.gate.deniedTitle` | `/agents` | This area isn't available for your account |
| `agents.gate.deniedBody` | `/agents` | The Agent Console is for the Mise owner. Your account works fine and everything else in Mise is open to you. |
| `agents.gate.back` | button | Back to Mise |
| `agents.gate.checkFailed` | `/agents` | We couldn't check your access. Check your connection and try again. |
| `agents.gate.sessionEnded` | `/agents` | Your session ended. Log in again to continue. |
| `whatWeSend.account` | "What we send" panel | Account: your email address and password go to the sign-in service only when you sign up or log in. Your files, rows and column names are never sent to it. |

## Open owner questions

- **O1** Show public sign-up in v1 even though it gives nothing yet beyond sign-in (see above)? Recommend A, with the honest copy.
- **O2** Allow self-service account deletion (needs a database function; no service-role key)?
- **O3** Contact address for privacy or deletion requests; a short privacy note page text (Insight Writer drafts, owner and Vera approve).
- **O4** Should Google be the first button, or log in with email first?
- **O5** Minimum password length (suggested 8, Supabase's default is lower) and whether email confirmation stays on (recommended yes).

## Acceptance criteria (QA)

| Id | Criterion |
|---|---|
| AC-1 | A new visitor reaches Home, loads a sample, cleans, sees the dashboard and downloads the Starter Kit with no auth prompt at any point, online or offline. No screen mentions price, plan or payment. |
| AC-2 | Account is reachable from Settings on every tab in at most 2 taps, and is not in the tab bar. |
| AC-3 | Sign up with email and password shows the "Check your email" screen. The wording is identical for a new and an already-registered email. |
| AC-4 | Log in with wrong password shows one generic message, clears the password, keeps the email and moves focus to the error. |
| AC-5 | Unconfirmed account shows S5 with a Resend that has a visible cooldown. |
| AC-6 | Forgot password shows the same wording whether or not the account exists. An expired or reused reset link shows "This reset link no longer works" with Send a new link. |
| AC-7 | Google cancel shows "cancelled, nothing changed" with three ways forward. Google failure shows the failure message with a code. Neither leaves a blank page. |
| AC-8 | After Google sign-in (or any auth round trip) the loaded file, score and saved recipes are still there and the person returns to the screen they left. `returnTo` accepts only same-site allow-listed paths. |
| AC-9 | Sign out needs no confirm, shows a persistent status with Dismiss, and leaves IndexedDB data intact. |
| AC-10 | Offline: auth forms show the offline banner and keep typed text; the core app is unaffected; callbacks are never served from the service worker cache. |
| AC-11 | `/agents` signed out shows Owner sign-in; signed in as `user` shows the "not available" screen with no console UI, no agent names, no role value, and the console bundle is not requested; `super_admin` sees the console; a 403 mid-session switches to the denied screen. |
| AC-12 | A new sign-up cannot reach `/agents` by any UI path, and a tampered client role still gets 403 from every `/api/agents/*` Function (security test, owned by QA and Vera). |
| AC-13 | Accessibility on iPhone 13 and Pixel 7 profiles for every auth screen in EN and VI: axe clean; all controls at least 44 x 44; focus into the dialog, trapped, returned on close; labels, `autocomplete` values and `aria-invalid` and `aria-describedby` as specified; Show password has a changing name and `aria-pressed`; no horizontal scroll at 200% text; no timed message; no CAPTCHA or puzzle; paste and password managers work. |
| AC-14 | Manual VoiceOver and TalkBack pass on the sign-in, error and reset screens before release. |
| AC-15 | Every `account.*` and `agents.gate.*` key exists in EN and VI. Nothing in the UI promises a feature that does not exist. |
