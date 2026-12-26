import { createServer } from "node:http";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { projectRoot } from "../scripts/content.mjs";

export const prefix = "/matiz/";
const root = path.join(projectRoot, "site-dist");
const contentTypes = {
  ".css": "text/css",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".xml": "application/xml",
};

/** Serve the built site under a project path. `respond` can replace a file's status, body or timing. */
export async function serveSite({ port = 0, respond = async (rel, data) => ({ data }) } = {}) {
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url, "http://localhost").pathname;
    const rel = pathname.slice(prefix.length) + (pathname.endsWith("/") ? "index.html" : "");
    const file = path.resolve(root, rel);
    if (pathname.startsWith(prefix) && file.startsWith(root + path.sep)) {
      try {
        const { status = 200, data } = await respond(rel, await readFile(file));
        // Match GitHub Pages, whose files stay in the browser's own cache for ten minutes.
        res.writeHead(status, { "Content-Type": contentTypes[path.extname(file)], "Cache-Control": "max-age=600" });
        res.end(data);
        return;
      } catch (error) {
        if (!["ENOENT", "EISDIR"].includes(error.code)) throw error;
      }
    }
    res.writeHead(404).end();
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");
  return {
    port: server.address().port,
    url: "http://127.0.0.1:" + server.address().port + prefix,
    async close() {
      server.close();
      server.closeAllConnections();
      await once(server, "close");
    },
  };
}
