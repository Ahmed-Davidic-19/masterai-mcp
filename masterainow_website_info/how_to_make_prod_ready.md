# How to make MasterAI Now production ready

This is the go-live runbook for the Google sign-in + $24 Verifiable Certificate
Pass release. Work through it **in order**: secrets first, then infrastructure,
then the launch test.

Everything below assumes you already finished `how_to_test_on_local.md` (sandbox
works end to end). Every section ends with a checkbox list.

> **Rule of thumb for the whole document:** a value that can move money, grant a
> certificate, or read other people's rows is a *server secret*. It goes in
> `wrangler secret put` (Cloudflare), never in a `NEXT_PUBLIC_*` variable, never
> in git, never in a log line.

---

## 1. Rotate every secret that has ever been shared or committed

**Why this is step one:** the current `.env.example` (and the repository history)
has contained a live Polar access token, a webhook secret, a signing secret and a
Supabase service-role key. Treat all of them as compromised — an organization
access token can create refunds and read customers, and a service-role key can
edit every row in your database. Rotating is cheaper than arguing about who saw
it.

### 1a. Generate strong replacements

```bash
openssl rand -hex 32   # CERTIFICATE_SIGNING_SECRET
openssl rand -hex 32   # run again for any other signing/pepper value you add
openssl rand -hex 16   # if a dashboard asks you to "generate" a webhook secret
```

**Expected:** each command prints a 64-character (or 32-character) hex string.
Copy them into a password manager now; you will never print them again.

### 1b. Rotate in each dashboard

| Secret | Where to rotate | What to do with the old one |
| --- | --- | --- |
| `POLAR_ACCESS_TOKEN` | Polar → Settings → Organization Access Tokens | Revoke the old OAT immediately |
| `POLAR_WEBHOOK_SECRET` | Polar → Settings → Webhooks → your endpoint → *Generate new secret* | Save; Polar signs new deliveries with it. Old secret stops working instantly. |
| `CERTIFICATE_SIGNING_SECRET` | This repo (not a vendor secret) — generate with `openssl rand -hex 32` | Certificates signed with the old value stay valid as long as you keep verifying with the same value; changing it invalidates nothing already stored in `certificates` (ids are database-backed) but does invalidate *token-only* links (`?k=`). Plan the swap. |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API → *Reset / rotate JWT secret* (rotates all keys) | Also rotate the anon key in the same action and update the build variable |
| Google OAuth client secret | Google Cloud → Credentials → your client → *Reset secret* | Update Supabase → Authentication → Providers → Google |

**Expected:** each dashboard shows a new value and the old one is either revoked
or clearly superseded. Update all four storage locations before moving on:
`.env.local`, `.dev.vars`, Cloudflare Worker secrets, Cloudflare build variables.

### 1c. Check the git history, then keep it clean

```bash
git log --all --oneline -- .env.example
git log --all -S 'whsec_' --oneline
git log --all -S 'polar_oat_' --oneline
git log --all -S 'service_role' --oneline
```

**Expected:** you see which commits touched secrets. If any of them are on a
remote (GitHub/GitLab), assume the values are public — which is exactly why §1b
already rotated them.

If you want the values gone from history as well (nice to have, *after* rotating):

```bash
# Rewrites history - coordinate with every collaborator first.
brew install git-filter-repo
printf 'whsec_[REDACTED]
polar_oat_[REDACTED]
' > /tmp/redactions.txt
git filter-repo --replace-text /tmp/redactions.txt
git push --force-with-lease --all
```

Then verify:

```bash
git grep -n -E 'polar_oat_|whsec_|service_role|CERTIFICATE_SIGNING_SECRET="[a-f0-9]' $(git rev-list --all) | head
```

**Expected:** no output (or only the variable *names* in `.env.example` with empty
values).

### 1d. Make leaking harder in the future

* `.gitignore` already ignores `.env*` (except `.env.example`) and `.dev.vars`.
* Keep `.env.example` values **empty** — it is documentation, not configuration.
* Turn on the vendor-side scanning: Polar revokes leaked OATs automatically;
  GitHub secret scanning + Supabase's JWT rotation cover the rest.
* Never `console.log` an env object. The codebase only ever logs messages, and
  the Polar/webhook paths log `error.message`, never a header or a token.

**Checklist — §1**

- [ ] `CERTIFICATE_SIGNING_SECRET` regenerated with `openssl rand -hex 32` and stored in the password manager
- [ ] Polar access token (production and sandbox) rotated; old OATs revoked
- [ ] Polar webhook secret rotated on every endpoint (sandbox and production)
- [ ] Supabase service-role key (and anon key) rotated; build variable updated
- [ ] Google OAuth client secret reset; pasted into Supabase
- [ ] `git log -S` checks run; history cleaned or accepted as public
- [ ] `.env.example` committed with **empty** values only
- [ ] Every collaborator told to re-pull `.env.local`/`.dev.vars`

---

## 2. A separate production Supabase project

Never point production at the dev project: it holds fake purchases, test users
and a table you have been poking at from the SQL editor.

### 2a. Create it on the Pro plan (recommended)

Free projects **pause after ~1 week of inactivity**, and a paused project means a
504 for every request plus a sign-in outage. A paid project also gets:

