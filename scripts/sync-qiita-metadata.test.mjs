import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { syncQiitaMetadata } from "./sync-qiita-metadata.mjs";

function fixture(t) {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), "qiita-metadata-"));
  t.after(() => fs.rmSync(rootDir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(rootDir, "public"));
  return {
    rootDir,
    token: "test-token",
    output: path.join(rootDir, "qiita-browser-metadata.json"),
    article(name, id, isPrivate = false) {
      const file = path.join(rootDir, "public", `${name}.md`);
      fs.writeFileSync(file, `---\nid: ${id}\nprivate: ${isPrivate}\n---\nLocal body\n`);
      return file;
    },
  };
}

function item(id, calendars = null, fields = {}) {
  return {
    id,
    private: false,
    tags: [{ name: "Qiita", versions: [] }],
    advent_calendar_items: calendars,
    ...fields,
  };
}

test("imports tags and sorted calendar slots for tracked public articles across pages", async (t) => {
  const repo = fixture(t);
  const article = repo.article("crossposted-slug", "tracked");
  repo.article("not-published", "null");
  repo.article("local-private", "local-private", true);
  repo.article("remote-private", "remote-private");
  repo.article("other-public", "other");
  const original = fs.readFileSync(article, "utf8");
  const first = { year: 2026, url_name: "qiita", series: 1, day: 1 };
  const second = { year: 2026, url_name: "qiita", series: 2, day: 4 };
  const pages = [];
  const count = await syncQiitaMetadata({
    ...repo,
    async fetchItems(url, options) {
      const page = Number(new URL(url).searchParams.get("page"));
      pages.push(page);
      assert.equal(options.headers.Authorization, "Bearer test-token");
      return Response.json(page === 1
        ? Array.from({ length: 100 }, (_, i) => item(`untracked-${i}`))
        : [
          item("tracked", [second, first], { body: "Remote body" }),
          item("local-private"),
          item("remote-private", null, { private: true }),
          item("other"),
        ]);
    },
  });
  assert.deepEqual(pages, [1, 2]);
  assert.equal(count, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(repo.output, "utf8")), {
    "public/crossposted-slug.md": {
      id: "tracked",
      tags: ["Qiita"],
      advent_calendar_items: [first, second],
    },
    "public/other-public.md": {
      id: "other",
      tags: ["Qiita"],
      advent_calendar_items: [],
    },
  });
  assert.equal(fs.readFileSync(article, "utf8"), original);
});

test("ignores timestamp/body changes and clears removed calendar slots", async (t) => {
  const repo = fixture(t);
  repo.article("article", "tracked");
  const sync = (record) => syncQiitaMetadata({
    ...repo,
    fetchItems: async () => Response.json([record]),
  });
  const slot = { year: 2026, url_name: "qiita", series: 1, day: 1 };

  await sync(item("tracked", [slot], { body: "old body", updated_at: "yesterday" }));
  const before = fs.readFileSync(repo.output, "utf8");
  await sync(item("tracked", [slot], { body: "new body", updated_at: "today" }));
  assert.equal(fs.readFileSync(repo.output, "utf8"), before);

  await sync(item("tracked", []));
  const after = fs.readFileSync(repo.output, "utf8");
  assert.notEqual(after, before);
  assert.deepEqual(JSON.parse(after)["public/article.md"].advent_calendar_items, []);
});

test("does not overwrite metadata when a later API page fails", async (t) => {
  const repo = fixture(t);
  repo.article("article", "tracked");
  repo.article("another-article", "also-tracked");
  fs.writeFileSync(repo.output, "{}\n");
  await assert.rejects(syncQiitaMetadata({
    ...repo,
    fetchItems: async (url) => new URL(url).searchParams.get("page") === "1"
      ? Response.json([item("tracked"), ...Array.from({ length: 99 }, (_, i) => item(`untracked-${i}`))])
      : new Response(null, { status: 429 }),
  }), /HTTP 429 \(page 2\)/);
  assert.equal(fs.readFileSync(repo.output, "utf8"), "{}\n");
});
