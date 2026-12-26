import { migrate } from "../src/catalog.js";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { makeApi, type DB } from "../src/api.js";
const pg = new PGlite();
await pg.exec(readFileSync("001_music_neon.sql", "utf8"));
const db: DB = {
  query: async (s, p) => (await pg.query(s, p)).rows,
  transaction: async (fn) =>
    pg.transaction((tx) => fn(async (s, p) => (await tx.query(s, p)).rows)),
};
await migrate(db);
const app = await makeApi(db, randomBytes(48).toString("hex"));
await app.listen({ host: "127.0.0.1", port: 15124 });
console.log("Pulse test API http://127.0.0.1:15124 • temporary database");