* daily backups with point-in-time recovery (7 days on Pro)
* no automatic pausing
* a **spend cap** you can set, so an unexpected traffic spike cannot produce an
  unlimited bill (set it *just above* your expected usage; note that exceeding it
  can throttle rather than block, so monitor)
* compute upgrades if `pg_stat_statements` shows you are near the limit

**Expected:** Project Settings → Billing shows *Pro*, and Settings → Add-ons shows
backups enabled.

### 2b. Apply the migrations

```bash
npm run db:sql     # regenerate supabase/apply_all.sql (both migrations + a verification query)
supabase link --project-ref <prod-project-ref>
supabase db push
```

**Expected:** all three files apply (`20260920120000_auth_premium_progress.sql`,
`20260920120001_premium_functions.sql`, `20261021130000_blog_posts.sql`), ending with
*Finished supabase db push*.

If you prefer the SQL editor: paste **`supabase/apply_all.sql`** in one go and confirm
the verification rows at the bottom (5 TABLE, 5 FUNCTION, 6 POLICY, 1 TRIGGER). Never
apply only the first migration — the RLS policies live in the **second** one. The
third (`blog_posts`) is the guides table: without it `/blog` is an empty hub and the
related-guides blocks stay hidden, but nothing else breaks.

Then prove it from the outside — this is the go/no-go gate, because a missing RLS
policy is invisible everywhere else (the webhook writes `premium = true`, and the
certificate page stays locked):

```bash
npm run db:check        # against production: point .env.local at the prod project, or export the prod values
```

**Expected:** every line `PASS` and *"db:check OK"*. Any `FAIL` names the missing
migration file. See how_to_test_on_local.md §3d for the full table.

Then verify exactly like in the local guide (§3d) and confirm:

```sql
select table_name from information_schema.tables where table_schema='public' order by 1;
select tablename, policyname, cmd from pg_policies where schemaname='public' order by 1,2;
select proname, prosecdef from pg_proc
 where proname in ('complete_item','reset_items','recompute_premium','claim_purchases');
```

**Expected:** four functions. If `recompute_premium` / `claim_purchases` are
missing, migration `20260920120001_premium_functions.sql` was not applied and every
payment will fall back to a (slower, non-atomic) service-role write with a loud
warning in the logs — or, without the fallback, fail outright. This is the single
easiest thing to get wrong when the two migration files are applied "by hand".

**Expected:**

* `profiles`, `progress`, `purchases` (+ `certificates`) exist
* only `SELECT` policies on `profiles` and `purchases`, plus select/insert/update on `progress`
* `recompute_premium` and `claim_purchases` have `prosecdef = t` (security definer)
  and, thanks to the migration, are executable **only** by `service_role`
* `complete_item` has `prosecdef = f` (security invoker — it runs as the learner)

### 2c. Enable backups

* **Database → Backups**: confirm daily backups are on and note the retention.
* If your plan allows it, enable **PITR** — the difference between "we lost a day
  of purchases" and "we lost nothing".
* Take a manual backup right before the first live launch.

### 2d. Auth → URL Configuration

Supabase dashboard → **Authentication → URL Configuration**:

* **Site URL**: `https://masterainow.com`
* **Redirect URLs**:
  * `https://masterainow.com/auth/callback`
  * `https://www.masterainow.com/auth/callback` (if you serve `www`)
  * keep `http://localhost:3000/auth/callback` **only** if you still develop against
    this project (otherwise remove it — fewer allowed targets is better)

**Expected:** signing in from production returns to
`https://masterainow.com/auth/callback?...` and never to a `*.vercel.app`/`localhost`
origin.

### 2e. Review the RLS checklist

```sql
-- Every table in public must have RLS enabled
select tablename, rowsecurity from pg_tables where schemaname='public' order by 1;

-- Nothing should be writable to a user except their own progress
select tablename, policyname, cmd, roles from pg_policies where schemaname='public' order by 1,2;

-- Nobody but the service role may execute the premium writers
select routine_name, grantee, privilege_type
  from information_schema.routine_privileges
 where routine_schema = 'public'
   and routine_name in ('recompute_premium','claim_purchases','complete_item','reset_items');
```

**Expected checklist:**

- [ ] `rowsecurity = true` on `profiles`, `progress`, `purchases`, `certificates`
- [ ] policies: `profiles select own row` (SELECT), `purchases select own rows` (SELECT),
      `progress select/insert/update own row` — and **nothing else**
