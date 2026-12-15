# Storydom - Fandom for Writers

A private, Fandom-style wiki for your own novels: books, characters, locations, events and notes, with infoboxes, relationships, `[[links]]` between pages, link previews on hover, page history, a Trash, search, quick jump (Ctrl/⌘+K), accounts with sign-in, and a one-file backup with a 30-day reminder.

It's a plain website with no build step. Your pages are saved in your own free Supabase project, and the site is hosted for free on Vercel.

## Try it right now (demo mode)

With `js/config.js` left empty, Storydom runs in **demo mode** and saves everything in your browser only. That's handy for trying it out, but it isn't a safe place to keep real work.

To run it on your computer, open a terminal in this folder and run:

```
python3 -m http.server 8000
```

Then visit http://localhost:8000. Opening `index.html` by double-clicking won't work, because browsers block this kind of site from running straight from a file.

## Set it up for real (about 20 minutes, free)

### 1. Create the database (Supabase)

1. Sign up at https://supabase.com and click **New project**. Any name and region will do. Save the database password somewhere, though Storydom doesn't need it.
2. When the project is ready, open **SQL Editor**, paste in the whole of `supabase/schema.sql`, and click **Run**. This creates the tables and the privacy rules, so each account can only ever see its own pages.
3. Open **Project Settings → API Keys** (or the **Connect** button). Copy the **Project URL** and the **publishable key** (it starts with `sb_publishable_`; older projects call it the `anon` key) into `js/config.js`:

   ```js
   supabaseUrl: 'https://xxxx.supabase.co',
   supabaseAnonKey: 'sb_publishable_...',
   ```

   Never use the **secret** key here. The publishable key is meant to be public. The privacy rules from step 2 are what keep your data private.

### 2. Put the site online (Vercel)

1. Create a free GitHub account and upload this whole folder as a new **private** repository.
2. Sign up at https://vercel.com with GitHub, click **Add New → Project**, and import that repository. Choose **Framework preset: Other**, leave the build command empty, and click **Deploy**.
3. Copy your site's address (for example `https://storydom-yourname.vercel.app`).
4. Back in Supabase, open **Authentication → URL Configuration** and set **Site URL** to that address. Sign-up confirmation emails and Google sign-in use it to send you back to the site.

### 3. Make your account, then lock the door

1. Open your site and click **Create your account**. If Supabase sends a confirmation email, click the link in it, then sign in.
2. In Supabase, go to **Authentication → Sign In / Providers** and turn off **Allow new users to sign up**. Now no one else can create an account. You can turn it back on later to let a friend join. Each account only ever sees its own Stories.

**Forgot your password?** Use "Forgot password?" on the sign-in screen. Supabase emails you a link, and opening it on your device lets you choose a new password. You can also change your password any time under **Account** on My Stories. The free plan sends only a few auth emails per hour, which is plenty for one person.

### Optional: Sign in with Google

1. In Supabase, open **Authentication → Sign In / Providers → Google** and follow its instructions. It walks you through creating a Google OAuth client and pasting in its ID and secret.
2. Set `googleSignIn: true` in `js/config.js` and push the change. Vercel redeploys automatically.

### Already ran the database setup before Book and Note pages were added?

Run this once in Supabase's SQL Editor so the database accepts Book and Note pages:

```sql
alter table public.pages drop constraint pages_type_check;
alter table public.pages add constraint pages_type_check
  check (type in ('book', 'character', 'location', 'event', 'note'));
```

## Keeping your work safe

- **Export everything** (on My Stories) downloads every Story as one `.json` file. If you go 30 days without exporting from a browser, a banner reminds you. Keep a copy in Google Drive, iCloud or Dropbox, and make a fresh one now and then. **Import a backup** rebuilds the Stories from that file as new Stories, so it never overwrites anything.
- Every save keeps an earlier version of the page (the **History** button), and deleted pages stay in **Trash** for 30 days.
- **Free-plan pausing:** Supabase pauses free projects that get no use for about a week. Nothing is deleted. Log in to supabase.com, open the project and click **Resume project**. Supabase emails you before it happens.

## What's where

```
index.html            the page shell
css/styles.css        the look (light and dark mode)
js/config.js          your Supabase settings
js/app.js             the screens: stories, pages, editor, history, trash, search, settings
js/editor.js          the text editor and the [[ link picker
js/store.js           saving and loading (Supabase, or the browser in demo mode)
js/util.js            shared helpers
supabase/schema.sql   database setup
CONTEXT.md            the wiki's vocabulary (Story, Page, Infobox, Relationship...)
docs/adr/             short records of key decisions
```

## Not in this version (on purpose)

- Sharing a Story with a co-writer. When it's added, co-writers will have full rights.
- Friend accounts with their own wikis.
- A family tree, or relationships that change over time.
