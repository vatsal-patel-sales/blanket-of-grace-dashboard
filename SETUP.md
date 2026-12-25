# Setup guide (about 15 minutes, no coding)

You do this once. After that the website updates itself every 3 hours.

## 1. Get a free YouTube API key (Google Cloud)

1. Go to https://console.cloud.google.com and sign in with your Google account.
   (If Google asks you to accept its terms or start a free trial, that's your choice. The YouTube API key itself is free and needs no card.)
2. At the top, click the project picker, then **New project**. Name it `channel-dashboard` and click **Create**.
3. In the search bar type **YouTube Data API v3**, open it and click **Enable**.
4. Go to **APIs & Services > Credentials > + Create credentials > API key**. Copy the key.
5. Click **Edit API key** (or the key's name). Under **API restrictions** pick **Restrict key**, tick **YouTube Data API v3**, and click **Save**.

Keep the key private. Don't paste it in chat, in a file, or in the code. It only goes into GitHub's secret box in step 3.

## 2. Put the code on GitHub

Either Claude creates the repository `blanket-of-grace-dashboard` for you (it asks first), or you do it yourself:
**github.com > + > New repository**, then **uploading an existing file**, and drag in everything from the `channel-site` folder.

GitHub Pages is free only for **public** repositories. Your channel numbers are public anyway, and the key stays hidden.
If the repository was made private: **Settings > General > Danger Zone > Change visibility > Public**.

## 3. Add the key as a secret

In the repository: **Settings > Secrets and variables > Actions > New repository secret**
- Name: `YT_API_KEY`
- Secret: paste the key from step 1
- Click **Add secret**

## 4. Turn on the website

**Settings > Pages > Build and deployment > Source: GitHub Actions**

## 5. Run it the first time

**Actions** tab > **Update channel stats** > **Run workflow** > **Run workflow**.
After about a minute it shows a green tick, and your site is at:

`https://vatsal-patel-sales.github.io/blanket-of-grace-dashboard/`

(The last part is the repository's name, if you picked another one.)

## Keeping it useful

- **Watch hours**: only YouTube Studio has them. Once a week or so, open `config.json` on GitHub, click the pencil,
  and fill in `studio_numbers` from **Studio > Earn** (watch hours, Shorts views, and the date). Click **Commit changes**.
  The site updates within a few minutes.
- **Planned videos**: list titles you're already making under `planned_titles` in `config.json`.
  Ideas that match them are marked "In your plan" so you don't make the same video twice.
- **How often it updates**: every 3 hours. Change `cron` in `.github/workflows/update.yml` if you want.
  Each run uses about 10 to 20 of the 10,000 free API units per day.
- **If something breaks**: the site shows a yellow note with the reason, and keeps the last good numbers.
  The **Actions** tab shows each run.

## Viewer countries and real watch hours (one-time Google sign-in, about 15 minutes)

The site reads YouTube Analytics with a read-only sign-in that lives only in GitHub's secrets.
Never paste these values into a chat, a file or the website.

1. Open https://console.cloud.google.com and pick the project that has your YouTube API key.
2. **APIs & Services > Library**, search **YouTube Analytics API**, press **Enable**.
3. **Google Auth Platform > Branding** (called OAuth consent screen on older pages): app name
   `Blanket of Grace dashboard`, your email for support and contact. Save.
4. **Audience**: user type **External**, then press **Publish app** so it shows **In production**.
   (Left in Testing, the sign-in stops working after 7 days.)
5. **Clients > Create client**: type **Web application**, name `dashboard`.
   Under **Authorized redirect URIs** add `https://developers.google.com/oauthplayground`. Create.
   Keep the **Client ID** and **Client secret** window open.
6. Open https://developers.google.com/oauthplayground, press the gear (top right), tick
   **Use your own OAuth credentials** and paste the Client ID and Client secret.
7. On the left, in the box under the list, type `https://www.googleapis.com/auth/yt-analytics.readonly`
   and press **Authorize APIs**. Sign in with the Google account that owns Blanket of Grace and pick the channel.
   If Google says the app isn't verified, press **Advanced**, then **Go to Blanket of Grace dashboard**
   (it's your own app). Allow read-only access.
8. Press **Exchange authorization code for tokens** and copy the **Refresh token**.
9. In GitHub: your repo > **Settings > Secrets and variables > Actions > New repository secret**. Add three:
   - `GOOGLE_CLIENT_ID`: the Client ID
   - `GOOGLE_CLIENT_SECRET`: the Client secret
   - `GOOGLE_REFRESH_TOKEN`: the refresh token
10. **Actions > Update channel stats > Run workflow**. The "Where your viewers are" section and the
    watch-hours ring fill in a minute later.

To stop it at any time: delete the three secrets, or remove the app's access at https://myaccount.google.com/permissions.
