import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import matter from "gray-matter";
import {
  convertZennBodyToQiita,
  syncZennToQiita,
} from "./sync-zenn-to-qiita.mjs";
import { validateRepository } from "./validate-articles.mjs";

function makeTempRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tech-blog-test-"));
  fs.mkdirSync(path.join(dir, "articles"), { recursive: true });
  fs.mkdirSync(path.join(dir, "public"), { recursive: true });
  fs.writeFileSync(
    path.join(dir, "crosspost.config.json"),
    JSON.stringify({
      defaultOrganization: "works-hi",
      repository: "gengen0719/tech-blog",
      defaultBranch: "main",
      exclude: ["legacy-excluded-slug"],
    })
  );
  return dir;
}

test("convertZennBodyToQiita converts Zenn syntax while preserving code blocks", () => {
  const input = [
    ":::message",
    "Info text",
    ":::",
    "",
    ":::message alert",
    "Warning text",
    ":::",
    "",
    ":::details Open me",
    "Hidden content",
    ":::",
    "",
    "@[card](https://example.com/post)",
    "![diagram](/images/arch.png =400x)",
    "",
    "```markdown",
    ":::message",
    "Literal example inside code block",
    ":::",
    "@[card](https://example.com/keep)",
    "```",
  ].join("\n");

  const output = convertZennBodyToQiita(input, {
    repository: "gengen0719/tech-blog",
    defaultBranch: "main",
  });

  assert.equal(
    output,
    [
      ":::note info",
      "Info text",
      ":::",
      "",
      ":::note alert",
      "Warning text",
      ":::",
      "",
      "<details><summary>Open me</summary>",
      "",
      "Hidden content",
      "",
      "</details>",
      "",
      "https://example.com/post",
      "![diagram](https://raw.githubusercontent.com/gengen0719/tech-blog/main/images/arch.png)",
      "",
      "```markdown",
      ":::message",
      "Literal example inside code block",
      ":::",
      "@[card](https://example.com/keep)",
      "```",
    ].join("\n")
  );
});

