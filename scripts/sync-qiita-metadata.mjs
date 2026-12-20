import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";

export async function syncQiitaMetadata({
  rootDir = process.cwd(),
  token = process.env.QIITA_TOKEN,
  fetchItems = fetch,
} = {}) {
  if (!token) {
    throw new Error("Set QIITA_TOKEN with read_qiita access before syncing.");
  }

  const publicDir = path.join(rootDir, "public");
  const tracked = new Map();
  for (const file of fs.readdirSync(publicDir, { withFileTypes: true })) {
    if (!file.isFile() || !file.name.endsWith(".md")) continue;
    const { data } = matter(fs.readFileSync(path.join(publicDir, file.name), "utf8"));
    if (data.id && data.private !== true) {
      tracked.set(String(data.id), `public/${file.name}`);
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
      const file = tracked.get(item.id);
      if (!file || item.private !== false) continue;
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
      entries.set(file, {
        id: item.id,
        tags: item.tags.map(({ name }) => name),
        advent_calendar_items: calendarItems,
      });
    }
    if (items.length < perPage || entries.size === tracked.size) break;
  }

  const metadata = Object.fromEntries([...entries.keys()].sort().map(
    (file) => [file, entries.get(file)]
  ));
  fs.writeFileSync(
    path.join(rootDir, "qiita-browser-metadata.json"),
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
