import { adminRoutes, publicCatalog } from "./catalog.js";
import Fastify from "fastify";
import jwt from "@fastify/jwt";
import rate from "@fastify/rate-limit";
import argon from "argon2";
import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import { batch, fail, hash, page, push } from "./sync.js";
import { registerPublicRoutes } from "./public.js";
const login = z.strictObject({
    email: z.email().max(254).toLowerCase(),
    password: z.string().min(10).max(200),
    deviceId: z.uuid(),
});
const trackCols = 't.source,t.source_id AS "sourceId",t.artist,t.title,t.album,t.duration_ms AS "durationMs"';
const likes = "SELECT " +
    trackCols +
    " FROM music.likes l JOIN music.tracks t USING(user_id,source,source_id) WHERE l.user_id=$1 AND l.liked ORDER BY l.revision DESC";
const lists = "SELECT id,name,revision::float8 AS revision FROM music.playlists WHERE user_id=$1 AND deleted_at IS NULL ORDER BY revision DESC";
const items = 'SELECT i.id,i.playlist_id AS "playlistId",i.sort_key AS "sortKey",' +
    trackCols +
    " FROM music.playlist_items i JOIN music.tracks t USING(user_id,source,source_id) JOIN music.playlists p ON p.user_id=i.user_id AND p.id=i.playlist_id WHERE i.user_id=$1 AND p.deleted_at IS NULL AND i.deleted_at IS NULL";