- [ ] no policy at all grants `anon` access to `profiles`, `purchases`, `progress`
- [ ] `recompute_premium` / `claim_purchases`: appears only for `service_role`
      (if `PUBLIC` or `authenticated` appears, re-run the migration's `revoke` statements)
- [ ] `certificates` has RLS on and no client policies (service role only)
- [ ] no table has `DELETE` granted to `authenticated` except progress ownership
- [ ] the storage bucket (if you add one later) is private

### 2f. Spend cap and abuse notes

* Supabase: set a spend cap; watch **Auth → Users** growth (a bot signing up is
  cheap, but a bot creating 100k users is not).
* Consider enabling **Auth → Attack Protection** (CAPTCHA) if you see fake signups.
* Supabase free/pro rate limits apply per project; the app writes progress in
  bursts of one `complete_item` call per interaction, which is far below them.

**Checklist — §2**

- [ ] Production project created (Pro recommended), not the dev project
- [ ] Both migrations applied to production and verified
- [ ] Backups/PITR enabled; manual backup taken before launch
- [ ] Auth Site URL = `https://masterainow.com`, redirect URLs include `/auth/callback`
- [ ] RLS checklist above all green
- [ ] Spend cap set; billing alerts configured

---

## 3. Google OAuth for production

1. Google Cloud Console → **OAuth consent screen** → **Publish app** so it says
   *In production* (otherwise only test users can sign in and everyone else sees
   "This app is blocked").
2. Fill in: app name, user support e-mail, app logo (120×120, no transparency),
   **authorized domains** (`masterainow.com`, `supabase.co`), developer contact.
3. Add the links Google asks for:
   * Privacy policy: `https://masterainow.com/privacy`
   * Terms of service: `https://masterainow.com/terms`
4. **Scopes**: keep only `openid`, `.../auth/userinfo.email`,
   `.../auth/userinfo.profile`. Add nothing else — extra scopes trigger a security
   review for no benefit.
5. **Credentials → your Web application client**:
   * Authorized JavaScript origins: `https://masterainow.com`, `https://www.masterainow.com`
   * Authorized redirect URIs: `https://<prod-project-ref>.supabase.co/auth/v1/callback`
     (Supabase's callback, unchanged from dev — just a different project ref)
6. Paste the client id/secret into Supabase (production project) → Authentication
   → Providers → Google, and confirm the provider is enabled.

**Expected:** Authentication → Users shows a new sign-in within seconds of the
first production login, and Google's consent screen shows *"In production"* with
your logo and policy links.

**Checklist — §3**

- [ ] Consent screen published (*In production*)
- [ ] App name/logo/support e-mail correct
- [ ] Authorized domains + redirect URI registered
- [ ] Privacy policy and terms URLs live before publishing
- [ ] Scope list minimal (profile + email only)
- [ ] Google provider enabled in the production Supabase project

---

## 4. Polar production

### 4a. Create the live organisation and product

1. Sign in at https://polar.sh (production, **not** sandbox) and create your
   organization. Complete the organisation profile: legal name, address, tax id,
   and the payout/bank details Polar needs to pay you.
2. **Products → New product**:
   * Name: `Verifiable Certificate Pass`
   * Description: one-time, lifetime access to the verifiable certificate for the
     ML & LLM lifecycle track. Mention that it does **not** unlock new lessons
     (the whole track is free) — that is what makes the offer honest.
   * Pricing: **One-time**, `$24.00` USD
   * Visibility: Public
3. Copy the **product id** → `POLAR_CERTIFICATE_PRODUCT_ID` (production value).
4. Product → Checkout link → copy the `buy.polar.sh` URL →
   `NEXT_PUBLIC_POLAR_CHECKOUT_URL` (your safety net if the API call fails).
5. **Settings → Tax & compliance**: make sure your country and tax settings are
   complete. Polar is the merchant of record, so it handles EU VAT/US sales tax —
   but only if the organisation profile is truthful.
6. **Settings → Refund policy**: write your policy down (Polar requires a statement
   and your customers need to see one). A simple, fair one: *"Full refund within
   14 days of purchase if the certificate has not been claimed."*

**Expected:** the product is live, its price reads `$24.00 one-time`, and the
checkout link opens a real checkout page.

### 4b. Create the live access token

**Settings → Organization Access Tokens → Create**: name it
`masterainow-worker-production`, scopes `checkouts:write`, `products:read`,
`orders:read`. Copy it once — this is `POLAR_ACCESS_TOKEN` for production.

**Expected:** the token starts with `polar_oat_` and is not the sandbox token.

### 4c. Create the production webhook endpoint

**Settings → Webhooks → Add Endpoint**:

* URL: `https://masterainow.com/api/webhooks/polar`
* Format: **Raw** (JSON)
* Events: `order.paid` **and** `order.refunded` (no others are needed; unknown
  events are acknowledged with a 2xx anyway)
* Generate the secret → `POLAR_WEBHOOK_SECRET`

**Expected:** the endpoint list shows it as enabled. Send yourself a test event
from the dashboard (*Send test event*) and confirm the delivery log shows **200**.
A 403 means the Worker has a different secret than the endpoint; a 503 means
`SUPABASE_SERVICE_ROLE_KEY` is missing on the Worker.

### 4d. Confirm the environment switch

```dotenv
POLAR_SERVER="production"
```

This is the only variable that decides production vs sandbox: the SDK target
(`https://api.polar.sh` vs `https://sandbox-api.polar.sh`) follows from it. It is
set as a plain Worker variable, not a secret.

**Expected:** a production checkout URL (`https://buy.polar.sh/...`) and a real
card on the page. Sandbox tokens against production (or the reverse) fail with an
`invalid_token` error in the Worker logs.

### 4e. Payouts and tax

* Complete **Finance & Payouts** in Polar, then watch the first payout land.
* Keep the invoices Polar issues on file — as merchant of record it invoices the
  customer, and your accounting needs the payout statements.
* Decide how you record revenue ($24 minus Polar's fee per transaction) before the
  first sale, not after.

**Checklist — §4**

- [ ] Live organisation created and verified (identity, bank, tax)
- [ ] `$24` one-time product published; product id captured
- [ ] `NEXT_PUBLIC_POLAR_CHECKOUT_URL` set from the live checkout link
- [ ] Live access token created and stored as a Worker secret
- [ ] `POLAR_SERVER="production"`
- [ ] Live webhook endpoint `https://masterainow.com/api/webhooks/polar` subscribed to `order.paid` + `order.refunded`
- [ ] Dashboard test event delivered with 200
- [ ] Payout details complete; refund policy published
- [ ] Sandbox values removed from the production environment

---

## 5. Cloudflare: build variables, secrets, domain

### 5a. Build variables (`NEXT_PUBLIC_*`)

Cloudflare dashboard → Workers & Pages → your Worker → **Settings → Variables and
Secrets → Build variables**. `next build` **inlines** these into the client bundle,
so they must exist at build time (a runtime secret cannot change them):

| Variable | Production value |
| --- | --- |
| `NEXT_PUBLIC_SITE_URL` | `https://masterainow.com` |
| `NEXT_PUBLIC_SUPABASE_URL` | `https://<prod-ref>.supabase.co` |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the production anon key (public by design) |
| `NEXT_PUBLIC_POLAR_CHECKOUT_URL` | the live checkout link |
| `NEXT_PUBLIC_GA_ID` | your GA4 measurement id, or leave it empty |

**Expected:** after a build, opening the site in an incognito window performs the
Supabase request against `https://<prod-ref>.supabase.co` (Network tab), not against
`localhost` or the dev project.

### 5b. Runtime secrets (`wrangler secret put`)

```bash
npx wrangler secret put SUPABASE_SERVICE_ROLE_KEY   # paste the value when prompted
npx wrangler secret put POLAR_ACCESS_TOKEN
npx wrangler secret put POLAR_WEBHOOK_SECRET
npx wrangler secret put CERTIFICATE_SIGNING_SECRET
npx wrangler secret put REVALIDATE_SECRET          # guides publish hook (openssl rand -hex 32)
npx wrangler secret put INDEXNOW_KEY               # also the /<key>.txt ownership file name
```

And the one plain runtime variable:

```bash
npx wrangler secret put POLAR_SERVER   # value: production  (a variable works too)
```

**Expected:**

```bash
npx wrangler secret list
```

lists exactly those names with **no values**. The values are never retrievable
through wrangler, the dashboard UI or the API — which is the point. To change one,
run `secret put` again and redeploy.

### 5c. Deploy and attach the domain

```bash
npm run deploy
```

Then Worker → **Settings → Domains & Routes → Add → Custom domain**:
`masterainow.com` and `www.masterainow.com`. Point DNS at the Worker (the custom
domain flow creates the CNAME/AAAA for you).

**Expected:** `curl -I https://masterainow.com` returns 200 with your security
headers, and `https://www.masterainow.com` either serves the site or 301s to the
bare domain (pick one and be consistent with the canonical URL in metadata).

### 5d. Compatibility flags

`wrangler.jsonc` already sets what this release needs:

* `nodejs_compat` — the Polar SDK verifier uses `node:crypto`/`Buffer`, and the
  certificate tokens use `node:crypto` HMAC. **Removing this flag breaks the
  webhook and the certificate signing.**
* `global_fetch_strictly_public` — server-side fetches (Polar API, Supabase) must
  be public URLs.
* `compatibility_date` — keep it current; re-test the webhook after bumping.

**Expected:** `npx wrangler tail` shows no `Disallowed operation called within
global scope` or `node:` errors after a deploy.

### 5e. Prove no secret reached the client bundle

```bash
npm run cf:build
# the client bundle lives in .open-next/assets/_next/static
for pat in 'service_role' 'polar_oat_' 'whsec_' 'SUPABASE_SERVICE_ROLE_KEY' 'CERTIFICATE_SIGNING_SECRET' 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9'; do
  echo "-- $pat"
  grep -rl "$pat" .open-next/assets/_next/static 2>/dev/null | head
done
```

**Expected:** every pattern prints nothing under `-- <pattern>`. (Names such as
`POLAR_ACCESS_TOKEN` may appear in *server* code inside `.open-next/server-functions`
— that is fine. What must never appear is any of it in
`.open-next/assets/_next/static`, which is what browsers download.)

Also confirm the certificate page is server-rendered per request:

```bash
curl -s https://masterainow.com/certificate | grep -c 'Sign in to unlock your certificate'
```

**Expected:** `1` while signed out, and the page shows the locked state for a
signed-in non-premium account — never a certificate.

**Checklist — §5**

- [ ] Build variables set for every `NEXT_PUBLIC_*` value
- [ ] `wrangler secret put` run for the four server secrets
- [ ] `POLAR_SERVER="production"` set on the Worker
- [ ] `npm run deploy` succeeded; `wrangler secret list` shows names only
- [ ] Custom domain + DNS attached; HTTPS working on both hostnames
- [ ] `nodejs_compat` (and the other flags) present in `wrangler.jsonc`
- [ ] Client bundle grep for secrets returns nothing
- [ ] `/certificate` renders the locked state server-side

---

## 6. Legal, privacy and data handling

The premium flow adds a *payment* on top of an account, which is exactly the
combination regulators care about. Ship the paperwork with the feature.

### 6a. Pages that must exist

| Page | Route | Must contain |
| --- | --- | --- |
| Privacy policy | `/privacy` (already exists — update it) | what you collect (Google account id + e-mail, progress items, purchases), why, where it is stored (Supabase), who else touches it (Polar as merchant of record, Cloudflare as host, Google as identity provider, GA4 **only with analytics consent**, Google AdSense **only with advertising consent**), retention, and how to get it deleted |
| Cookie policy | `/cookie-policy` (already exists) | the three categories (necessary / analytics / advertising), the cookies each one sets (`NEXT_LOCALE`, `sb-*`, `_ga*`, AdSense identifiers), that no ad unit renders before advertising consent, and the withdrawal route |
| Terms of service | `/terms` (already exists — update it) | what the $24 pass buys (the verifiable certificate for the completed track), that lessons stay free, that no employment/outcome is promised, that a refund is available per your policy |
| Refund policy | on the certificate page + terms | window, conditions, how to request, and how long it takes |

### 6b. Cookie / analytics / advertising consent

Three categories, one decision object (`consent: { analytics, marketing, decidedAt }`
in the `masterainow-academy` localStorage entry) and one Google signal
(`updateGoogleConsent()` in `src/lib/analytics.ts`):
**necessary** (always on), **analytics** (GA4) and **advertising** (AdSense).
Make sure:

* the banner is still shown before any GA **or** AdSense ad request — Consent Mode
  v2 defaults in `src/components/ConsentModeScript.tsx` deny analytics *and* ad
  storage, so Google's tags may load but may not store identifiers;
* a withdrawal path exists (the footer *Cookie settings* button reopens the banner
  on every page, and `/cookie-policy` embeds the same button);
* the privacy and cookie policies name the GA4 and AdSense cookies and explain how
  to withdraw.

**Expected:** with analytics rejected, DevTools → Network shows **no** request to
`googletagmanager.com`/`google-analytics.com` at all. With advertising rejected,
the AdSense loader (`pagead2.googlesyndication.com/.../adsbygoogle.js`) is the only
Google ad request and **no** `<ins class="adsbygoogle">` and no ad call is made;
granting advertising inserts the unit and fires the ad request.

### 6b-ii. AdSense production checklist

1. **Ownership file** — `https://masterainow.com/ads.txt` must answer `200` with
   `google.com, pub-5739852459663882, DIRECT, f08c47fec0942fa0`, and the AdSense
   dashboard → *Sites* → *Ads.txt* must read **Authorized**. It is a static asset
   (`public/ads.txt`), excluded from locale routing in the middleware matcher and
   typed in `public/_headers`, so it is never wrapped in a locale redirect.
2. **Site verification** — the loader is mounted site-wide in
   `src/app/[locale]/layout.tsx` (`src/components/AdSense.tsx`, `next/script`,
   fixed id → a single request), which is what the AdSense crawler looks for.
3. **Policy pages** — `/privacy`, `/cookie-policy`, `/terms` are live and linked
   from the footer in every locale; `/privacy-policy` 308-redirects to `/privacy`
   for reviewers expecting that URL.
4. **Consent mode** — every optional signal starts `denied` and is updated by the
   banner, which is the state Google requires for EEA/UK traffic.
5. **Placements** — `<AdUnit slot="…" />` renders nothing without a real slot id,
   so add the slot ids from *Ads → By ad unit* where the ads should appear, and
   keep them out of the interactive reader/playground so a misclick cannot land on
   an ad.
6. **Alternative CMP** — if you later need a Google-certified CMP (required by
   AdSense for EEA/UK traffic when Google serves ads there), keep the same
   `consent.marketing` gate so `AdUnit` behaviour does not change.

### 6b-iii. Guides and the IndexNow / publish hook

The blog is the other indexable surface, and it follows the same
thin-content rule as the tools:

1. **Quality gate** — English is always indexable; any other locale needs **five**
   published guides. Below that its hub and articles render `noindex`, carry no ad
   unit and are absent from `sitemap.xml`. Do not "fix" this by publishing machine
   translations: five genuinely translated guides is the threshold, not five URLs.
2. **Ownership file** — with `INDEXNOW_KEY` set as a Worker secret,
   `https://masterainow.com/<INDEXNOW_KEY>.txt` must answer `200 text/plain` with
   exactly the key. It is served by `api/indexnow/[key]` through a middleware
   rewrite (a root-level `[key].txt` route would collide with `/[locale]`).
3. **Publish hook** — after a post is published (or corrected), call
   `POST /api/revalidate` with `authorization: Bearer $REVALIDATE_SECRET`. It purges
   the article, hub, feed and sitemap entries and pings IndexNow. A Supabase
   database webhook on `public.posts` (`INSERT`/`UPDATE`) can send the same request;
   keep the secret in the webhook header, never in a URL.
4. **Smoke test** — open `/blog`, `/blog/<slug>` and `/blog/feed.xml` in a clean
   browser; confirm the article's JSON-LD is `BlogPosting`, the hreflang links point
   only at siblings whose locale passes the gate (a locale below it is `noindex` and
   emits a self-reference only), and the single ad sits after the second H2.


### 6c. Data deletion

Account deletion cascades from `auth.users`:

```sql
-- What a delete removes, by design:
--   profiles  -> on delete cascade      (removed with the user)
--   progress  -> on delete cascade      (removed with the user)
--   purchases -> on delete set null     (KEPT, owner-less)
```

Purchases are deliberately **not** deleted: as merchant of record, Polar (and your
tax records) must keep the invoice for the legally required period. When you
delete an account, `user_id` becomes `NULL` and the row keeps only the order id,
e-mail and status — which is what a tax audit asks for and nothing more.

To delete an account (support request, or self-service later):

```sql
-- 1. confirm which user it is
select id, email, created_at from auth.users where email = '<email>';

-- 2. delete: cascades to profiles and progress
--    Dashboard → Authentication → Users → (row) → Delete user  ← preferred, no SQL
--    or via the Admin API:
--    await supabaseAdmin.auth.admin.deleteUser('<user-uuid>')

-- 3. confirm the trail is what you expect
select count(*) from public.profiles where id = '<user-uuid>';   -- expect 0
select count(*) from public.progress where user_id = '<user-uuid>'; -- expect 0
select polar_order_id, customer_email from public.purchases where user_id is null; -- retained
```

Document the request address in the privacy policy ("e-mail support@… and we delete
within 30 days") and honour it.

**Expected:** after deletion, the e-mail can sign in again and gets a brand-new
empty account, and no progress or certificate is attached to the old id.

**Checklist — §6**

- [ ] Privacy policy updated: account data, progress, purchases, processors, retention
- [ ] Terms updated: what the $24 pass buys, refund promise, no outcome guarantee
- [ ] Cookie policy live: three categories, cookie names, withdrawal route
- [ ] Refund policy published and linked from checkout-adjacent copy
- [ ] Cookie banner gates GA4 *and* AdSense; withdrawal path works
- [ ] `/ads.txt` returns 200 at the root and shows **Authorized** in AdSense
- [ ] No ad request / `<ins>` before advertising consent; ad units placed deliberately
- [ ] Privacy policy lists the deletion route; cascades verified
- [ ] Support e-mail reachable and monitored

---

## 7. Security hardening

### 7a. Rate limiting

The app ships an in-isolate limiter: `src/lib/rate-limit.ts` allows 6 requests per
minute per user (falling back to IP) on `POST /api/checkout` and
`POST /api/certificates`. That stops naive abuse, but a Worker runs many isolates,
so for anything serious add an edge rule:

Cloudflare dashboard → **Security → WAF → Rate limiting rules**:

| Rule | Expression | Limit |
| --- | --- | --- |
| Checkout abuse | `http.request.uri.path eq "/api/checkout" and http.request.method eq "POST"` | 10 requests / minute / IP |
| Certificate claim abuse | `http.request.uri.path eq "/api/certificates"` | 10 / minute / IP |
| Webhook flood | `http.request.uri.path eq "/api/webhooks/polar"` | 120 / minute / IP (Polar retries) |
| Auth endpoints | `starts_with(http.request.uri.path, "/auth/")` | 30 / minute / IP |

**Expected:** `for i in $(seq 1 20); do curl -s -o /dev/null -w '%{http_code} ' -X POST https://masterainow.com/api/checkout; done`
ends with `429`s instead of 401s.

### 7b. Route hygiene

* `/api/webhooks/polar` answers `POST` only; anything else gets `405` with
  `Allow: POST` (implemented).
* Signature is verified against the **raw** body before parsing, and a bad
  signature is `403`.
* `/api/checkout` and `/api/certificates` require a session; `/api/certificates`
  additionally requires `profiles.premium` **and** reads completion from the
  database instead of the request body.
* `/api/certificates/[id]` (GET) stays public on purpose: it is the verification
  endpoint printed on the certificate, and it only returns public certificate
  fields. It never writes.
* `/auth/callback` only redirects to a relative path (`safeNextPath`), so it
  cannot be used as an open redirect.

### 7c. Logging that never prints secrets

Rules the code follows, keep them that way in review:

* log `error.message` or a short code, never a request body, a header object or a
  parsed env object;
* the webhook logs the event type/order id and the outcome, never the signature or
  the customer e-mail in full;
* `scripts/send-test-webhook.ts` reads secrets from the environment and prints only
  the header *name* it signed with;
* if you add error reporting (Sentry etc.), scrub `authorization`, `cookie`,
  `webhook-signature` and anything matching `polar_oat_`/`whsec_`/`eyJ`.

```bash
grep -rn 'console\.log' src/ | grep -iE 'token|secret|key|cookie|header' || echo 'no risky log lines'
```

**Expected:** `no risky log lines`.

### 7d. Dependency audit

```bash
npm audit --omit=dev
npm outdated
```

**Expected:** no high/critical advisories in production dependencies. If npm
reports something in `@polar-sh/sdk`, `@supabase/*` or `next`, upgrade those three
first — they are the ones that touch credentials.

**Checklist — §7**

- [ ] Cloudflare rate-limiting rules for checkout, certificates, webhooks, auth
- [ ] Webhook route POST-only, raw-body verification, 403 on bad signature
- [ ] Certificate API re-checks premium and completion server-side
- [ ] Open-redirect test run against `/auth/callback?next=https://example.com`
- [ ] Log review: no secret, header, token or full e-mail in logs
- [ ] `npm audit --omit=dev` clean; `next`, `@supabase/*`, `@polar-sh/sdk` current
- [ ] Error-reporting scrubber configured (if you added one)

---

## 8. Monitoring and alerting

| Signal | Where | What to watch |
| --- | --- | --- |
| Worker errors / 5xx | Cloudflare → your Worker → **Logs** (`npx wrangler tail`) | `[polar] webhook handling failed`, `purchase_insert_failed`, `premium_recompute_failed` |
| Webhook deliveries | Polar → Settings → Webhooks → endpoint → **Delivery log** | any non-2xx, especially repeating 403/500 — every one of those is a customer who paid but may not be premium |
| Supabase API/Auth logs | Supabase → Logs (API, Auth, Postgres) | sudden 401 spikes (expired keys), RLS denials, slow `complete_item` calls |
| Progress writes | Supabase → `progress` → `updated_at` | writes stop arriving at all (a client regression) |
| Purchases | Supabase → `purchases` | a paid order with `user_id IS NULL` older than a day: the buyer never signed in, or an e-mail mismatch |
| Revenue | Polar → Analytics/Orders | checkout opened → paid conversion, refunds |
| Uptime | Cloudflare health check or an external pinger on `/certificate` | a paused Supabase project returns 5xx |

Suggested alerts before launch:

* a Cloudflare notification e-mail on Worker error-rate spikes;
* a daily SQL check (cron/Airflow/your own script) for `select count(*) from public.purchases where status = 'paid' and user_id is null;`
  growing;
* a Polar webhook-failure notification (Polar can e-mail on failed deliveries —
  enable it);
* Supabase billing/usage alert at 80% of the spend cap.

**Expected:** you can answer *"did tonight's payments all turn into premium?"* from
one query:

```sql
select p.polar_order_id, p.customer_email, p.status, pr.premium
  from public.purchases p
  left join public.profiles pr on pr.id = p.user_id
 where p.created_at > now() - interval '24 hours'
 order by p.created_at desc;
```

**Checklist — §8**

- [ ] Cloudflare log tail checked after deploy (`wrangler tail`)
- [ ] Polar webhook delivery log reviewed; failure e-mails enabled
- [ ] Supabase logs reviewed; spend-cap alert at 80%
- [ ] Daily "unclaimed paid purchase" check scheduled
- [ ] External uptime check on `https://masterainow.com/certificate`

---

## 9. Launch: end-to-end test with a real $24 purchase

Do this on the live site, with a real card, **before** announcing anything. Budget
20 minutes and be ready to refund yourself.

### 9a. Pre-flight

```bash
npm run typecheck && npm test && npm run lint && npm run cf:build
npx wrangler secret list
```

**Expected:** typecheck/lint silent, `# pass 23`, build finishes, and the secret
list shows `SUPABASE_SERVICE_ROLE_KEY`, `POLAR_ACCESS_TOKEN`,
`POLAR_WEBHOOK_SECRET`, `CERTIFICATE_SIGNING_SECRET`, `POLAR_SERVER` — names only.

### 9b. The purchase

1. Open `https://masterainow.com` in an incognito window (so you start signed out).
2. Open `/certificate` → confirm the **locked** state and the $24 pass copy.
3. Sign in with a Google account that has never used the site.
4. Reload `/certificate` → still locked, now with the *Get the Certificate Pass — $24* button.
5. Click it → hosted Polar checkout → pay with a **real card**.
6. You land on `/certificate?checkout=success` and the page says *Confirming your payment…*.

**Expected:** the page unlocks by itself within a few seconds. If it times out,
check the Polar delivery log before touching anything else.

### 9c. Verify the data

```sql
select id, email, premium, premium_at from public.profiles where email = '<buyer email>';
select polar_order_id, user_id, customer_email, status from public.purchases order by created_at desc limit 3;
```

**Expected:** `premium = true`, `premium_at` set, one `paid` purchase with
`user_id` = the buyer's id, and `polar_order_id` matching the live order in Polar.

### 9d. Verify the certificate

1. Complete the track (or, for a smoke test, insert the playground items in the SQL
   editor as service role) and claim the certificate.
2. Open the certificate URL and copy the verification link.
3. Open it in a **private window with no cookies**.

**Expected:** the certificate verifies publicly (name, id, issue date, *verified
from database*), `/api/certificates/<id>` returns `"valid":true`, and the LinkedIn
"Add to profile" link pre-fills the credential.

### 9e. The refund

1. Polar → Orders → that order → **Refund** (full refund).
2. Watch: `purchases.status` becomes `refunded`, `profiles.premium` becomes `false`,
   and `/certificate` is locked when the buyer reloads.

**Expected:** the certificate URL still resolves (a certificate that was already
issued is a historical record) but no *new* certificate can be claimed. Decide
this policy explicitly — the code revokes the pass, not the record.

> If you would rather have the certificate stop resolving on refund, that is a
> deliberate product decision: it means deleting or flagging the row in
> `certificates` in the refund branch of `handlePolarEvent`.

### 9f. Rollback plan

| Failure | Immediate action | Follow-up |
| --- | --- | --- |
| Checkout broken | Set `POLAR_ACCESS_TOKEN` to an empty secret and redeploy — `/api/checkout` then returns 503 and the static `NEXT_PUBLIC_POLAR_CHECKOUT_URL` path takes over if configured | fix the token, redeploy |
| Webhook not granting premium | Leave checkout up (the payment is safe) and grant manually: `select public.recompute_premium('<uuid>');` after inserting the purchase row | check the endpoint secret/URL, then replay deliveries from the Polar log |
| Bad deploy (site down) | Cloudflare → Deployments → **Rollback** to the previous Worker version | fix forward, then redeploy |
| Supabase mis-migration | Restore the pre-launch backup (PITR) into a new project, then swap `NEXT_PUBLIC_SUPABASE_URL` + secrets | re-run migrations on a branch database first next time |
| Premium wrongly granted | `update public.profiles set premium = false, premium_at = null where id = '<uuid>';` (and set the purchase to `refunded`) | review the webhook log for the offending order |
| Secret leaked | Rotate per §1 immediately; certificates signed with the old signing secret stay valid if you keep the old value in `CERTIFICATE_SIGNING_SECRET` | schedule the swap |

### 9g. Launch checklist

- [ ] §1 secret rotation complete and verified
- [ ] §2 production Supabase project, migrations, backups, URL config, RLS review
- [ ] §3 Google consent screen published; production redirect URIs registered
- [ ] §4 Polar live product, token, webhook endpoint, `POLAR_SERVER="production"`, payouts
- [ ] §5 Cloudflare build variables, Worker secrets, custom domain, no secret in the client bundle
- [ ] guides: `posts` migration applied, `INDEXNOW_KEY` secret set, `/<key>.txt` answers 200, `/api/revalidate` 401 without the bearer secret
- [ ] §6 privacy/terms/refund pages live; cookie consent + deletion path working
- [ ] §7 rate limits, POST-only webhook, server-side premium checks, log review, dependency audit
- [ ] §8 monitoring: `wrangler tail`, Polar delivery log, Supabase logs, alerts
- [ ] real $24 purchase completed end to end, then refunded
- [ ] certificate verification link works in a clean browser
- [ ] rollback plan reviewed with whoever is on call
- [ ] `.env.example` committed with empty values; `.env.local`/`.dev.vars` still ignored

---

## 10. Post-launch, first week

Daily, for the first week:

```sql
-- Money in, access out: everything should match
select date_trunc('day', p.created_at) as day,
       count(*) filter (where p.status = 'paid')      as paid,
       count(*) filter (where p.status = 'refunded')  as refunded,
       count(*) filter (where p.user_id is null)      as unclaimed
  from public.purchases p
 group by 1 order by 1 desc;
```

**Expected:** `unclaimed` stays at 0 (or you contact each buyer and fix the e-mail
mismatch). Any day with `paid > 0` and no matching `profiles.premium = true` is a
bug worth an incident note.

Also watch:

* Supabase **Auth → Users** growth versus `profiles` (a mismatch means the trigger
  was dropped);
* the first Polar payout against your expected fees;
* GA4 with consent only — check that conversion events (`checkout_started`,
  `purchase_completed`) fire for opted-in visitors;
* AdSense: *Sites* shows **Ready**/**Authorized**, revenue appears only for
  consented sessions (a spike in policy-violating traffic, or a `Missing ads.txt`
  warning, is worth an incident note);
* the cohort signal you actually care about: percentage of sign-ups that finish
  stage 1 (that number, not the certificate, is the product's health metric).

---

## Appendix — where each piece of the feature lives

| Concern | File |
| --- | --- |
| Supabase browser / server / admin / middleware clients | `src/lib/supabase/browser.ts`, `server.ts`, `admin.ts`, `middleware.ts` |
| Environment validation + configuration error | `src/lib/env.ts` |
| Locale routing + session refresh | `src/middleware.ts`, `src/i18n/navigation.ts`, `src/components/LocaleSwitcher.tsx` |
| OAuth callback and sign-out | `src/app/auth/callback/route.ts`, `src/app/auth/sign-out/route.ts`, `src/lib/safe-redirect.ts` |
| Progress keys, projection, selectors | `src/lib/progress.ts` |
| Debounced write queue with retry/backoff | `src/lib/progress-sync.ts` |
| Store (Supabase-only progress + consent UI state) | `src/lib/store.ts` |
| Cookie banner + reopen button | `src/components/CookieConsent.tsx`, `src/components/CookieSettingsButton.tsx` |
| Consent Mode v2 defaults / updates | `src/components/ConsentModeScript.tsx`, `src/lib/analytics.ts` |
| GA4 loader (consent-gated) | `src/components/Analytics.tsx` |
| AdSense loader, ids, ad unit | `src/components/AdSense.tsx`, `src/lib/adsense.ts`, `src/components/AdUnit.tsx`, `public/ads.txt`, `public/_headers` |
| Policy pages | `src/app/[locale]/privacy/page.tsx`, `cookie-policy/page.tsx`, `terms/page.tsx` |
| Progress hydration on every page | `src/components/ProgressProvider.tsx` |
| Sign-in prompt / sync error / config error | `src/components/ProgressNotice.tsx` |
| Header account menu | `src/components/AuthMenu.tsx` |
| Checkout | `src/app/api/checkout/route.ts`, `src/lib/polar.ts` |
| Webhook decision logic + Supabase store | `src/lib/polar-webhook.ts`, `src/lib/premium.ts` |
| Certificate gate UI + payment polling | `src/components/CertificatePassGate.tsx`, `src/app/[locale]/certificate/page.tsx` |
| Certificate issuance (premium-gated) | `src/app/api/certificates/route.ts` |
| Schema, policies, functions | `supabase/migrations/*.sql`, `supabase/tests/rls_premium.sql` |
| Local webhook sender + tests | `scripts/send-test-webhook.ts`, `scripts/polar-test-events.mts`, `tests/*.test.ts` |
