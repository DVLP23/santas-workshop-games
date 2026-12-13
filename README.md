# Santa's Workshop Games: Netlify + Supabase setup

Only people whose email you add in Supabase can open the app. They sign in with a
6-digit code sent to that email. A Netlify edge function checks the sign-in on the
server before the app is sent, so a forwarded link doesn't work for anyone else.

## What's in this folder

| File | What it does |
| --- | --- |
| `index.html` | The app (all games, photo frames and music built in) |
| `login.html` | The sign-in page (email, then 6-digit code) |
| `config.js` | Your Supabase project URL and public key: **you fill this in** |
| `netlify/edge-functions/gate.js` | Blocks the app unless the visitor is signed in |
| `netlify/functions/accept-terms.mjs` | Saves each Terms and Conditions acceptance and emails the copies |
| `netlify.toml` | Netlify settings |

## 1. Supabase (once)

1. **Turn off sign-ups.** Authentication > Sign In / Providers > turn off
   **Allow new users to sign up**. Keep the **Email** provider on.
2. **Make the email show a code.** Authentication > Emails (Templates) >
   **Magic Link**. Make sure the body includes `{{ .Token }}`, for example:
   `Your Santa's Workshop Games code is {{ .Token }}`.
3. **Set the site address.** Authentication > URL Configuration > **Site URL** =
   your Netlify address, such as `https://your-site.netlify.app`.
4. **Copy your keys.** Project Settings > API (or API Keys): copy the
   **Project URL** and the **anon** (or **publishable**) key. Never use the
   `service_role` / secret key anywhere in these files.
5. **Email delivery.** Supabase's built-in email is rate-limited and meant for
   testing. Before selling, add your own SMTP sender under
   Authentication > Emails > SMTP settings.

## 2. Fill in `config.js`

```js
export const SUPABASE_URL = "https://abcd1234.supabase.co";
export const SUPABASE_ANON_KEY = "eyJ... or sb_publishable_...";
```

## 3. Netlify

1. Deploy this folder with **Git** (push it to a repo and connect it) or the
   **Netlify CLI** (`netlify deploy --prod`). Drag-and-drop uploads may not
   deploy the edge function, which would leave the app unprotected.
2. Site configuration > **Environment variables**: add
   `SUPABASE_URL` and `SUPABASE_ANON_KEY` (the same two values as `config.js`).
   Redeploy after adding them.
3. Open your site in a private window. You should land on the sign-in page.

## Terms and Conditions (first open)

The first time a buyer opens the app, it shows the Terms and Conditions. They
type their name, tick the box and tap **I agree**. The app then:

1. saves a record of the acceptance in Supabase (name, email, edition, date,
   terms version, the full terms text), and
2. emails a copy to the buyer, with you on BCC.

The buyer's email comes from their sign-in, so it can't be faked. If the email
can't be sent, the app offers **Email my copy** (opens their email app with a
copy addressed to them and to you) and **Download a copy** instead.

**a. Create the table.** Supabase > SQL Editor > New query, paste and run:

```sql
create table public.terms_acceptances (
  id bigint generated always as identity primary key,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  email text not null,
  full_name text not null,
  edition text,
  terms_version text,
  adult_confirmed boolean default false,
  accepted_at timestamptz not null default now(),
  ip text,
  user_agent text,
  terms_text text
);
alter table public.terms_acceptances enable row level security;
-- Buyers can add their own record and nothing else. Only you see the table (Table Editor).
create policy "buyers add their own acceptance"
  on public.terms_acceptances for insert to authenticated
  with check (user_id = auth.uid() and email = auth.jwt() ->> 'email');
```

**b. Set up email sending with Resend** (free for up to 3,000 emails a month):

1. Make an account at resend.com, then **Domains > Add domain** and add a
   domain you own (for example `yourgames.com`). Add the DNS records it shows
   at your domain registrar and wait until it says **Verified**. Resend can't
   send to buyers from a Yahoo or Gmail address, so a domain is required.
2. **API Keys > Create API key** (sending access) and copy it.

**c. Add these Netlify environment variables**, then redeploy:

| Variable | Value |
| --- | --- |
| `RESEND_API_KEY` | the key from Resend |
| `TERMS_FROM_EMAIL` | a sender on your verified domain, e.g. `Holiday Games <terms@yourgames.com>` |
| `OWNER_EMAIL` | your own address, which gets a copy of every acceptance |

**d. Test it:** open the app in a private window as a test buyer and accept.
You should both get the email, and a row should appear in Supabase >
Table Editor > `terms_acceptances`.

To make everyone accept again after you change the terms, change
`TC_VERSION` in `index.html` (search for it) to a new date.

## One Supabase project for every edition

You can use **one** free Supabase project for all your sign-in sites. Each site only
lets in buyers who have a row for its edition in a small table.

**a. Create the table (once).** Supabase > SQL Editor > New query, paste and run:

```sql
create table public.buyer_editions (
  id bigint generated always as identity primary key,
  email text not null,
  edition text not null,
  added_at timestamptz not null default now(),
  unique (email, edition)
);
alter table public.buyer_editions enable row level security;
-- Each buyer can only see their own rows. Only you can add or change rows (Table Editor).
create policy "buyers see their own editions"
  on public.buyer_editions for select to authenticated
  using (lower(email) = lower(auth.jwt() ->> 'email'));
```

**b. Edition codes**

| Site | Edition code |
| --- | --- |
| Christmas Family Games | `family` |
| Office Holiday Games | `office` |
| Naughty List Party | `naughty` |
| Holiday Hangout | `teens` |
| Santa's Workshop Games | `kids` |
| Christmas Gathering Games | `seniors` |
| Pinoy Pasko Party | `pinoy` |
| Feliz Navidad Fiesta | `feliz` |
| All 8 editions (any site, plus the All Editions site) | `all` |

## Adding and removing buyers

1. **Let them sign in:** Supabase > Authentication > Users > **Add user** >
   **Create new user**, enter their email, tick **Auto Confirm User**, and set any
   password (they never use it). Skip this if they're already a buyer.
2. **Give them the edition:** Table Editor > `buyer_editions` > **Insert row**:
   their email and the edition code (for example `family`). A buyer of all 8
   editions gets one row with `all`. A buyer of two editions gets two rows.

Or do step 2 in SQL Editor:

```sql
insert into public.buyer_editions (email, edition) values ('buyer@example.com', 'family');
```

- **Remove an edition:** delete that row.
- **Remove a buyer completely:** delete the user in Authentication > Users and their rows.
  They're locked out the next time a page loads (an open session can last up to an hour).

## Good to know

- Each buyer's names, scores, votes and photos are saved in their own browser,
  so two buyers never see each other's data.
- A buyer could still share their own email inbox with someone. Codes go only
  to the buyer's email, so that's the practical limit of email-based login.
- Make sure the two border images (inside `index.html`) are licensed for
  commercial use before you sell.

---
© 2026 rldomondon. All rights reserved. Licensed for personal use by one household. Do not resell or share. Unauthorized copying or distribution is prohibited.
