# Question reports

After answering, players can choose **Report a problem**. The link opens a form on the website with the question filled in. The Android app opens it in the browser, so the app needs no network permission.

The form sends the report to a [Cloudflare Worker](../reports/worker.js), which opens an issue as a GitHub App. Repeat reports of a question become comments on its open issue. The Worker accepts five reports a minute from one address, 30 new issues a day and five comments per issue. These limits clear themselves.

Reports containing [offensive words](../reports/language.js) are refused, and the player is asked to reword them. No list catches everything, so delete what slips through.

Issues are public and show the name the player entered, which can be made up.

## Trace abuse

The Worker logs each report's outcome, IP address and the link to what it published. Only the Cloudflare account owner can see these logs, and Cloudflare's free plan deletes them after seven days. In the dashboard, open **Workers & Pages**, **matiz-reports**, **Observability**, then search for the issue link to find its address. Many people can share one address, especially on mobile data, so it does not prove who wrote a report.

If you change what is logged or for how long, update the `reportPublic` text and the README.

## Set up the Worker

Do this before publishing a site that links to the form.

1. [Create a GitHub App](https://github.com/settings/apps/new). Turn off **Webhook**, set the repository permission **Issues** to **Read and write**, and allow installation only on your account.
2. Note its **Client ID**, generate a private key, and install the app on this repository only.
3. Convert the downloaded key to the format Workers can read:

   ```sh
   openssl pkcs8 -topk8 -nocrypt -in downloaded.pem -out key.pem
   ```

4. From `reports`, deploy, then set the secrets:

   ```sh
   npx wrangler login
   npx wrangler deploy
   npx wrangler secret put GITHUB_CLIENT_ID
   npx wrangler secret put GITHUB_PRIVATE_KEY < key.pem
   ```

5. Delete both key files. Generate a new key if it is ever lost or exposed.
6. Publish the site, report a question and check that its issue appears.

If reports fail, run `npx wrangler tail matiz-reports` from `reports` and send one again.

## Host your own copy

Builds for another `SITE_URL` hide the link. To enable it, change `SITE_ORIGIN` and `GITHUB_REPO` in [wrangler.jsonc](../reports/wrangler.jsonc), deploy your own Worker and set `REPORT_URL` to its address when building. An empty `REPORT_URL` hides the link in any build.
