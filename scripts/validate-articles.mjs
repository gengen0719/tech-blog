import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";
import { syncZennToQiita } from "./sync-zenn-to-qiita.mjs";

const ZENN_SLUG_RE = /^[a-z0-9_-]{12,50}$/;

export function validateRepository(rootDir = process.cwd()) {
  const errors = [];

  const articlesDir = path.join(rootDir, "articles");
  if (fs.existsSync(articlesDir)) {
    const zennFiles = fs
      .readdirSync(articlesDir)
      .filter((f) => f.endsWith(".md"))
      .sort();

    for (const file of zennFiles) {
      const slug = file.replace(/\.md$/, "");
      if (!ZENN_SLUG_RE.test(slug)) {
        errors.push(
          `articles/${file}: Zenn slug must be 12-50 characters of [a-z0-9_-]`
        );
      }

      let parsed;
      try {
        parsed = matter(fs.readFileSync(path.join(articlesDir, file), "utf8"));
      } catch (err) {
        errors.push(`articles/${file}: failed to parse frontmatter (${err.message})`);
        continue;
      }

      const { data } = parsed;
      if (typeof data.title !== "string" || data.title.trim().length === 0) {
        errors.push(`articles/${file}: title must be a non-empty string`);
      }
      if (typeof data.emoji !== "string" || data.emoji.trim().length === 0) {
        errors.push(`articles/${file}: emoji must be a non-empty string`);
      }
      if (data.type !== "tech" && data.type !== "idea") {
        errors.push(`articles/${file}: type must be "tech" or "idea"`);
      }
      if (
        !Array.isArray(data.topics) ||
        data.topics.length === 0 ||
        data.topics.length > 5 ||
        data.topics.some((t) => typeof t !== "string" || t.trim().length === 0)
      ) {
        errors.push(`articles/${file}: topics must be an array of 1-5 non-empty strings`);
      }
      if (typeof data.published !== "boolean") {
        errors.push(`articles/${file}: published must be a boolean`);
      }
    }
  }

  const publicDir = path.join(rootDir, "public");
  if (fs.existsSync(publicDir)) {
    const qiitaFiles = fs
      .readdirSync(publicDir)
      .filter((f) => f.endsWith(".md"))
      .sort();

    const seenIds = new Map();
    for (const file of qiitaFiles) {
      let parsed;
      try {
        parsed = matter(fs.readFileSync(path.join(publicDir, file), "utf8"));
      } catch (err) {
        errors.push(`public/${file}: failed to parse frontmatter (${err.message})`);
        continue;
      }

      const { data } = parsed;
      if (typeof data.title !== "string" || data.title.trim().length === 0) {
        errors.push(`public/${file}: title must be a non-empty string`);
      }
      if (
        !Array.isArray(data.tags) ||
        data.tags.length === 0 ||
        data.tags.length > 5 ||
        data.tags.some((t) => typeof t !== "string" || t.trim().length === 0)
      ) {
        errors.push(`public/${file}: tags must be an array of 1-5 non-empty strings`);
      }
      if (data.id !== null && data.id !== undefined && data.id !== "") {
        const id = String(data.id);
        if (seenIds.has(id)) {
          errors.push(
            `public/${file}: duplicate Qiita id "${id}" (also in public/${seenIds.get(id)})`
          );
        } else {
          seenIds.set(id, file);
        }
      }
      if (data.private !== undefined && typeof data.private !== "boolean") {
        errors.push(`public/${file}: private must be a boolean`);
      }
      if (data.private === true && data.organization_url_name) {
        errors.push(
          `public/${file}: private: true cannot be combined with organization_url_name`
        );
      }
      if (
        data.ignorePublish !== undefined &&
        typeof data.ignorePublish !== "boolean"
      ) {
        errors.push(`public/${file}: ignorePublish must be a boolean`);
      }
    }
  }

  const syncSummary = syncZennToQiita({ rootDir, dryRun: true });
  errors.push(...syncSummary.errors);

  return { errors, syncSummary };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const { errors } = validateRepository(process.cwd());
  if (errors.length > 0) {
    for (const err of errors) {
      console.error(`Validation error: ${err}`);
    }
    process.exit(1);
  }
  console.log("All articles passed validation.");
}
