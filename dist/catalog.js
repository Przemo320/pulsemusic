import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { isIP } from "node:net";
import { z } from "zod";
import { fail } from "./sync.js";
export async function migrate(db) {
    await db.transaction(async (q) => {
        await q("SELECT pg_advisory_xact_lock(75214211)");
        const [lookup] = await q("SELECT to_regclass('music.pulse_versions') AS ready");
        if (lookup?.ready &&
            (await q("SELECT 1 FROM music.pulse_versions WHERE version=2")).length)
            return;
        // Execute the reviewed migration in the transaction owned by the pool client.
        const sql = readFileSync(new URL("../002_streaming.sql", import.meta.url), "utf8")
            .split("BEGIN;")[1]
            .split("COMMIT;")[0];
        for (const statement of sql.split(/;\s*\n/))
            if (statement.trim())
                await q(statement);
    });
}
const key = z.string().regex(/^[A-Za-z0-9._:-]{1,128}$/);
const title = z.string().trim().min(1).max(200);
function validUrl(raw) {
    const u = URL.parse(raw);
    return (!!u &&
        u.protocol === "https:" &&
        !u.username &&
        !u.password &&
        !u.search &&
        !u.hash &&
        u.hostname.includes(".") &&
        !isIP(u.hostname) &&
        !u.hostname.startsWith("[") &&
        !/(?:^|\.)(?:localhost|local|internal|lan|home|youtu\.be|youtube\.com|spotify\.com|jamendo\.com)\.?$/i.test(u.hostname));
}
const link = z.string().trim().max(2048).refine(validUrl);
const record = z.strictObject({
    title,
    artist: title,
    album: z.string().trim().max(200).default(""),
    url: link,
    format: z.enum([
        "mp3",
        "m4a",
        "aac",
        "flac",
        "ogg",
        "opus",
        "wav",
        "webm",
        "mp4",
    ]),
    cover: link.nullish(),
    durationMs: z.int().positive().max(2147483647).nullish(),
    published: z.boolean(),
});
const fields = 'id,title,artist,album,url,format,duration_ms AS "durationMs",cover,credit,published';
const track = (row) => ({
    ...row,
    cache: false,
    ...(row.credit ? { license: "CC0" } : {}),
});
export function publicCatalog(app, db, config, provider) {
    app.get("/v1/catalog", async (_, reply) => {
        reply.header("Cache-Control", "no-store");
        const data = await db.query("SELECT " +
            fields +
            " FROM music.public_catalog WHERE published ORDER BY position");
        return { tracks: data.map(track), discover: !!config.jamendoId };
    });
    // External metadata only. Never fetch the URL of an audio file or an image.
    app.get("/v1/discover", { config: { rateLimit: { max: 12, timeWindow: "1 minute" } } }, async (req, reply) => {
        if (!config.jamendoId)
            fail("DISCOVERY_OFF", 404);
        const input = z
            .strictObject({
            q: z.string().trim().min(2).max(100).optional(),
            id: z
                .string()
                .regex(/^[0-9]{1,16}$/)
                .optional(),
            offset: z.coerce.number().int().min(0).max(1000).default(0),
        })
            .refine((v) => Boolean(v.q) !== Boolean(v.id) && (!v.id || !v.offset))
            .parse(req.query);
        const url = new URL("https://api.jamendo.com/v3.0/tracks/");
        url.search = new URLSearchParams({
            client_id: config.jamendoId,
            format: "json",
            limit: "20",
            offset: String(input.offset),
            audioformat: "mp32",
            type: "single albumtrack",
            ...(input.id ? { id: input.id } : { search: input.q }),
        }).toString();
        const response = await provider(url.toString(), {
            signal: AbortSignal.timeout(12000),
            redirect: "error",
        });
        if (!response.ok ||
            !response.headers.get("content-type")?.includes("json"))
            fail("PROVIDER_UNAVAILABLE", 502);
        const raw = (await response.json());
        if (raw.headers?.status !== "success" || !Array.isArray(raw.results))
            fail("PROVIDER_UNAVAILABLE", 502);
        const trusted = (s) => {
            if (typeof s !== "string")
                return false;
            const u = URL.parse(s);
            return (u?.protocol === "https:" &&
                !u.username &&
                !u.password &&
                /(^|\.)jamendo\.com$/.test(u.hostname));
        };
        const tracks = raw.results
            .filter((r) => (!input.id || String(r.id) === input.id) &&
            /^\d+$/.test(r.id) &&
            trusted(r.audio) &&
            r.name &&
            r.artist_name)
            .map((r) => ({
            id: "jamendo-" + r.id,
            title: r.name,
            artist: r.artist_name,
            album: r.album_name ?? "",
            format: "mp3",
            cache: false,
            url: r.audio,
            durationMs: Math.round(Number(r.duration) * 1000) || null,
            cover: trusted(r.image) ? r.image : null,
            credit: trusted(r.shareurl)
                ? r.shareurl
                : "https://www.jamendo.com/track/" + r.id,
            provider: "Jamendo",
        }));
        reply.header("Cache-Control", "no-store");
        return { tracks, more: raw.results.length === 20 && input.offset < 1000 };
    });
}
export async function adminRoutes(api, db, config) {
    const q = db.query;
    const actor = config.adminId?.trim().toLowerCase();
    await api.register(async (a) => {
        a.addHook("onRequest", async (req, r) => {
            r.header("Cache-Control", "no-store");
            if (!actor || req.user.sub !== actor)
                fail("ADMIN_ONLY", 403);
        });
        const audit = (c, action, target) => c("INSERT INTO music.admin_log(actor,action,target) VALUES($1,$2,$3)", [
            actor,
            action,
            target,
        ]);
        a.get("/overview", async () => {
            const [stats] = await q(`SELECT (SELECT count(*) FROM music.accounts)::int AS users,
    (SELECT count(*) FROM music.sessions WHERE revoked_at IS NULL AND expires_at>now())::int AS sessions,
    (SELECT count(*) FROM music.playlists WHERE deleted_at IS NULL)::int AS playlists,
    (SELECT count(*) FROM music.public_catalog WHERE published)::int AS tracks`);
            const songs = await q("SELECT " + fields + " FROM music.public_catalog ORDER BY position");
            const log = await q('SELECT action,target,created_at AS "createdAt" FROM music.admin_log ORDER BY seq DESC LIMIT 40');
            return {
                stats,
                songs: songs.map(track),
                log,
                discover: !!config.jamendoId,
            };
        });
        a.get("/users", async (req) => {
            const { q: search, offset } = z
                .object({
                q: z.string().max(254).default(""),
                offset: z.coerce
                    .number()
                    .int()
                    .nonnegative()
                    .max(10000000)
                    .default(0),
            })
                .parse(req.query);
            const users = await q(`SELECT id,email,created_at AS "createdAt",locked_at IS NOT NULL AS locked,
      (SELECT count(*)::int FROM music.sessions s WHERE s.user_id=u.id AND revoked_at IS NULL AND expires_at>now()) AS sessions,
      (SELECT count(*)::int FROM music.playlists p WHERE p.user_id=u.id AND deleted_at IS NULL) AS playlists
      FROM music.accounts u WHERE strpos(lower(email),lower($1))>0 ORDER BY created_at DESC,id LIMIT 26 OFFSET $2`, [search, offset]);
            return { users: users.slice(0, 25), more: users.length > 25 };
        });
        a.post("/users/:id", async (req) => {
            const id = z
                .uuid()
                .parse(req.params.id)
                .toLowerCase();
            const { action } = z
                .strictObject({ action: z.enum(["lock", "unlock", "revoke"]) })
                .parse(req.body);
            if (id === actor)
                fail("SELF_ACTION");
            return db.transaction(async (c) => {
                if (!(await c("SELECT 1 FROM music.accounts WHERE id=$1 FOR UPDATE", [
                    id,
                ])).length)
                    fail("NOT_FOUND", 404);
                if (action !== "revoke")
                    await c("UPDATE music.accounts SET locked_at=CASE WHEN $2 THEN now() ELSE NULL END WHERE id=$1", [id, action === "lock"]);
                if (action !== "unlock")
                    await c("UPDATE music.sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL", [id]);
                await audit(c, action, id);
                return { ok: true };
            });
        });
        a.post("/songs", async (req) => {
            const s = record.parse(req.body), id = randomUUID();
            return db.transaction(async (c) => {
                await c("INSERT INTO music.public_catalog(id,title,artist,album,url,format,cover,duration_ms,published) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)", [
                    id,
                    s.title,
                    s.artist,
                    s.album,
                    s.url,
                    s.format,
                    s.cover ?? null,
                    s.durationMs ?? null,
                    s.published,
                ]);
                await audit(c, "add", s.title);
                return { id };
            });
        });
        a.put("/songs/:id", async (req) => {
            const s = record.parse(req.body), id = key.parse(req.params.id);
            return db.transaction(async (c) => {
                const rows = await c("UPDATE music.public_catalog SET title=$2,artist=$3,album=$4,url=$5,format=$6,cover=$7,duration_ms=$8,published=$9,credit=CASE WHEN url=$5 THEN credit ELSE NULL END,updated_at=now() WHERE id=$1 RETURNING id", [
                    id,
                    s.title,
                    s.artist,
                    s.album,
                    s.url,
                    s.format,
                    s.cover ?? null,
                    s.durationMs ?? null,
                    s.published,
                ]);
                if (!rows.length)
                    fail("NOT_FOUND", 404);
                await audit(c, "edit", s.title);
                return { id };
            });
        });
        a.delete("/songs/:id", async (req) => db.transaction(async (c) => {
            const id = key.parse(req.params.id);
            const [row] = await c("DELETE FROM music.public_catalog WHERE id=$1 RETURNING title", [id]);
            if (!row)
                fail("NOT_FOUND", 404);
            await audit(c, "remove", row.title);
            return { ok: true };
        }));
    }, { prefix: "/admin" });
}
