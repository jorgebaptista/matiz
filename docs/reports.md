# Question reports

After answering, players can choose **Report a problem**. The link opens a form on the website with the question filled in. The Android app opens it in the browser, so the app needs no network permission.

The form sends the report to a [Cloudflare Worker](../reports/worker.js), which opens an issue as a GitHub App. Repeat reports of a question become comments on its open issue. The Worker accepts five reports a minute from one address, 100 open issues and 20 comments per issue. Close handled issues to make room.

Issues are public. The form says so, and the Worker stores nothing itself.

## Set up the Worker

Do this before publishing a site that links to the form.

1. [Create a GitHub App](https://github.com/settings/apps/new). Turn off **Webhook**, set the repository permission **Issues** to **Read and write**, and allow installation only on your account.
2. Note its **Client ID**, generate a private key, and install the app on this repository only.
3. Convert the downloaded key to the format Workers can read:

   ```sh
   openssl pkcs8 -topk8 -nocrypt -in downloaded.pem -out key.pem
   ```

4. From `reports`, set the secrets, creating the Worker when asked, then deploy:

   ```sh
   npx wrangler login
   npx wrangler secret put GITHUB_CLIENT_ID
   npx wrangler secret put GITHUB_PRIVATE_KEY < key.pem
   npx wrangler deploy
   ```

5. Delete both key files. Generate a new key if it is ever lost or exposed.
6. Publish the site, report a question and check that its issue appears.

If reports fail, run `npx wrangler tail matiz-reports` from `reports` and send one again.

## Host your own copy

Builds for another `SITE_URL` hide the link. To enable it, change `SITE_ORIGIN` and `GITHUB_REPO` in [wrangler.jsonc](../reports/wrangler.jsonc), deploy your own Worker and set `REPORT_URL` to its address when building. An empty `REPORT_URL` hides the link in any build.
