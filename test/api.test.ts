import { migrate } from "../src/catalog.js";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { randomUUID as uuid } from "node:crypto";
import assert from "node:assert/strict";
import { makeApi, type DB } from "../src/api.js";
import { publicOrigin, startSelfPing } from "../src/hosting.js";
test("PostgreSQL: auth, idempotency, playlist isolation, atomic rollback, import and token rotation", async () => {
  const pg = new PGlite();
  await pg.exec(readFileSync("001_music_neon.sql", "utf8"));
  const db: DB = {
    query: async (s, p) => (await pg.query(s, p)).rows,
    transaction: async (fn) =>
      pg.transaction((tx) => fn(async (s, p) => (await tx.query(s, p)).rows)),
  };
  const fake = async (url: any) =>
    Response.json(
      url.endsWith("/me")
        ? { id: "owner" }
        : url.includes("/items?")
          ? {
              items: [
                {
                  item: {
                    name: "Demo",
                    artists: [{ name: "Pulse" }],
                    type: "track",
                    duration_ms: 36000,
                  },
                },
              ],
              total: 1,
            }
          : { name: "Test", owner: { id: "owner" } },
    );
  await migrate(db);
  const app = await makeApi(db, "s".repeat(48), true, fake);
  let token = "";
  async function call(
    path: string,
    payload?: any,
    status = 200,
    method: any = payload ? "POST" : "GET",
  ) {
    const r = await app.inject({
      method,
      url: "/v1/" + path,
      payload,
      headers: {
        authorization: "Bearer " + token,
        "x-spotify-token": "a".repeat(30),
      },
    });
    assert.equal(r.statusCode, status, path + " " + r.body);
    return r.json();
  }
  try {
    const creds = {
      email: "test@example.org",
      password: "test-password",
      deviceId: uuid(),
    };
    const a = await call("auth/register", creds, 201);
    token = a.accessToken;
    for (const staticPath of [
      "/",
      "/style.css",
      "/app.js",
      "/icon.png",
      "/ping",
    ]) {
      const res = await app.inject({ method: "GET", url: staticPath });
      assert.equal(res.statusCode, 200, staticPath);
    }
    const badApk = await app.inject({
      method: "GET",
      url: "/updates/evil.apk",
    });
    assert.equal(badApk.statusCode, 404);
    assert.equal(publicOrigin({}), "https://pulse.passionateprogrammers.pl");
    const stopPing = startSelfPing("https://pulse.passionateprogrammers.pl", {
      SELF_PING: "false",
    });
    stopPing();
    const id = uuid(),
      track = {
        source: "demo",
        sourceId: "midnight",
        artist: "Pulse",
        title: "Demo",
      };
    const op = (type: string, payload: any) => ({
      opId: uuid(),
      type,
      payload,
    });
    const add = op("item.add", { playlistId: id, id: uuid(), track });
    const b = {
      operations: [
        op("playlist.create", { id, name: "Auto" }),
        op("like.set", { liked: true, track }),
        add,
        op("item.add", { playlistId: id, id: uuid(), track }),
      ],
    };
    for (let i = 0; i < 2; i++)
      assert.equal((await call("sync/push", b)).serverRevision, 4);
    assert.equal((await call("sync/pull?limit=2")).hasMore, true);
    assert.equal((await call("sync/snapshot")).items.length, 2);
    await call(
      "sync/push",
      {
        operations: [
          op("playlist.rename", { id, name: "Bad" }),
          op("item.remove", { id: uuid(), playlistId: id }),
        ],
      },
      409,
    );
    assert.equal((await call("playlists/" + id)).name, "Auto");
    await call("sync/push", {
      operations: [
        op("item.move", { playlistId: id, id: add.payload.id }),
        op("item.remove", { id: add.payload.id, playlistId: id }),
        op("playlist.rename", { id, name: "OK", baseRevision: 1 }),
      ],
    });
    assert.equal((await call("playlists/" + id)).items.length, 1);
    assert.equal(
      (
        await call("imports/spotify", {
          url: "https://open.spotify.com/playlist/" + "x".repeat(22),
        })
      ).tracks[0].title,
      "Demo",
    );
    await call(
      "imports/spotify",
      { url: "https://example.com/playlist/" + "x".repeat(22) },
      400,
    );
    const other = await call(
      "auth/register",
      { ...creds, email: "b@example.org" },
      201,
    );
    token = other.accessToken;
    assert.deepEqual(await call("library/likes"), []);
    await call("playlists/" + id, undefined, 404);
    const refresh = { refreshToken: a.refreshToken, deviceId: creds.deviceId };
    const fresh = await call("auth/refresh", refresh);
    await call("auth/refresh", refresh, 401);
    token = a.accessToken;
    await call("auth/me", undefined, 401);
    token = fresh.accessToken;
    await call("auth/me", { password: creds.password }, 200, "DELETE");
    await call("auth/me", undefined, 401);
  } finally {
    await app.close();
    await pg.close();
  }
});
