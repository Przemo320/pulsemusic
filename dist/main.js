import { migrate } from "./catalog.js";
import pg from "pg";
import { makeApi } from "./api.js";
import { publicOrigin, startSelfPing } from "./hosting.js";
const connectionString = process.env.DATABASE_URL;
if (!connectionString)
    throw Error("Missing DATABASE_URL");
const origin = publicOrigin(process.env);
const pool = new pg.Pool({
    connectionString,
    max: 3,
    idleTimeoutMillis: 20000,
    connectionTimeoutMillis: 15000,
    query_timeout: 25000,
});
pool.on("error", () => console.error("Database connection closed"));
const db = {
    query: async (s, p) => (await pool.query(s, p)).rows,
    async transaction(fn) {
        const c = await pool.connect();
        try {
            await c.query("BEGIN");
            const data = await fn(async (s, p) => (await c.query(s, p)).rows);
            await c.query("COMMIT");
            return data;
        }
        catch (e) {
            await c.query("ROLLBACK").catch(() => { });
            throw e;
        }
        finally {
            c.release();
        }
    },
};
// Neon may be resuming its compute when Render first opens the pool.
for (const delay of [0, 1500, 4000]) {
    if (delay)
        await new Promise((resolve) => setTimeout(resolve, delay));
    try {
        await migrate(db);
        break;
    }
    catch (e) {
        const transient = /^(08|57P0[123]|ECONN|ETIMEDOUT|EAI_AGAIN)/.test(e.code ?? "") ||
            /timeout|connection terminated/i.test(e.message ?? "");
        if (!transient || delay === 4000)
            throw e;
        console.warn("Database unavailable during startup. Retrying…");
    }
}
const app = await makeApi(db, process.env.JWT_SECRET ?? "", process.env.SPOTIFY_ENABLED === "true", fetch, {
    adminId: process.env.ADMIN_USER_ID,
    jamendoId: process.env.JAMENDO_CLIENT_ID?.trim(),
});
let stopPing = () => { };
const shutdown = async () => {
    stopPing();
    await app.close();
    await pool.end();
};
process.once("SIGTERM", () => {
    void shutdown();
});
process.once("SIGINT", () => {
    void shutdown();
});
const port = Number(process.env.PORT ?? 10000);
await app.listen({ port, host: "0.0.0.0" });
console.log("Pulse Music ready on port", port);
stopPing = startSelfPing(origin);