test("syncZennToQiita creates Qiita article, preserves existing id/updated_at, and is idempotent", () => {
  const dir = makeTempRepo();
  try {
    const slug = "sample-crosspost-article";
    const zennPath = path.join(dir, "articles", `${slug}.md`);
    fs.writeFileSync(
      zennPath,
      [
        "---",
        'title: "QiitaとZennの同時公開"',
        'emoji: "🚀"',
        'type: "tech"',
        'topics: ["githubactions", "qiita", "zenn"]',
        "published: true",
        "---",
        "",
        "# 概要",
        "本文です。",
        "",
      ].join("\n")
    );

    const first = syncZennToQiita({ rootDir: dir });
    assert.deepEqual(first.created, [slug]);
    assert.deepEqual(first.updated, []);

    const qiitaPath = path.join(dir, "public", `${slug}.md`);
    const createdDoc = matter(fs.readFileSync(qiitaPath, "utf8"));
    assert.equal(createdDoc.data.title, "QiitaとZennの同時公開");
    assert.deepEqual(createdDoc.data.tags, ["githubactions", "qiita", "zenn"]);
    assert.equal(createdDoc.data.organization_url_name, "works-hi");
    assert.equal(createdDoc.data.id, null);
    assert.equal(createdDoc.data.ignorePublish, false);

    // Simulate Qiita CLI writing back id and updated_at
    createdDoc.data.id = "0123456789abcdef0123";
    createdDoc.data.updated_at = "2026-12-20T15:00:00+09:00";
    fs.writeFileSync(
      qiitaPath,
      matter.stringify(createdDoc.content, createdDoc.data)
    );

    // Second run with no Zenn changes must be a no-op
    const second = syncZennToQiita({ rootDir: dir });
    assert.deepEqual(second.created, []);
    assert.deepEqual(second.updated, []);

    // Edit Zenn article and re-sync: must preserve id & updated_at
    fs.writeFileSync(
      zennPath,
      [
        "---",
        'title: "QiitaとZennの同時公開（改訂版）"',
        'emoji: "🚀"',
        'type: "tech"',
        'topics: ["githubactions", "qiita", "zenn"]',
        'qiita_tags: ["GitHubActions", "Qiita", "Zenn"]',
        "published: true",
        "---",
        "",
        "# 概要",
        "更新後の本文です。",
        "",
      ].join("\n")
    );

    const third = syncZennToQiita({ rootDir: dir });
    assert.deepEqual(third.updated, [slug]);

    const updatedDoc = matter(fs.readFileSync(qiitaPath, "utf8"));
    assert.equal(updatedDoc.data.id, "0123456789abcdef0123");
    assert.equal(updatedDoc.data.updated_at, "2026-12-20T15:00:00+09:00");
    assert.deepEqual(updatedDoc.data.tags, ["GitHubActions", "Qiita", "Zenn"]);
    assert.match(updatedDoc.content, /更新後の本文です。/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("syncZennToQiita preserves changes to leading Markdown indentation", () => {
  const dir = makeTempRepo();
  try {
    const slug = "leading-indentation";
    const source = path.join(dir, "articles", `${slug}.md`);
    const target = path.join(dir, "public", `${slug}.md`);
    const write = (title, body) => fs.writeFileSync(
      source,
      matter.stringify(body, { title, published: true, topics: ["test"] })
    );

    write("Original", "\nCode\n");
    syncZennToQiita({ rootDir: dir });
    write("Updated", "\n    Code\n");
    syncZennToQiita({ rootDir: dir });
    const updated = matter(fs.readFileSync(target, "utf8"));
    assert.equal(updated.data.title, "Updated");
    assert.equal(updated.content, "\n    Code\n");

    write("Updated", "\nCode\n");
    assert.deepEqual(syncZennToQiita({ rootDir: dir }).updated, [slug]);
    assert.equal(matter(fs.readFileSync(target, "utf8")).content, "\nCode\n");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("syncZennToQiita respects exclude, qiita: false, and published: false", () => {
  const dir = makeTempRepo();
  try {
    fs.writeFileSync(
      path.join(dir, "articles", "legacy-excluded-slug.md"),
      '---\ntitle: "Excluded"\nemoji: "📝"\ntype: "tech"\ntopics: ["test"]\npublished: true\n---\nbody\n'
    );
    fs.writeFileSync(
      path.join(dir, "articles", "zenn-only-article.md"),
      '---\ntitle: "Zenn Only"\nemoji: "📝"\ntype: "tech"\ntopics: ["test"]\npublished: true\nqiita: false\n---\nbody\n'
    );
    fs.writeFileSync(
      path.join(dir, "articles", "draft-article-slug.md"),
      '---\ntitle: "Draft"\nemoji: "📝"\ntype: "tech"\ntopics: ["test"]\npublished: false\n---\nbody\n'
    );

    const result = syncZennToQiita({ rootDir: dir });
    assert.deepEqual(result.created, []);
    assert.deepEqual(result.updated, []);
    assert.equal(result.skipped.length, 3);
    assert.equal(fs.readdirSync(path.join(dir, "public")).length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("validateRepository detects invalid Zenn slug and duplicate Qiita id", () => {
  const dir = makeTempRepo();
  try {
    fs.writeFileSync(
      path.join(dir, "articles", "short.md"),
      '---\ntitle: "Too Short Slug"\nemoji: "📝"\ntype: "tech"\ntopics: ["test"]\npublished: false\n---\nbody\n'
    );
    fs.writeFileSync(
      path.join(dir, "public", "a.md"),
      '---\ntitle: "A"\ntags: ["a"]\nid: "aaaaaaaaaaaaaaaaaaaa"\n---\nbody\n'
    );
    fs.writeFileSync(
      path.join(dir, "public", "b.md"),
      '---\ntitle: "B"\ntags: ["b"]\nid: "aaaaaaaaaaaaaaaaaaaa"\n---\nbody\n'
    );

    const { errors } = validateRepository(dir);
    assert.ok(errors.some((e) => e.includes("Zenn slug must be 12-50")));
    assert.ok(errors.some((e) => e.includes("duplicate Qiita id")));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("syncZennToQiita omits defaultOrganization when qiita_private is true", () => {
  const dir = makeTempRepo();
  try {
    const slug = "private-qiita-article-slug";
    fs.writeFileSync(
      path.join(dir, "articles", `${slug}.md`),
      '---\ntitle: "Private Article"\nemoji: "🔒"\ntype: "tech"\ntopics: ["test"]\npublished: true\nqiita_private: true\n---\nbody\n'
    );

    const result = syncZennToQiita({ rootDir: dir });
    assert.deepEqual(result.created, [slug]);

    const doc = matter(
      fs.readFileSync(path.join(dir, "public", `${slug}.md`), "utf8")
    );
    assert.equal(doc.data.private, true);
    assert.equal(doc.data.organization_url_name, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("syncZennToQiita filters to specified slugs when provided", () => {
  const dir = makeTempRepo();
  try {
    fs.writeFileSync(
      path.join(dir, "articles", "target-article-slug.md"),
      '---\ntitle: "Target"\nemoji: "📝"\ntype: "tech"\ntopics: ["test"]\npublished: true\n---\nbody\n'
    );
    fs.writeFileSync(
      path.join(dir, "articles", "other-article-slug.md"),
      '---\ntitle: "Other"\nemoji: "📝"\ntype: "tech"\ntopics: ["test"]\npublished: true\n---\nbody\n'
    );

    const result = syncZennToQiita({
      rootDir: dir,
      slugs: ["target-article-slug"],
    });
    assert.deepEqual(result.created, ["target-article-slug"]);
    assert.deepEqual(fs.readdirSync(path.join(dir, "public")), [
      "target-article-slug.md",
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
