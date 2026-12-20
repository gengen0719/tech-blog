import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import matter from "gray-matter";
import { FileSystemRepo } from "@qiita/qiita-cli/dist/lib/file-system-repo.js";
import { validatePublishItem } from "@qiita/qiita-cli/dist/lib/validators/item-validator.js";
import { prepareQiitaArticles, syncQiitaMetadata } from "./sync-qiita-metadata.mjs";
import { syncZennToQiita } from "./sync-zenn-to-qiita.mjs";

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

test("applying browser tags preserves a Qiita-only body that starts with a delimiter", (t) => {
  const repo = fixture(t);
  const file = repo.article("standalone", "tracked");
  const body = "---\nsection: keep\n---\nParagraph";
  fs.writeFileSync(
    file,
    '---\nid: tracked\ntags: [Old]\nupdated_at: ""\n---\n' + body
  );
  prepareQiitaArticles(repo.rootDir, {
    "public/standalone.md": { id: "tracked", tags: ["Qiita"] },
  });
  const prepared = matter(fs.readFileSync(file, "utf8"));
  assert.deepEqual(prepared.data.tags, ["Qiita"]);
  assert.equal(prepared.content, body);
});

test("publish preparation preserves browser tags, skips unchanged articles, and keeps conflict protection", async (t) => {
  const repo = fixture(t);
  const slug = "crossposted-slug";
  const crosspost = repo.article(slug, "tracked");
  const standalone = repo.article("standalone", "standalone-id");
  const oldTime = "2026-12-01T09:00:00+09:00";
  const tagTime = "2026-12-02T09:00:00+09:00";
  const bodyTime = "2026-12-03T09:00:00+09:00";
  const body = "\nPublished body\n";
  for (const [id, file] of [["tracked", crosspost], ["standalone-id", standalone]]) {
    fs.writeFileSync(file, matter.stringify(body, {
      title: "Title", id, tags: ["Old"], updated_at: oldTime,
      private: false, organization_url_name: null, slide: false,
    }));
  }
  const articles = path.join(repo.rootDir, "articles");
  fs.mkdirSync(articles);
  const zennFile = path.join(articles, `${slug}.md`);
  const writeZenn = (content) => fs.writeFileSync(zennFile, matter.stringify(content, {
    title: "Title", topics: ["Zenn"], qiita_tags: ["Old"], published: true,
  }));
  writeZenn(body);
  const remote = item("tracked", null, {
    title: "Title", body, organization_url_name: null, slide: false,
    posting_campaign_uuid: null, updated_at: tagTime,
  });
  const remoteStandalone = { ...remote, id: "standalone-id" };
  const sync = (article) => syncQiitaMetadata({
    ...repo,
    fetchItems: async () => Response.json([article, remoteStandalone]),
  });
  await sync(remote);
  const firstMetadata = fs.readFileSync(repo.output, "utf8");
  assert.equal(JSON.parse(firstMetadata)[`public/${slug}.md`].publish_base_updated_at, tagTime);
  const docs = await FileSystemRepo.build({ dataRootDir: repo.rootDir });
  const prepare = () => syncZennToQiita({ rootDir: repo.rootDir, preparePublish: true });

  prepare();
  await docs.saveItems([remote, remoteStandalone]);
  assert.deepEqual(await docs.loadPublishTargets(), []);
  assert.deepEqual(matter(fs.readFileSync(standalone, "utf8")).data.tags, ["Qiita"]);
  assert.deepEqual(matter(fs.readFileSync(zennFile, "utf8")).data.topics, ["Zenn"]);

  writeZenn("\nLocal edit\n");
  prepare();
  await docs.saveItems([remote, remoteStandalone]);
  const [target] = await docs.loadPublishTargets();
  assert.equal(target.name, slug);
  assert.deepEqual(target.tags, ["Qiita"]);
  assert.deepEqual(validatePublishItem(target, {}), []);

  const remoteEdit = { ...remote, body: "\nBrowser edit\n", updated_at: bodyTime };
  await sync(remoteEdit);
  assert.equal(fs.readFileSync(repo.output, "utf8"), firstMetadata);
  await docs.saveItems([remoteEdit, remoteStandalone]);
  const [conflict] = await docs.loadPublishTargets();
  assert.equal(conflict.isOlderThanRemote, true);
  assert.equal(validatePublishItem(conflict, {}).length, 1);

  const recovered = matter(fs.readFileSync(crosspost, "utf8"));
  fs.writeFileSync(crosspost, matter.stringify(recovered.content, {
    ...recovered.data, tags: ["Newer recovery"], updated_at: bodyTime,
  }));
  prepare();
  assert.deepEqual(matter(fs.readFileSync(crosspost, "utf8")).data.tags, ["Newer recovery"]);
});
