import { z } from "zod";
import { createHash } from "node:crypto";
import { generateKeyBetween } from "fractional-indexing";
export function fail(code, statusCode = 409) {
    throw Object.assign(new Error(code), { statusCode });
}
export const hash = (s) => createHash("sha256").update(s).digest();
const uuid = z.uuid(), name = z.string().trim().min(1).max(150), field = z.string().trim().min(1).max(512);
const track = z.strictObject({
    source: z.enum(["catalog", "demo", "youtube"]),
    sourceId: field.regex(/^[\w.:-]+$/),
    title: field,
    artist: field,
    album: field.optional(),
    durationMs: z.int().positive().max(2147483647).optional(),
});
const location = { playlistId: uuid, id: uuid };
const payloads = {
    "like.set": z.strictObject({ track, liked: z.boolean() }),
    "playlist.create": z.strictObject({ id: uuid, name }),
    "playlist.rename": z.strictObject({
        id: uuid,
        name,
        baseRevision: z.int().nonnegative().optional(),
    }),
    "playlist.delete": z.strictObject({ id: uuid }),
    "item.add": z.strictObject({ ...location, track, beforeId: uuid.nullish() }),
    "item.move": z.strictObject({ ...location, beforeId: uuid.nullish() }),
    "item.remove": z.strictObject(location),
};
const op = z.strictObject({
    opId: uuid,
    type: z.enum(Object.keys(payloads)),
    payload: z.unknown(),
});
export const batch = z.strictObject({
    operations: z.array(op).min(1).max(100),
});
export const page = z.object({
    after: z.coerce.number().int().min(0).default(0),
    limit: z.coerce.number().int().min(1).max(500).default(100),
});
export async function push(q, u, ops) {
    const [a] = await q("SELECT revision FROM music.accounts WHERE id=$1 FOR UPDATE", [u]);
    if (!a)
        fail("SESSION_EXPIRED", 401);
    let rev = Number(a.revision);
    const accepted = [];
    for (const raw of ops) {
        const k = raw.type, p = payloads[k].parse(raw.payload);
        const digest = hash(JSON.stringify([k, p]));
        const [prior] = await q("SELECT revision,request_digest FROM music.sync_events WHERE user_id=$1 AND op_id=$2", [u, raw.opId]);
        if (prior) {
            if (!digest.equals(prior.request_digest))
                fail("OP_ID_REUSED");
            accepted.push({ opId: raw.opId, revision: Number(prior.revision) });
            continue;
        }
        const id = p.playlistId ?? p.id;
        if (id) {
            const [list] = await q("SELECT revision,deleted_at FROM music.playlists WHERE user_id=$1 AND id=$2", [u, id]);
            if (k === "playlist.create") {
                if (list)
                    fail("DUPLICATE_LIST");
            }
            else if (!list || list.deleted_at)
                fail("PLAYLIST_DELETED");
            else if (p.baseRevision && p.baseRevision !== Number(list.revision))
                fail("NAME_CONFLICT");
        }
        if (p.playlistId) {
            const [item] = await q("SELECT deleted_at FROM music.playlist_items WHERE user_id=$1 AND playlist_id=$2 AND id=$3", [u, id, p.id]);
            if (k === "item.add" ? !!item : !item || item.deleted_at)
                fail("ITEM_CONFLICT");
            if (k !== "item.remove") {
                const rows = await q("SELECT id,sort_key FROM music.playlist_items WHERE user_id=$1 AND playlist_id=$2 AND deleted_at IS NULL AND id<>$3 ORDER BY sort_key,id", [u, id, p.id]);
                const n = p.beforeId
                    ? rows.findIndex((x) => x.id === p.beforeId)
                    : rows.length;
                if (n === -1)
                    fail("POSITION_CHANGED");
                p.sortKey = generateKeyBetween(rows[n - 1]?.sort_key ?? null, rows[n]?.sort_key ?? null);
            }
        }
        rev++;
        const t = p.track;
        if (t)
            await q("INSERT INTO music.tracks(user_id,source,source_id,title,artist,album,duration_ms) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(user_id,source,source_id) DO UPDATE SET title=excluded.title,artist=excluded.artist,album=excluded.album,duration_ms=excluded.duration_ms", [
                u,
                t.source,
                t.sourceId,
                t.title,
                t.artist,
                t.album ?? null,
                t.durationMs ?? null,
            ]);
        await q("INSERT INTO music.sync_events(user_id,revision,op_id,request_digest,kind,payload) VALUES($1,$2,$3,$4,$5,$6)", [u, rev, raw.opId, digest, k, JSON.stringify(p)]);
        switch (k) {
            case "like.set":
                await q("INSERT INTO music.likes VALUES($1,$2,$3,$4,$5) ON CONFLICT(user_id,source,source_id) DO UPDATE SET liked=excluded.liked,revision=excluded.revision", [u, t.source, t.sourceId, p.liked, rev]);
                break;
            case "playlist.create":
                await q("INSERT INTO music.playlists VALUES($1,$2,$3,$4,NULL)", [
                    u,
                    id,
                    p.name,
                    rev,
                ]);
                break;
            case "playlist.rename":
                await q("UPDATE music.playlists SET name=$3,revision=$4 WHERE user_id=$1 AND id=$2", [u, id, p.name, rev]);
                break;
            case "playlist.delete":
                await q("UPDATE music.playlists SET deleted_at=now(),revision=$3 WHERE user_id=$1 AND id=$2", [u, id, rev]);
                break;
            case "item.add":
                await q("INSERT INTO music.playlist_items VALUES($1,$2,$3,$4,$5,$6,$7,NULL)", [u, id, p.id, t.source, t.sourceId, p.sortKey, rev]);
                break;
            case "item.move":
                await q("UPDATE music.playlist_items SET sort_key=$4,revision=$5 WHERE user_id=$1 AND playlist_id=$2 AND id=$3", [u, id, p.id, p.sortKey, rev]);
                break;
            case "item.remove":
                await q("UPDATE music.playlist_items SET deleted_at=now(),revision=$4 WHERE user_id=$1 AND playlist_id=$2 AND id=$3", [u, id, p.id, rev]);
                break;
        }
        accepted.push({ opId: raw.opId, revision: rev });
    }
    await q("UPDATE music.accounts SET revision=$2 WHERE id=$1", [u, rev]);
    return { accepted, serverRevision: rev, conflicts: [] };
}
