import { open } from "node:fs/promises";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

const STATIC_RESOURCES = new Map<string, [string, string, boolean]>([
  ["/", ["text/html; charset=utf-8", "/index.html", false]],
  ["/style.css", ["text/css; charset=utf-8", "/style.css", false]],
  ["/admin", ["text/html; charset=utf-8", "/admin.html", false]],
  ["/sluchaj", ["text/html; charset=utf-8", "/listen.html", false]],
  ["/panel.css", ["text/css; charset=utf-8", "/panel.css", false]],
  ["/admin.js", ["text/javascript; charset=utf-8", "/admin.js", false]],
  ["/listen.js", ["text/javascript; charset=utf-8", "/listen.js", false]],
  ["/app.js", ["text/javascript; charset=utf-8", "/app.js", false]],
  ["/icon.png", ["image/png", "/icon.png", true]],
  [
    "/updates/latest.json",
    ["application/json; charset=utf-8", "/updates/latest.json", false],
  ],
]);

const CSP =
  "default-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'";

async function sendAsset(
  req: FastifyRequest,
  reply: FastifyReply,
  contentType: string,
  relPath: string,
  cacheable: boolean,
  downloadName?: string,
) {
  let file;
  try {
    file = await open(new URL(`../public${relPath}`, import.meta.url));
    const { size } = await file.stat();
    reply
      .code(200)
      .header("Content-Type", contentType)
      .header("Content-Length", String(size))
      .header("X-Content-Type-Options", "nosniff")
      .header("Referrer-Policy", "no-referrer")
      .header(
        "Content-Security-Policy",
        ["/listen.html", "/admin.html"].includes(relPath)
          ? CSP.replace(
              "img-src 'self' data:",
              "img-src 'self' data: https:; media-src https:",
            )
          : CSP,
      )
      .header(
        "Cache-Control",
        downloadName
          ? "public, max-age=86400, immutable"
          : cacheable
            ? "public, max-age=86400"
            : "no-store",
      );
    if (downloadName) {
      reply.header(
        "Content-Disposition",
        `attachment; filename="${downloadName}"`,
      );
    }
    if (req.method === "HEAD") {
      await file.close();
      file = undefined;
      return reply.send("");
    }
    return reply.send(file.createReadStream());
  } catch (err: any) {
    await file?.close();
    if (err?.code === "ENOENT") {
      return reply.code(404).header("Cache-Control", "no-store").send();
    }
    throw err;
  }
}

export function registerPublicRoutes(app: FastifyInstance) {
  for (const [routePath, [type, rel, cacheable]] of STATIC_RESOURCES) {
    app.route({
      method: ["GET", "HEAD"],
      url: routePath,
      handler: (req, reply) => sendAsset(req, reply, type, rel, cacheable),
    });
  }

  app.route({
    method: ["GET", "HEAD"],
    url: "/updates/:file",
    handler: (req, reply) => {
      const file = String((req.params as { file?: string }).file ?? "");
      if (!/^pulsemusic-[1-9]\d{0,9}\.apk$/.test(file)) {
        return reply.code(404).header("Cache-Control", "no-store").send();
      }
      return sendAsset(
        req,
        reply,
        "application/vnd.android.package-archive",
        `/updates/${file}`,
        true,
        file,
      );
    },
  });
}
