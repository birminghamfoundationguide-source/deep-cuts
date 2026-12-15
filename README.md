# DEEP CUTS

Survey, scoring engine, admin dashboard and game-show host mode for the DEEP CUTS trivia game.

| Page | Address | Who |
|---|---|---|
| Public survey | `/` | Anyone with the link. No login. |
| Test survey | `/?test=1` | You. Submissions are marked TEST and never counted. |
| Admin dashboard | `/admin` | You (password). |
| Host controls | `/host` | You (signed in through `/admin`). |
| Audience screen | `/stage` | Opened from Host mode, dragged to the projector/TV. Shows only what you send it. |

## How it's built

- **Hosting:** Netlify (static pages + one serverless function at `/api/*`).
- **Database:** Netlify Blobs (built into every Netlify site, nothing to set up). Every response, answer key, review decision and frozen result lives there.
- **Security:** the admin password is a Netlify environment variable (`ADMIN_PASSWORD`). Sign-in sets a signed, HttpOnly, SameSite=Strict cookie. The public pages never receive answer keys, responses or results; those only come from authenticated `/api/admin/*` calls.
- **Matching:** `lib/engine.mjs`. Normalizes case, spacing, punctuation, accents, `&`/and, Saint/St, number words and Roman numerals; looks up official names, alternate names, abbreviations and misspellings; then conservative fuzzy matching (typos and transposed letters) with a sequel-number guard (Cars 4 never becomes Cars 3). Anything ambiguous or unrecognized goes to the Review queue. No AI is used, so the answer key can never change on its own.
- **Answer keys:** `lib/seed.mjs` seeds the database the first time the site runs. After that, edit keys in the dashboard (IDs are permanent).

## Deploying (one time)

1. Create a new GitHub repository called `deep-cuts` and upload everything in this folder (not `node_modules`).
2. In Netlify: **Add new site → Import an existing project → GitHub →** pick `deep-cuts`. Leave the build command empty; publish directory is `public` (read from `netlify.toml`). Deploy.
3. In Netlify: **Site configuration → Environment variables → Add a variable**: key `ADMIN_PASSWORD`, value = a long password only you know. Then **Deploys → Trigger deploy → Deploy site** so the function picks it up.
4. Visit `https://YOUR-SITE.netlify.app/admin` and sign in.

Optional: rename the site (Site configuration → Change site name) for a nicer link, e.g. `deepcuts-survey.netlify.app`.

## Before launch checklist

- Take the survey once with `/?test=1` on your phone; check the result appears in Responses marked TEST.
- Responses → **Delete test submissions**.
- Check Answer keys (especially Chick-fil-A, whose menu changes).
- Overview → **Copy link** and send it out.

## During and after the survey

- Review tab: approve, reassign, reject or add answers. Decisions apply to everyone who typed the same thing, now and in the future.
- Results tab: sort, filter, Deep Cuts only, export CSV, export game answer key.
- Survey settings → **Freeze results** when you're done. Scores then stay fixed during gameplay.
- Survey settings → **Download backup** at any time.

## Local development

```
npm install
ADMIN_PASSWORD=letmein npm run dev     # http://localhost:8888 (data in ./.data)
npm test                               # matching + API tests
python3 test/browser_test.py           # end-to-end browser test (needs Playwright, dev server running)
```
