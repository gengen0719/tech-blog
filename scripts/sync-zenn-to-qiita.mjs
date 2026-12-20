import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";
import {
  applyQiitaMetadata,
  prepareQiitaArticles,
  readQiitaMetadata,
  serializeQiitaArticle,
} from "./sync-qiita-metadata.mjs";

const DEFAULT_CONFIG = {
  defaultOrganization: null,
  repository: "",
  defaultBranch: "main",
  exclude: [],
};

export function loadConfig(rootDir) {
  const configPath = path.join(rootDir, "crosspost.config.json");
  if (!fs.existsSync(configPath)) {
    return { ...DEFAULT_CONFIG };
  }
  const raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    exclude: Array.isArray(raw.exclude) ? raw.exclude : [],
  };
}

export function convertZennBodyToQiita(body, options = {}) {
  const { repository = "", defaultBranch = "main" } = options;
  const rawImageBase = repository
    ? `https://raw.githubusercontent.com/${repository}/${defaultBranch}`
    : "";

  const lines = body.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  const containerStack = [];
  let activeFence = null;

  for (const line of lines) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const fenceToken = fenceMatch[1];
      if (!activeFence) {
        activeFence = { char: fenceToken[0], length: fenceToken.length };
      } else if (
        fenceToken[0] === activeFence.char &&
        fenceToken.length >= activeFence.length &&
        /^\s*(`{3,}|~{3,})\s*$/.test(line)
      ) {
        activeFence = null;
      }
      out.push(line);
      continue;
    }

    if (activeFence) {
      out.push(line);
      continue;
    }

    const messageAlertMatch = line.match(/^:::message\s+alert\s*$/);
    if (messageAlertMatch) {
      containerStack.push("note");
      out.push(":::note alert");
      continue;
    }

    const messageMatch = line.match(/^:::message\s*$/);
    if (messageMatch) {
      containerStack.push("note");
      out.push(":::note info");
      continue;
    }

    if (line === ":::details" || line.startsWith(":::details ")) {
      const summary = line.slice(":::details".length).trim() || "詳細";
      containerStack.push("details");
      out.push(`<details><summary>${summary}</summary>`, "");
      continue;
    }

    if (/^:::\s*$/.test(line) && containerStack.length > 0) {
      const current = containerStack.pop();
      if (current === "details") {
        out.push("", "</details>");
      } else {
        out.push(":::");
      }
      continue;
    }

    let transformed = line.replace(
      /^@\[card\]\((https?:\/\/[^\s)]+)\)\s*$/,
      "$1"
    );

    if (rawImageBase) {
      transformed = transformed.replace(
        /!\[([^\]]*)\]\((\/images\/[^\s)]+)(?:\s+=\d*x\d*)?\)/g,
        `![$1](${rawImageBase}$2)`
      );
    }

    out.push(transformed);
  }

  return out.join("\n");
}

function normalizeTags(rawTags) {
  if (!Array.isArray(rawTags)) return [];
  return rawTags
    .map((tag) => String(tag).trim())
    .filter(Boolean)
    .slice(0, 5);
}

function tagsEqual(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
    return false;
  }
  return a.every((val, idx) => val === b[idx]);
}

function normalizeQiitaBody(body) {
  return `\n${body.replace(/^\n+/, "").trimEnd()}\n`;
}

export function buildQiitaDocument(zennFile, existingQiitaFile, config, metadata) {
  const { data: zennData, content: zennBody } = zennFile;
  const existing = existingQiitaFile?.data ?? null;

  const tags = normalizeTags(
    Array.isArray(zennData.qiita_tags) && zennData.qiita_tags.length > 0
      ? zennData.qiita_tags
      : zennData.topics
  );

  const isPrivate =
    typeof zennData.qiita_private === "boolean"
      ? zennData.qiita_private
      : (existing?.private ?? false);

  const organizationUrlName =
    zennData.qiita_organization !== undefined
      ? zennData.qiita_organization
      : isPrivate
        ? null
        : existing
          ? (existing.organization_url_name ?? null)
          : (config.defaultOrganization ?? null);

  const frontmatter = applyQiitaMetadata({
    title: String(zennData.title ?? "").trim(),
    tags,
    private: isPrivate,
    updated_at: existing?.updated_at ?? "",
    id: existing?.id ?? null,
    organization_url_name: organizationUrlName,
    slide: existing?.slide ?? false,
    ignorePublish: false,
    posting_campaign_uuid: existing?.posting_campaign_uuid ?? null,
    agreed_posting_campaign_term:
      existing?.agreed_posting_campaign_term ?? false,
  }, metadata, existing?.tags);

  const convertedBody = convertZennBodyToQiita(zennBody, config);
  const normalizedBody = normalizeQiitaBody(convertedBody);
  const existingBody = existingQiitaFile?.content;
  const content = existingBody !== undefined && normalizeQiitaBody(existingBody) === normalizedBody
    ? existingBody
    : normalizedBody;

  return {
    data: frontmatter,
    content,
    serialized: serializeQiitaArticle(content, frontmatter),
  };
}

function isSameQiitaContent(existing, next) {
  if (!existing) return false;
  return (
    existing.data.title === next.data.title &&
    tagsEqual(existing.data.tags, next.data.tags) &&
    (existing.data.updated_at ?? "") === next.data.updated_at &&
    Boolean(existing.data.private) === Boolean(next.data.private) &&
    (existing.data.organization_url_name ?? null) ===
      (next.data.organization_url_name ?? null) &&
    Boolean(existing.data.slide) === Boolean(next.data.slide) &&
    Boolean(existing.data.ignorePublish ?? false) ===
      Boolean(next.data.ignorePublish) &&
    existing.content === next.content
  );
}

export function syncZennToQiita({
  rootDir = process.cwd(),
  dryRun = false,
  slugs = null,
  preparePublish = false,
} = {}) {
  const config = loadConfig(rootDir);
  const metadata = readQiitaMetadata(rootDir);
  const excludeSet = new Set(config.exclude);
  const slugFilter =
    Array.isArray(slugs) && slugs.length > 0 ? new Set(slugs) : null;
  const articlesDir = path.join(rootDir, "articles");
  const publicDir = path.join(rootDir, "public");

  if (!fs.existsSync(articlesDir)) {
    if (preparePublish && !dryRun) prepareQiitaArticles(rootDir, metadata);
    return { created: [], updated: [], skipped: [], errors: [] };
  }
  if (!dryRun && !fs.existsSync(publicDir)) {
    fs.mkdirSync(publicDir, { recursive: true });
  }

  const files = fs
    .readdirSync(articlesDir)
    .filter((file) => file.endsWith(".md"))
    .filter((file) => !slugFilter || slugFilter.has(file.replace(/\.md$/, "")))
    .sort();

  const result = { created: [], updated: [], skipped: [], errors: [] };

  for (const file of files) {
    const slug = file.replace(/\.md$/, "");
    const zennPath = path.join(articlesDir, file);
    const qiitaPath = path.join(publicDir, file);

    if (excludeSet.has(slug)) {
      result.skipped.push({ slug, reason: "excluded in crosspost.config.json" });
      continue;
    }

    const zennParsed = matter(fs.readFileSync(zennPath, "utf8"));
    if (zennParsed.data.qiita === false) {
      result.skipped.push({ slug, reason: "qiita: false" });
      continue;
    }

    const existingQiita = fs.existsSync(qiitaPath)
      ? matter(fs.readFileSync(qiitaPath, "utf8"))
      : null;

    if (zennParsed.data.published !== true) {
      if (
        existingQiita &&
        !existingQiita.data.id &&
        existingQiita.data.ignorePublish !== true
      ) {
        const updatedData = { ...existingQiita.data, ignorePublish: true };
        if (!dryRun) {
          fs.writeFileSync(
            qiitaPath,
            matter.stringify(existingQiita.content, updatedData),
            "utf8"
          );
        }
        result.updated.push(slug);
      } else {
        result.skipped.push({ slug, reason: "published is not true" });
      }
      continue;
    }

    const nextDoc = buildQiitaDocument(zennParsed, existingQiita, config, metadata[`public/${file}`]);

    if (!nextDoc.data.title) {
      result.errors.push(`articles/${file}: missing title`);
      continue;
    }
    if (nextDoc.data.tags.length === 0) {
      result.errors.push(`articles/${file}: at least 1 topic/tag is required`);
      continue;
    }

    if (isSameQiitaContent(existingQiita, nextDoc)) {
      result.skipped.push({ slug, reason: "unchanged" });
      continue;
    }

    if (!dryRun) {
      fs.writeFileSync(qiitaPath, nextDoc.serialized, "utf8");
    }

    if (existingQiita) {
      result.updated.push(slug);
    } else {
      result.created.push(slug);
    }
  }

  if (preparePublish && !dryRun && result.errors.length === 0) {
    prepareQiitaArticles(rootDir, metadata);
  }
  return result;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const dryRun =
    process.argv.includes("--dry-run") || process.argv.includes("--check");
  const slugs = [];
  for (let i = 2; i < process.argv.length; i += 1) {
    if (process.argv[i] === "--slug" && process.argv[i + 1]) {
      slugs.push(process.argv[i + 1]);
      i += 1;
    }
  }
  const summary = syncZennToQiita({
    rootDir: process.cwd(),
    dryRun,
    slugs: slugs.length > 0 ? slugs : null,
    preparePublish: process.argv.includes("--prepare-publish"),
  });

  for (const slug of summary.created) {
    console.log(`${dryRun ? "[dry-run] Would create" : "Created"}: public/${slug}.md`);
  }
  for (const slug of summary.updated) {
    console.log(`${dryRun ? "[dry-run] Would update" : "Updated"}: public/${slug}.md`);
  }
  if (summary.errors.length > 0) {
    for (const err of summary.errors) {
      console.error(`Error: ${err}`);
    }
    process.exit(1);
  }
}
