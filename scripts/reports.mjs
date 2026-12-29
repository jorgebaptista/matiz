const officialSite = "https://jorgebaptista.github.io/matiz/";

/** The website root the game links to, always ending in a slash. */
export const siteRoot = (process.env.SITE_URL || officialSite).replace(/\/+$/, "") + "/";

/** Where the report form sends reports. Empty hides reporting, as in copies hosted elsewhere without REPORT_URL. */
export const reportEndpoint = process.env.REPORT_URL ??
  (siteRoot === officialSite ? "https://matiz-reports.jorgebaptista-dev.workers.dev/" : "");

export const reportPath = locale => "report/" + locale + "/";