export async function makeApi(db, secret, spotify = false, request = fetch, config = {}) {
    if (secret.length < 32)
        throw Error("JWT_SECRET must be at least 32 characters");
    const app = Fastify({
        bodyLimit: 512 * 1024,
        trustProxy: (_address, hop) => hop === 0,
    });
    await app.register(rate, { max: 240, timeWindow: "1 minute" });
    await app.register(jwt, {
        secret,
        sign: { expiresIn: "15m", iss: "pulse", aud: "pulse-android" },
        verify: {
            allowedIss: "pulse",
            allowedAud: "pulse-android",
            algorithms: ["HS256"],
        },
    });
    app.setErrorHandler((e, _, r) => {
        const s = e instanceof z.ZodError
            ? 400
            : e.code === "23505"
                ? 409
                : (e.statusCode ?? 503);
        const code = s === 400
            ? "INVALID_INPUT"
            : s === 429
                ? "RATE_LIMITED"
                : e.code === "23505"
                    ? "ALREADY_EXISTS"
                    : /^[A-Z_]+$/.test(e.message)
                        ? e.message
                        : "SERVICE_UNAVAILABLE";
        r.code(s).send({ error: { code, retryable: s >= 500 || s === 429 } });
    });
    const q = db.query;
    registerPublicRoutes(app);
    publicCatalog(app, db, config, request);
    app.route({
        method: ["GET", "HEAD"],
        url: "/ping",
        handler: (_, reply) => reply
            .code(200)
            .header("Content-Type", "text/plain; charset=utf-8")
            .header("Cache-Control", "no-store")
            .send("OK"),
    });
    app.get("/health", async () => ({
        ok: true,
        name: "Pulse Music",
        spotifyEnabled: spotify,
    }));
    app.get("/ready", async () => {
        await q("SELECT 1 FROM music.accounts LIMIT 1");
        return { ok: true };
    });
    const authLimit = {
        config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    };
    async function session(query, a, device) {
        if (a.locked_at)
            fail("ACCOUNT_LOCKED", 403);
        const token = randomBytes(48).toString("base64url"), sid = randomUUID();
        await query("INSERT INTO music.sessions(id,user_id,device_id,refresh_digest,expires_at) VALUES($1,$2,$3,$4,now()+interval '30 days') ON CONFLICT(user_id,device_id) DO UPDATE SET id=excluded.id,refresh_digest=excluded.refresh_digest,expires_at=excluded.expires_at,revoked_at=NULL,created_at=now()", [sid, a.id, device, hash(token)]);
        return {
            user: { id: a.id, email: a.email },
            revision: Number(a.revision),
            accessToken: app.jwt.sign({ sub: a.id, sid }),
            refreshToken: token,
            expiresIn: 900,
        };
    }
    app.post("/v1/auth/register", authLimit, async (req, r) => {
        const d = login.parse(req.body);
        const h = await argon.hash(d.password, {
            type: argon.argon2id,
            memoryCost: 19456,
            timeCost: 2,
            parallelism: 1,
        });
        const result = await db.transaction(async (c) => {
            const [a] = await c("INSERT INTO music.accounts(email,password_hash) VALUES($1,$2) RETURNING id,email,revision", [d.email, h]);
            return session(c, a, d.deviceId);
        });
        return r.code(201).send(result);
    });
    app.post("/v1/auth/login", authLimit, async (req) => {
        const d = login.parse(req.body);
        const [a] = await q("SELECT * FROM music.accounts WHERE lower(email)=$1", [
            d.email,
        ]);
        if (!a || !(await argon.verify(a.password_hash, d.password)))
            fail("INVALID_CREDENTIALS", 401);
        return db.transaction(async (c) => {
            // A concurrent lock must either revoke this session or prevent its creation.
            const [fresh] = await c("SELECT id,email,revision,locked_at FROM music.accounts WHERE id=$1 FOR SHARE", [a.id]);
            if (!fresh)
                fail("INVALID_CREDENTIALS", 401);
            return session(c, fresh, d.deviceId);
        });
    });
    app.post("/v1/auth/refresh", authLimit, async (req) => {
        const d = z
            .strictObject({ deviceId: z.uuid(), refreshToken: z.string().length(64) })
            .parse(req.body);
        return db.transaction(async (c) => {
            const [a] = await c("SELECT a.* FROM music.sessions s JOIN music.accounts a ON a.id=s.user_id WHERE s.device_id=$1 AND s.refresh_digest=$2 AND revoked_at IS NULL AND expires_at>now() FOR UPDATE OF s", [d.deviceId, hash(d.refreshToken)]);
            if (!a)
                fail("SESSION_EXPIRED", 401);
            return session(c, a, d.deviceId);
        });
    });
    await app.register(async (api) => {
        api.addHook("onRequest", async (req) => {
            try {
                await req.jwtVerify();
            }
            catch {
                fail("TOKEN_EXPIRED", 401);
            }
            const { sub, sid } = req.user;
            if (!(await q("SELECT 1 FROM music.sessions s JOIN music.accounts a ON a.id=s.user_id WHERE a.locked_at IS NULL AND s.user_id=$1 AND s.id=$2 AND s.revoked_at IS NULL AND s.expires_at>now()", [sub, sid])).length)
                fail("SESSION_EXPIRED", 401);
        });
        await adminRoutes(api, db, config);
        const uid = (req) => req.user.sub;
        api.get("/auth/me", async (req) => (await q("SELECT id,email,revision::float8 AS revision FROM music.accounts WHERE id=$1", [uid(req)]))[0]);
        api.delete("/auth/me", async (req) => {
            const password = z
                .object({ password: z.string().max(200) })
                .parse(req.body).password;
            const [a] = await q("SELECT password_hash FROM music.accounts WHERE id=$1", [uid(req)]);
            if (!a || !(await argon.verify(a.password_hash, password)))
                fail("INVALID_CREDENTIALS", 403);
            await q("DELETE FROM music.accounts WHERE id=$1", [uid(req)]);
            return { ok: true };
        });
        for (const all of [false, true])
            api.post(all ? "/auth/logout-all" : "/auth/logout", async (req) => {
                await q("UPDATE music.sessions SET revoked_at=now() WHERE user_id=$1" +
                    (all ? "" : " AND id=$2"), all ? [uid(req)] : [uid(req), req.user.sid]);
                return { ok: true };
            });
        api.post("/sync/push", async (req) => {
            const b = batch.parse(req.body);
            return db.transaction((c) => push(c, uid(req), b.operations));
        });
        api.get("/sync/pull", async (req) => {
            const { after, limit } = page.parse(req.query);
            const rows = await q('SELECT op_id AS "opId",revision::float8 AS revision,kind AS type,payload FROM music.sync_events WHERE user_id=$1 AND revision>$2 ORDER BY revision LIMIT $3', [uid(req), after, limit + 1]);
            const changes = rows.slice(0, limit);
            return {
                changes,
                hasMore: rows.length > limit,
                nextCursor: changes.at(-1)?.revision ?? after,
            };
        });
        api.get("/library/likes", async (req) => q(likes, [uid(req)]));
        api.get("/playlists", async (req) => q(lists, [uid(req)]));
        api.get("/playlists/:id", async (req) => {
            const args = [uid(req), z.uuid().parse(req.params.id)];
            const [list] = await q("SELECT id,name FROM music.playlists WHERE user_id=$1 AND id=$2 AND deleted_at IS NULL", args);
            if (!list)
                fail("NOT_FOUND", 404);
            return {
                ...list,
                items: await q(items + " AND i.playlist_id=$2 ORDER BY i.sort_key,i.id", args),
            };
        });
        api.get("/sync/snapshot", async (req) => db.transaction(async (c) => {
            const a = [uid(req)];
            const [row] = await c("SELECT revision::float8 AS revision FROM music.accounts WHERE id=$1 FOR SHARE", a);
            return {
                ...row,
                likes: await c(likes, a),
                playlists: await c(lists, a),
                items: await c(items + " ORDER BY i.sort_key,i.id", a),
            };
        }));
        api.post("/imports/spotify", authLimit, async (req) => {
            if (!spotify)
                fail("SPOTIFY_DISABLED", 403);
            const { url, offset } = z
                .strictObject({
                url: z.url().max(512),
                offset: z.int().min(0).max(100000).default(0),
            })
                .parse(req.body);
            const u = new URL(url), id = u.pathname.match(/^\/(?:intl-[a-z]{2}\/)?playlist\/([a-zA-Z0-9]{22})\/?$/)?.[1];
            if (!id ||
                u.origin !== "https://open.spotify.com" ||
                u.username ||
                u.password)
                fail("INVALID_PLAYLIST", 400);
            const token = z
                .string()
                .regex(/^[A-Za-z0-9._~-]{16,4096}$/)
                .parse(req.headers["x-spotify-token"]);
            async function get(path) {
                const result = await request("https://api.spotify.com/v1/" + path, {
                    headers: { Authorization: "Bearer " + token },
                    redirect: "error",
                    signal: AbortSignal.timeout(12000),
                });
                if (!result.ok)
                    fail("SPOTIFY_" + result.status, result.status === 429 ? 429 : result.status >= 500 ? 502 : 403);
                return (await result.json());
            }
            const [me, list] = await Promise.all([
                get("me"),
                get("playlists/" + id + "?fields=name,owner(id)"),
            ]);
            if (!me.id || me.id !== list.owner?.id)
                fail("NOT_PLAYLIST_OWNER", 403);
            const data = await get("playlists/" + id + "/items?limit=50&offset=" + offset);
            const tracks = data.items
                .map((row) => row.item ?? row.track)
                .filter((t) => t?.type === "track" && t.artists?.length)
                .map((t) => ({
                title: t.name,
                artist: t.artists[0].name,
                durationMs: t.duration_ms,
            }));
            return {
                name: list.name,
                total: data.total,
                tracks,
                nextOffset: data.next ? offset + 50 : null,
            };
        });
    }, { prefix: "/v1" });
    return app;
}
