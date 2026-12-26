import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { makeApi, type DB } from "../src/api.js";
import { migrate } from "../src/catalog.js";

test("Admin access, session revocation, public catalog, migration and external metadata", async () => {
  const pg = new PGlite();
  await pg.exec(readFileSync("001_music_neon.sql", "utf8"));
  const db: DB = {
    query: async (s, p) => (await pg.query(s, p)).rows,
    transaction: async (fn) =>
      pg.transaction((tx) => fn(async (s, p) => (await tx.query(s, p)).rows)),
  };
  const secret = randomUUID();
  const requests: string[] = [];
  const provider = async (url: any) => {
    requests.push(String(url));
    return Response.json({
      headers: { status: "success" },
      results: [
        {
          id: "123",
          name: "Test",
          artist_name: "Pulse",
          audio: "https://prod-1.storage.jamendo.com/test.mp3",
          shareurl: "https://www.jamendo.com/track/123",
          duration: 20,
        },
        {
          id: "999",
          name: "Filtered",
          artist_name: "Pulse",
          audio: "https://other.example.org/test.mp3",
        },
      ],
    });
  };
  await migrate(db);
  let app = await makeApi(db, secret, false, provider);
  async function call(
    path: string,
    token = "",
    payload?: any,
    code = 200,
    method: any = payload ? "POST" : "GET",
  ) {
    const r = await app.inject({
      url: "/v1/" + path,
      payload,
      method,
      headers: token ? { authorization: "Bearer " + token } : {},
    });
    assert.equal(r.statusCode, code, path + " " + r.body);
    return r.json();
  }
  try {
    const c = {
      email: "listener@example.org",
      password: randomUUID(),
      deviceId: randomUUID(),
    };
    const a = await call(
      "auth/register",
      "",
      { ...c, email: "admin@example.org" },
      201,
    );
    const u = await call("auth/register", "", c, 201);
    const root = a.accessToken;
    await call("admin/overview", root, undefined, 403);
    await call("discover?q=hi", "", undefined, 404);
    await app.close();
    app = await makeApi(db, secret, false, provider, {
      adminId: a.user.id,
      jamendoId: "client",
    });
    await call("admin/overview", "", undefined, 401);
    await call("admin/overview", u.accessToken, undefined, 403);
    await call("admin/songs", u.accessToken, {}, 403);
    const users = await call("admin/users?q=listener", root);
    assert.equal(users.users.length, 1);
    assert.equal(users.users[0].id, u.user.id);
    assert.ok(!JSON.stringify(users).includes("password"));
    const info = await call("admin/overview", root);
    assert.equal(info.stats.tracks, 11);
    const path = "admin/users/" + u.user.id;
    await call("admin/users/" + a.user.id, root, { action: "lock" }, 409);
    await call(path, root, { action: "lock" });
    await call("auth/me", u.accessToken, undefined, 401);
    await call("auth/login", "", c, 403);
    await call(path, root, { action: "unlock" });
    const logged = await call("auth/login", "", c);
    await call(path, root, { action: "revoke" });
    await call("auth/me", logged.accessToken, undefined, 401);
    const song = {
      title: "B",
      artist: "A",
      format: "ogg",
      url: "https://audio.example.org/test.ogg",
      published: false,
    };
    for (const url of [
      "http://a.example.org/1.mp3",
      "https://127.0.0.1/a",
      "https://user:pass@example.org/a",
      "https://a.example.org/a?token=33",
      "https://youtu.be/test",
    ])
      await call("admin/songs", root, { ...song, url }, 400);
    const { id } = await call("admin/songs", root, song);
    assert.equal((await call("catalog")).tracks.length, 11);
    await call(
      "admin/songs/" + id,
      root,
      { ...song, published: true },
      200,
      "PUT",
    );
    const data = await call("catalog");
    assert.equal(data.tracks.length, 12);
    assert.equal(data.tracks.at(-1).url, song.url);
    assert.ok(
      data.tracks.every(
        (t: any) => t.cache === false && t.url.startsWith("https://"),
      ),
    );
    for (const k of [id, info.songs[0].id])
      await call("admin/songs/" + k, root, undefined, 200, "DELETE");
    await migrate(db);
    assert.equal((await call("catalog")).tracks.length, 10);
    assert.equal((await call("admin/overview", root)).log.length, 7);
    assert.deepEqual(requests, []);
    const result = await call("discover?q=Pulse");
    assert.equal(requests.length, 1);
    assert.equal(new URL(requests[0]).hostname, "api.jamendo.com");
    assert.equal(result.tracks.length, 1);
    assert.equal(result.tracks[0].durationMs, 20000);
    assert.equal(result.tracks[0].cache, false);
    await call("discover?q=title&id=123", "", undefined, 400);
    const exact = await call("discover?id=123");
    assert.equal(exact.tracks[0].id, "jamendo-123");
    assert.equal(new URL(requests[1]).searchParams.get("id"), "123");
    assert.equal(new URL(requests[1]).searchParams.has("search"), false);
    assert.deepEqual((await call("discover?id=987")).tracks, []);
  } finally {
    await app.close();
    await pg.close();
  }
});
