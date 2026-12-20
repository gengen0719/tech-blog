import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";

const metadataFilename = "qiita-browser-metadata.json";

export function readQiitaMetadata(rootDir) {
  const file = path.join(rootDir, metadataFilename);
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
}

function isNewer(timestamp, baseline) {
  return typeof timestamp === "string" &&
    Date.parse(timestamp) > (Date.parse(baseline) || 0);
}

export function applyQiitaMetadata(data, metadata, existingTags = data.tags) {
  if (!data.id || data.private === true || String(data.id) !== metadata?.id) {
    return data;
  }
  return {
    ...data,
    tags: metadata.observed_updated_at && isNewer(data.updated_at, metadata.observed_updated_at)
      ? existingTags
      : metadata.tags,
    updated_at: isNewer(metadata.publish_base_updated_at, data.updated_at)
      ? metadata.publish_base_updated_at
      : data.updated_at,
  };
}

export function serializeQiitaArticle(content, data) {
  const serialized = matter.stringify({ content, data });
  return content.endsWith("\n") ? serialized : serialized.slice(0, -1);
}

function hasSamePublishContent(local, item) {
  const campaign = item.posting_campaign_uuid ?? null;
  return local.content === item.body &&
    local.data.title === item.title &&
    Boolean(local.data.private) === item.private &&
    (local.data.organization_url_name ?? null) === (item.organization_url_name ?? null) &&
    Boolean(local.data.slide) === Boolean(item.slide) &&
    (local.data.posting_campaign_uuid ?? null) === campaign &&
    Boolean(local.data.agreed_posting_campaign_term) === (campaign !== null);
}

export function prepareQiitaArticles(rootDir, metadata) {
  const publicDir = path.join(rootDir, "public");
  for (const [file, entry] of Object.entries(metadata)) {
    const filename = path.basename(file);
    if (file !== `public/${filename}` || !filename.endsWith(".md")) continue;
    const target = path.join(publicDir, filename);
    if (!fs.existsSync(target)) continue;
    const { data, content } = matter(fs.readFileSync(target, "utf8"));
    if (data.ignorePublish === true) continue;
    const next = applyQiitaMetadata(data, entry);
    if (JSON.stringify(next.tags) !== JSON.stringify(data.tags) ||
        next.updated_at !== data.updated_at) {
      fs.writeFileSync(target, serializeQiitaArticle(content, next), "utf8");
    }
  }
}

export async function syncQiitaMetadata({
  rootDir = process.cwd(),
  token = process.env.QIITA_TOKEN,
  fetchItems = fetch,
} = {}) {
  if (!token) {
    throw new Error("Set QIITA_TOKEN with read_qiita access before syncing.");
  }

  const publicDir = path.join(rootDir, "public");
  const previous = readQiitaMetadata(rootDir);
  const tracked = new Map();
  for (const file of fs.readdirSync(publicDir, { withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith(".md")) continue;
    const local = matter(fs.readFileSync(path.join(publicDir, file.name), "utf8"));
    if (local.data.id && local.data.private !== true) {
      tracked.set(String(local.data.id), { file: `public/${file.name}`, local });
    }
  }

  const entries = new Map();
  const perPage = 100;
  for (let page = 1; tracked.size > 0 && page <= 100; page += 1) {
    const url = `https://qiita.com/api/v2/authenticated_user/items?page=${page}&per_page=${perPage}`;
    const response = await fetchItems(url, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      redirect: "error",
    });
    if (!response.ok) {
      throw new Error(`Qiita API returned HTTP ${response.status} (page ${page}).`);
    }

    const items = await response.json();
    for (const item of items) {
      const trackedItem = tracked.get(item.id);
      if (!trackedItem || item.private !== false) continue;
      const { file, local } = trackedItem;
      if (!Array.isArray(item.advent_calendar_items) && item.advent_calendar_items !== null) {
        throw new Error(`Missing or invalid Qiita Advent Calendar metadata for ${file}.`);
      }

      const calendarItems = (item.advent_calendar_items ?? []).map(
        ({ year, url_name, series, day }) => ({ year, url_name, series, day })
      );
      calendarItems.sort((a, b) =>
        a.year - b.year ||
        a.url_name.localeCompare(b.url_name, "en") ||
        a.series - b.series ||
        a.day - b.day
      );
      const entry = {
        id: item.id,
        tags: item.tags.map(({ name }) => name),
        advent_calendar_items: calendarItems,
      };
      const prior = previous[file]?.id === item.id ? previous[file] : {};
      const priorBaseline = prior.publish_base_updated_at;
      const changed = JSON.stringify(entry.tags) !== JSON.stringify(prior.tags) ||
        JSON.stringify(calendarItems) !== JSON.stringify(prior.advent_calendar_items);

      const observed = changed ? item.updated_at : prior.observed_updated_at;
      if (isNewer(observed)) entry.observed_updated_at = observed;
      if (priorBaseline) entry.publish_base_updated_at = priorBaseline;
      if (changed &&
          isNewer(item.updated_at, local.data.updated_at) &&
          isNewer(item.updated_at, priorBaseline) &&
          hasSamePublishContent(local, item)) {
        entry.publish_base_updated_at = item.updated_at;
      }
      entries.set(file, entry);
    }
    if (items.length < perPage || entries.size === tracked.size) break;
  }

  const metadata = Object.fromEntries([...entries.keys()].sort((a, b) => a.localeCompare(b, "en")).map(
    (file) => [file, entries.get(file)]
  ));
  fs.writeFileSync(
    path.join(rootDir, metadataFilename),
    `${JSON.stringify(metadata, null, 2)}\n`,
    "utf8"
  );
  return entries.size;
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  try {
    const count = await syncQiitaMetadata();
    console.log(`Synced browser metadata for ${count} public Qiita articles.`);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
