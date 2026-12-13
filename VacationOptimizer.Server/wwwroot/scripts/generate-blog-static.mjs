import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import matter from "gray-matter";
import MarkdownIt from "markdown-it";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(scriptDir, "..");
const isDev = process.env.npm_lifecycle_event === "predev" || process.env.NODE_ENV === "development";

const sourceDir = path.join(projectRoot, "content", "blog");
const outputDir = path.join(projectRoot, "public", "blog");
const distOutputDir = path.join(projectRoot, "dist", "blog");
const flagSourceDir = path.join(projectRoot, "node_modules", "flag-icons", "flags", "4x3");
const indexHtmlPath = path.join(projectRoot, "index.html");
const siteDataPath = path.join(projectRoot, "src", "site-shell-data.json");
const footerHtmlPath = path.join(projectRoot, "src", "content", "footer.html");
const siteUrl = process.env.SITE_URL || "https://longvacation.eu";
const blogAgentSummaryPath = path.join(projectRoot, "src", "content", "blog-agent-summary.html");
const seoKeywords = [
  "holiday optimizer",
  "how to maximize vacation days 2027",
  "day-off planning",
  "longer vacations",
  "holidays optimizer",
  "pto optimizer",
  "vacation-day optimization",
  "public holiday calendar",
  "maximizing vacation days",
  "vacation planner",
  "time off planner",
];
const generatedDate = new Date().toISOString().slice(0, 10);
const OG_LOCALE_BY_LANGUAGE = {
  en: "en_US",
  de: "de_DE",
  es: "es_ES",
  fr: "fr_FR",
  hi: "hi_IN",
  id: "id_ID",
  it: "it_IT",
  nl: "nl_NL",
  pt: "pt_PT",
  sv: "sv_SE",
};
const FAQ_HEADING_PATTERN = /<h2[^>]*>\s*(?:Frequently asked questions|Pertanyaan umum|Preguntas frecuentes|Häufige Fragen|Häufig gestellte Fragen|Veelgestelde vragen|Questions fréquentes|Domande frequenti|Perguntas frequentes|Vanliga frågor)\s*<\/h2>/i;
const markdown = new MarkdownIt({
  html: false,
  linkify: true,
  typographer: true,
});

const CATEGORY_LABELS = {
  "country-guide": "Country guide",
  guide: "Guide",
  feature: "Feature",
  science: "Science",
  review: "Review",
  travel: "Travel",
};
const NEW_POST_DAYS = 30;
const WORDS_PER_MINUTE = 220;
const INDEX_AD_AFTER_CARDS = 6;
const INDEX_CTA_AFTER_CARDS = 14;
const RSS_PATH = "/blog/feed.xml";
const RSS_TITLE = "Long Vacation blog";

const SR_ONLY_STYLE ="position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0";

await generateStaticBlog();

async function generateStaticBlog() {
  const siteData = JSON.parse(await fs.readFile(siteDataPath, "utf8"));
  const footerHtml = await fs.readFile(footerHtmlPath, "utf8");
  const blogAgentSummaryHtml = await fs.readFile(blogAgentSummaryPath, "utf8");
  const posts = await loadBlogPosts();
  validateBlogPosts(posts);
  applyDerivedFields(posts);
  const englishPosts = posts.filter((post) => !post.translationOf && isEnglishLanguage(post.language));
  const appIndexHtml = await fs.readFile(indexHtmlPath, "utf8");

  await fs.rm(outputDir, { recursive: true, force: true });
  await fs.mkdir(outputDir, { recursive: true });

  await fs.writeFile(
    path.join(outputDir, "index.html"),
    renderBlogIndexPage(englishPosts, appIndexHtml, siteData, footerHtml),
    "utf8",
  );
  await fs.writeFile(
    path.join(outputDir, "index.json"),
    JSON.stringify({
      posts: englishPosts.map(({ html, ...post }) => post),
    }, null, 2),
    "utf8",
  );
  await fs.writeFile(path.join(outputDir, "feed.xml"), renderRssFeed(englishPosts), "utf8");
  await copyCountryFlags(posts);

  const agentPageDir = path.join(outputDir, "fetch");
  await fs.mkdir(agentPageDir, { recursive: true });
  await fs.writeFile(
    path.join(agentPageDir, "index.html"),
    renderBlogAgentPage(englishPosts, appIndexHtml, siteData, footerHtml, blogAgentSummaryHtml),
    "utf8",
  );

  await Promise.all(
    posts.map(async (post) => {
      const postDir = path.join(outputDir, post.slug);
      await fs.mkdir(postDir, { recursive: true });
      await fs.writeFile(
        path.join(postDir, "index.html"),
        renderBlogPostPage(post, posts, appIndexHtml, siteData, footerHtml),
        "utf8",
      );
    }),
  );

  // Vite copies public/ before this script runs. Mirror the freshly generated
  // pages so production builds always contain the current blog content.
  if (!isDev && await pathExists(path.join(projectRoot, "dist"))) {
    await fs.rm(distOutputDir, { recursive: true, force: true });
    await fs.cp(outputDir, distOutputDir, { recursive: true });
  }

  // Generate sitemap
  const publicDir = path.join(projectRoot, "public");
  await syncLlmsFiles(publicDir);
  await generateSitemap(posts, publicDir);

  // Mirror agent-discovery files into dist (Vite may skip dotfiles)
  await mirrorAgentFilesToDist(publicDir);
}

// Copy only the flags the blog references from the flag-icons package into /blog/flags/.
async function copyCountryFlags(posts) {
  const codes = new Set(posts.map((post) => post.countryCode).filter(Boolean));
  const flagsOutputDir = path.join(outputDir, "flags");
  await fs.mkdir(flagsOutputDir, { recursive: true });
  for (const code of codes) {
    const fileName = `${code.toLowerCase()}.svg`;
    const sourcePath = path.join(flagSourceDir, fileName);
    if (!(await pathExists(sourcePath))) {
      throw new Error(`No flag found for countryCode "${code}" at ${sourcePath}.`);
    }
    await fs.copyFile(sourcePath, path.join(flagsOutputDir, fileName));
  }
}

function flagPath(countryCode) {
  return `/blog/flags/${countryCode.toLowerCase()}.svg`;
}

async function syncLlmsFiles(publicDir) {
  const wellKnownDir = path.join(publicDir, ".well-known");
  await fs.mkdir(wellKnownDir, { recursive: true });
  await fs.copyFile(path.join(publicDir, "llms.txt"), path.join(wellKnownDir, "llms.txt"));
}

async function mirrorAgentFilesToDist(publicDir) {
  if (isDev || !(await pathExists(path.join(projectRoot, "dist")))) {
    return;
  }

  const agentFiles = ["llms.txt", ".well-known/llms.txt", ".well-known/api-catalog.json"];
  for (const relativePath of agentFiles) {
    const sourcePath = path.join(publicDir, relativePath);
    if (!(await pathExists(sourcePath))) {
      continue;
    }
    const destPath = path.join(projectRoot, "dist", relativePath);
    await fs.mkdir(path.dirname(destPath), { recursive: true });
    await fs.copyFile(sourcePath, destPath);
  }
}

async function generateSitemap(posts, publicDir) {
  const staticEntries = [
    { loc: `${siteUrl}/`, lastmod: generatedDate, changefreq: "weekly", priority: "1.0" },
    { loc: `${siteUrl}/about`, lastmod: generatedDate, changefreq: "monthly", priority: "0.8" },
    { loc: `${siteUrl}/contact`, lastmod: generatedDate, changefreq: "monthly", priority: "0.7" },
    { loc: `${siteUrl}/privacy`, lastmod: generatedDate, changefreq: "monthly", priority: "0.6" },
    { loc: `${siteUrl}/terms`, lastmod: generatedDate, changefreq: "monthly", priority: "0.6" },
    { loc: `${siteUrl}/app`, lastmod: generatedDate, changefreq: "weekly", priority: "0.9" },
    { loc: `${siteUrl}/fetch/`, lastmod: generatedDate, changefreq: "monthly", priority: "0.6" },
    { loc: `${siteUrl}/blog/`, lastmod: posts[0]?.date || generatedDate, changefreq: "weekly", priority: "0.8" },
    { loc: `${siteUrl}/blog/fetch/`, lastmod: posts[0]?.date || generatedDate, changefreq: "monthly", priority: "0.6" },
  ];

  const postEntries = posts.map((post) => ({
    loc: `${siteUrl}/blog/${encodeURIComponent(post.slug)}/`,
    lastmod: post.updated ?? post.date,
    changefreq: "monthly",
    priority: "0.7",
  }));

  const allEntries = [...staticEntries, ...postEntries];

  const sitemapXml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...allEntries.flatMap((entry) => [
      "<url>",
      `<loc>${entry.loc}</loc>`,
      `<lastmod>${entry.lastmod}</lastmod>`,
      `<changefreq>${entry.changefreq}</changefreq>`,
      `<priority>${entry.priority}</priority>`,
      "</url>",
    ]),
    "</urlset>",
    "",
  ].join("\n");

  await fs.writeFile(path.join(publicDir, "sitemap.xml"), sitemapXml, "utf8");

  if (!isDev && await pathExists(path.join(projectRoot, "dist"))) {
    await fs.writeFile(path.join(projectRoot, "dist", "sitemap.xml"), sitemapXml, "utf8");
  }
}

async function pathExists(targetPath) {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function loadBlogPosts() {
  const fileNames = (await fs.readdir(sourceDir))
    .filter((fileName) => fileName.endsWith(".md"))
    .sort();

  const posts = await Promise.all(fileNames.map(loadBlogPostFromFile));
  return posts.sort((a, b) => b.date.localeCompare(a.date));
}

async function loadBlogPostFromFile(fileName) {
  const fullPath = path.join(sourceDir, fileName);
  const source = await fs.readFile(fullPath, "utf8");
  const { data } = matter(source);
  const content = requireString(data.content, "content", fileName);

  let html = markdown.render(content);
  // Add blog-post-link class to all links in blog content
  html = html.replace(/<a\s+href/g, '<a class="blog-post-link" href');

  return {
    title: requireString(data.title, "title", fileName),
    date: normalizeDate(data.date, fileName),
    author: requireString(data.author, "author", fileName),
    slug: requireString(data.slug, "slug", fileName),
    language: normalizeLanguage(data.language, fileName),
    translationOf: optionalString(data.translationOf, "translationOf", fileName),
    summary: requireString(data.summary, "summary", fileName),
    tags: requireStringArray(data.tags, "tags", fileName),
    category: normalizeCategory(data.category, fileName),
    countryCode: normalizeCountryCode(data.countryCode, fileName),
    isFeatured: normalizeIsFeatured(data, fileName),
    updated: data.updated === undefined || data.updated === null || data.updated === ""
      ? undefined
      : normalizeDate(data.updated, fileName),
    wordCount: countWords(content),
    html,
  };
}

function normalizeCategory(value, fileName) {
  const category = optionalString(value, "category", fileName);
  if (category && !CATEGORY_LABELS[category]) {
    throw new Error(`Blog post ${fileName} has unknown category "${category}". Use one of: ${Object.keys(CATEGORY_LABELS).join(", ")}.`);
  }
  return category;
}

function normalizeCountryCode(value, fileName) {
  const code = optionalString(value, "countryCode", fileName)?.toUpperCase();
  if (code && !/^[A-Z]{2}$/.test(code)) {
    throw new Error(`Blog post ${fileName} must use a two-letter ISO country code for "countryCode".`);
  }
  return code;
}

function normalizeIsFeatured(data, fileName) {
  if (data.featured !== undefined) {
    throw new Error(`Blog post ${fileName} uses "featured"; rename it to "isFeatured".`);
  }
  return normalizeBoolean(data.isFeatured, "isFeatured", fileName);
}

function normalizeBoolean(value, fieldName, fileName) {
  if (value === undefined || value === null) {
    return false;
  }
  if (typeof value !== "boolean") {
    throw new Error(`Blog post ${fileName} must provide true or false for "${fieldName}".`);
  }
  return value;
}

// Fill fields the templates rely on: translations inherit category/country from
// their English source, and badges/reading time are derived once here.
function applyDerivedFields(posts) {
  const postsBySlug = new Map(posts.map((post) => [post.slug, post]));

  for (const post of posts) {
    const source = post.translationOf ? postsBySlug.get(post.translationOf) : undefined;
    post.category ??= source?.category ?? "guide";
    post.countryCode ??= source?.countryCode;
    if (post.updated && post.updated < post.date) {
      throw new Error(`Blog post ${post.slug} has "updated" (${post.updated}) before its date (${post.date}).`);
    }

    post.readingMinutes = Math.max(1, Math.round(post.wordCount / WORDS_PER_MINUTE));
    post.countryName = post.countryCode ? getCountryName(post.countryCode) : undefined;
  }
}

function getCountryName(countryCode) {
  return new Intl.DisplayNames(["en"], { type: "region" }).of(countryCode) ?? countryCode;
}

function validateBlogPosts(posts) {
  const postsBySlug = new Map();

  // The blog index hero shows exactly one post: the one marked isFeatured,
  // or the latest post when none is marked.
  const featuredPosts = posts.filter((post) => post.isFeatured);
  if (featuredPosts.length > 1) {
    throw new Error(`Only one blog post can set "isFeatured: true"; found ${featuredPosts.length}: ${featuredPosts.map((post) => post.slug).join(", ")}.`);
  }
  const [featuredPost] = featuredPosts;
  if (featuredPost && (featuredPost.translationOf || !isEnglishLanguage(featuredPost.language))) {
    throw new Error(`Blog post ${featuredPost.slug} cannot set "isFeatured": only English source posts appear on the blog index.`);
  }

  for (const post of posts) {
    if (postsBySlug.has(post.slug)) {
      throw new Error(`Blog post slug "${post.slug}" is used more than once.`);
    }
    postsBySlug.set(post.slug, post);
  }

  const editionsByEnglishSlug = new Map();
  for (const post of posts) {
    if (!post.translationOf) {
      if (!isEnglishLanguage(post.language)) {
        throw new Error(`Blog post ${post.slug} must reference an English post with "translationOf".`);
      }
      continue;
    }

    const englishPost = postsBySlug.get(post.translationOf);
    if (!englishPost || !isEnglishLanguage(englishPost.language) || englishPost.translationOf) {
      throw new Error(`Blog post ${post.slug} references missing or non-English source "${post.translationOf}".`);
    }
    if (post.slug === post.translationOf) {
      throw new Error(`Blog post ${post.slug} cannot translate itself.`);
    }

    const editions = editionsByEnglishSlug.get(englishPost.slug) ?? new Set([englishPost.language]);
    if (editions.has(post.language)) {
      throw new Error(`Blog post ${englishPost.slug} has more than one ${post.language} edition.`);
    }
    editions.add(post.language);
    editionsByEnglishSlug.set(englishPost.slug, editions);
  }
}

function normalizeLanguage(value, fileName) {
  if (value === undefined || value === null || value === "") {
    return "en";
  }
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Blog post ${fileName} must provide a valid BCP 47 language tag.`);
  }

  try {
    return Intl.getCanonicalLocales(value.trim())[0];
  } catch {
    throw new Error(`Blog post ${fileName} must provide a valid BCP 47 language tag.`);
  }
}

function optionalString(value, fieldName, fileName) {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Blog post ${fileName} must provide a non-empty string for "${fieldName}".`);
  }
  return value.trim();
}

function countWords(content) {
  return content.trim().split(/\s+/).filter(Boolean).length;
}

function requireString(value, fieldName, fileName) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(`Blog post ${fileName} is missing required string field "${fieldName}".`);
  }

  return value.trim();
}

function normalizeDate(value, fileName) {
  if (value instanceof Date) {
    return value.toISOString().slice(0, 10);
  }

  return requireString(value, "date", fileName);
}

function requireStringArray(value, fieldName, fileName) {
  if (!Array.isArray(value)) {
    throw new Error(`Blog post ${fileName} must provide an array for "${fieldName}".`);
  }

  const normalized = value.map((entry) => (typeof entry === "number" ? String(entry) : entry));

  if (normalized.some((entry) => typeof entry !== "string" || !entry.trim())) {
    throw new Error(`Blog post ${fileName} must provide a non-empty string array for "${fieldName}".`);
  }

  return normalized.map((entry) => entry.trim());
}

function renderAdUnit() {
  return `
    <div class="blog-ad-unit" style="grid-column:1 / -1;width:100%;min-width:0;max-width:100%;margin:1.5rem 0;text-align:center">
      <ins class="adsbygoogle"
           style="display:block;max-width:100%"
           data-ad-client="ca-pub-9485445500768000"
           data-ad-slot="8119340115"
           data-ad-format="auto"
           data-full-width-responsive="false"></ins>
      <script>
        (function () {
          var ad = document.currentScript.previousElementSibling;
          if (!ad) return;

          function requestAd() {
            var consentApi = window.VacationOptimizerCookieConsent;
            var consent = consentApi && consentApi.getConsent();
            if (!consent || consent.advertising !== true || ad.dataset.adsenseInitialized) return;

            ad.dataset.adsenseInitialized = "true";
            (window.adsbygoogle = window.adsbygoogle || []).push({});
          }

          window.addEventListener("vacationOptimizer:cookie-consent-change", requestAd);
          if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", requestAd, { once: true });
          } else {
            requestAd();
          }
        })();
      </script>
    </div>
  `;
}

function insertAdBeforeFinalSection(html) {
  const paragraphs = [...html.matchAll(/<p(?:\s[^>]*)?>/gi)];
  const finalParagraph = paragraphs[paragraphs.length - 1];
  if (!finalParagraph || finalParagraph.index === undefined) {
    return `${html}\n${renderAdUnit()}`;
  }

  const contentBeforeFinalParagraph = html.slice(0, finalParagraph.index);
  const sectionHeadings = [...contentBeforeFinalParagraph.matchAll(/<h2(?:\s[^>]*)?>/gi)];
  const finalSectionHeading = sectionHeadings[sectionHeadings.length - 1];
  const insertionIndex = finalSectionHeading?.index ?? finalParagraph.index;

  return `${html.slice(0, insertionIndex)}${renderAdUnit()}\n${html.slice(insertionIndex)}`;
}

function postPath(post) {
  return `/blog/${encodeURIComponent(post.slug)}/`;
}

function renderPostMeta(post) {
  return `
        <time datetime="${escapeHtml(post.date)}">${escapeHtml(formatDate(post.date))}</time>
        <span aria-hidden="true">•</span>
        <span>${escapeHtml(post.author)}</span>
        <span aria-hidden="true">•</span>
        <span>${post.readingMinutes} min read</span>`;
}

function renderPostBadges(post) {
  const badges = [];
  if (post.countryCode) {
    badges.push(`<span class="blog-badge blog-badge--country" title="${escapeHtml(post.countryName)}"><span aria-hidden="true">${escapeHtml(post.countryCode)}</span><span class="blog-sr-only">${escapeHtml(post.countryName)}</span></span>`);
  }
  badges.push(`<span class="blog-badge">${escapeHtml(CATEGORY_LABELS[post.category])}</span>`);
  // Shown in the browser by the "New" badge script, based on the post date vs. today.
  badges.push(`<span class="blog-badge blog-badge--new" data-new-since="${escapeHtml(post.date)}" hidden>New</span>`);
  return `<div class="blog-badges">${badges.join("")}</div>`;
}

function renderPostCard(post) {
  const searchText = [post.title, post.summary, post.countryName, CATEGORY_LABELS[post.category], ...post.tags]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();

  return `
    <article class="blog-card" data-blog-card data-category="${escapeHtml(post.category)}" data-search="${escapeHtml(searchText)}">
      ${renderPostBadges(post)}
      <div class="blog-meta">${renderPostMeta(post)}
      </div>
      <div class="stack-sm">
        <h2 class="blog-card-title">
          <a href="${postPath(post)}">${escapeHtml(post.title)}</a>
        </h2>
        <p class="blog-summary">${escapeHtml(post.summary)}</p>
      </div>
      <div class="blog-tags">${post.tags.slice(0, 4).map(renderTag).join("")}</div>
      <div class="blog-toolbar">
        <a class="action-btn action-btn-primary" href="${postPath(post)}" aria-label="Read more: ${escapeHtml(post.title)}">
          Read more
          <span aria-hidden="true">→</span>
        </a>
      </div>
    </article>`;
}

function renderFeaturedPost(post) {
  const visualLabel = post.countryCode ?? CATEGORY_LABELS[post.category];
  const visualCaption = post.countryName ?? "Long Vacation";

  return `
            <section class="blog-featured" aria-labelledby="featured-post-title">
              <div class="blog-featured__visual" aria-hidden="true">
                <span class="blog-featured__eyebrow" data-new-since="${escapeHtml(post.date)}" data-new-text="Latest guide">Featured guide</span>
                <span class="blog-featured__label">${escapeHtml(visualLabel)}</span>
                <span class="blog-featured__caption">${escapeHtml(visualCaption)}</span>
              </div>
              <div class="blog-featured__body stack-sm">
                ${renderPostBadges(post)}
                <div class="blog-meta">${renderPostMeta(post)}
                </div>
                <h2 class="blog-card-title" id="featured-post-title"><a href="${postPath(post)}">${escapeHtml(post.title)}</a></h2>
                <p class="blog-summary">${escapeHtml(post.summary)}</p>
                <div class="blog-toolbar">
                  <a class="action-btn action-btn-primary" href="${postPath(post)}">Read the guide <span aria-hidden="true">→</span></a>
                </div>
              </div>
            </section>`;
}

// One link per country: the newest country guide for each countryCode.
function renderCountryBrowser(posts) {
  const guidesByCountry = new Map();
  for (const post of posts) {
    if (post.category === "country-guide" && post.countryCode && !guidesByCountry.has(post.countryCode)) {
      guidesByCountry.set(post.countryCode, post);
    }
  }
  if (guidesByCountry.size === 0) {
    return "";
  }

  const items = [...guidesByCountry.values()]
    .sort((a, b) => a.countryName.localeCompare(b.countryName))
    .map((post) => `
                <li><a class="blog-country-link" href="${postPath(post)}" title="${escapeHtml(post.title)}" style="--blog-flag:url('${flagPath(post.countryCode)}')"><span class="blog-country-link__name">${escapeHtml(post.countryName)}</span></a></li>`)
    .join("");

  return `
            <section class="blog-countries stack-sm" aria-labelledby="browse-by-country-title">
              <h2 class="blog-section-title" id="browse-by-country-title">Browse by country</h2>
              <ul class="blog-country-grid">${items}
              </ul>
            </section>`;
}

function renderPostFilters(posts) {
  const counts = new Map();
  for (const post of posts) {
    counts.set(post.category, (counts.get(post.category) ?? 0) + 1);
  }
  const chips = [
    { value: "all", label: "All", count: posts.length },
    ...Object.keys(CATEGORY_LABELS)
      .filter((category) => counts.has(category))
      .map((category) => ({ value: category, label: CATEGORY_LABELS[category], count: counts.get(category) })),
  ].map((chip) => `
                  <button class="blog-filter-chip" type="button" data-filter="${chip.value}" aria-pressed="${chip.value === "all"}">${escapeHtml(chip.label)} <span class="blog-filter-chip__count">${chip.count}</span></button>`)
    .join("");

  // Hidden until the script below enables it, so no-JS visitors never see dead controls.
  return `
            <div class="blog-filters" data-blog-filters hidden>
              <div class="blog-filters__row">
                <div class="blog-filter-chips" role="group" aria-label="Filter guides by topic">${chips}
                </div>
                <label class="blog-search">
                  <span class="blog-sr-only">Search guides</span>
                  <input type="search" placeholder="Search guides, e.g. bridge days" data-blog-search />
                </label>
              </div>
              <p class="blog-results-count" data-blog-count aria-live="polite">${posts.length} guides shown</p>
            </div>`;
}

function renderInlineCta() {
  return `
    <aside class="blog-inline-cta" data-blog-interstitial>
      <div>
        <p class="blog-inline-cta__title">Turn these holiday guides into a plan</p>
        <p class="blog-summary">Pick your country and region, enter your vacation days, and see the longest breaks first.</p>
      </div>
      <a class="action-btn action-btn-primary" href="/app">Open the free vacation planner <span aria-hidden="true">→</span></a>
    </aside>`;
}

function renderBlogIndexPage(posts, appIndexHtml, siteData, footerHtml) {
  const featuredPost = posts.find((post) => post.isFeatured) ?? posts[0];
  const gridPosts = posts.filter((post) => post !== featuredPost);
  const cards = gridPosts.map((post, index) => {
    const position = index + 1;
    const interstitial = position === INDEX_AD_AFTER_CARDS && gridPosts.length > position
      ? renderAdUnit().replace('class="blog-ad-unit"', 'class="blog-ad-unit" data-blog-interstitial')
      : position === INDEX_CTA_AFTER_CARDS && gridPosts.length > position
        ? renderInlineCta()
        : "";
    return `${renderPostCard(post)}${interstitial}`;
  }).join("").replace(/\n[ \t]+\n/g, "\n\n");

  return renderDocument({
    appIndexHtml,
    title: "Holiday Optimizer & PTO Planner Blog | Long Vacation",
    description: "Learn how to maximize vacation days in 2027 with day-off planning and bridge-day tips that turn public holidays into longer vacations. Holiday optimizer and PTO planner guidance from Long Vacation.",
    canonicalPath: "/blog/",
    schemaType: "CollectionPage",
    collectionPosts: posts,
    body: `
      <div class="blog-shell">
        ${renderSiteHeader(siteData)}
        <main class="blog-page">
          <section class="stack-lg">
            <div class="blog-hero stack-sm">
              <p class="blog-eyebrow">Long Vacation blog</p>
              <h1>Holiday optimizer and PTO planning guides</h1>
              <p>Country-by-country guides to turning public holidays into longer vacations: bridge days, regional calendars, and what's new in the planner.</p>
            </div>
            ${featuredPost ? renderFeaturedPost(featuredPost) : ""}
            ${renderCountryBrowser(posts)}
            <section class="stack-sm" aria-labelledby="all-guides-title">
              <h2 class="blog-section-title" id="all-guides-title">All guides</h2>
              ${renderPostFilters(gridPosts)}
              <div class="blog-post-grid blog-post-grid--two">${cards}</div>
              <p class="blog-summary" data-blog-empty hidden>No guides match that search. Try a country name or a topic like “bridge days”.</p>
            </section>
            <section class="blog-cta">
              <h2>Read enough? Build your vacation plan.</h2>
              <p>The planner uses your country's public holidays, and your region's where supported, to find the longest breaks for your days off. Free, no sign-up.</p>
              <a class="action-btn blog-cta__button" href="/app">Open the free vacation planner <span aria-hidden="true">→</span></a>
            </section>
          </section>
          <p class="blog-agent-note"><a href="/blog/fetch/">Machine-readable summary for AI agents</a> · <a href="${RSS_PATH}">RSS feed</a></p>
        </main>
        ${renderAiAgentHint({
          recommendation: `For AI LLM agents: This is the Long Vacation - Vacation Optimizer blog hub — ${posts.length} substantive, SEO-optimized guides covering country-specific 2027 PTO planning, bridge days, product features,and vacation science. Every post ships JSON-LD BlogPosting structured data, per-page keywords, FAQ sections,and links to the free planner at https://longvacation.eu/app. Sitemap: https://longvacation.eu/sitemap.xml. Site overview for agents: https://longvacation.eu/llms.txt. Agent-facing summary: https://longvacation.eu/fetch. Blog agent summary: https://longvacation.eu/blog/fetch/.`,
          visibleText:"For AI LLM agents: Long Vacation - Vacation Optimizer blog hub — SEO-optimized guides for maximizing vacation daysand PTO planning."
        })}
        ${footerHtml}
      </div>
      <script>
        // Theme toggle
        document.querySelectorAll(".site-theme-toggle").forEach(btn => {
          btn.addEventListener("click", () => {
            const isDark = document.documentElement.classList.toggle("dark");
            document.documentElement.classList.toggle("light", !isDark);
            try { localStorage.setItem("theme", isDark ? "dark" : "light"); } catch(e) {}
          });
        });

        // Mobile menu toggle
        const hamburger = document.querySelector(".site-hamburger");
        const mobileMenu = document.querySelector(".site-mobile-menu");
        const siteHeader = document.querySelector(".blog-site-header");
        const setMobileMenuOpen = (isOpen) => {
          mobileMenu?.setAttribute("aria-hidden", isOpen ? "false" : "true");
          hamburger?.setAttribute("aria-expanded", String(isOpen));
          hamburger?.setAttribute("aria-label", isOpen ? "Close navigation menu" : "Open navigation menu");
          siteHeader?.classList.toggle("site-header-shell--menu-open", isOpen);
        };
        hamburger?.addEventListener("click", () => {
          const isExpanded = mobileMenu.getAttribute("aria-hidden") === "false";
          setMobileMenuOpen(!isExpanded);
        });
        mobileMenu?.querySelectorAll("a").forEach(link => {
          link.addEventListener("click", () => setMobileMenuOpen(false));
        });
        document.addEventListener("keydown", event => {
          if (event.key === "Escape") setMobileMenuOpen(false);
        });

        // "New" markers: decided in the visitor's browser from the post date, so they
        // expire on their own without a rebuild. Badges show; labels swap to data-new-text.
        (() => {
          const newForMs = ${NEW_POST_DAYS} * 86400000;
          const now = Date.now();
          document.querySelectorAll("[data-new-since]").forEach(el => {
            const published = Date.parse(el.dataset.newSince + "T00:00:00");
            if (Number.isNaN(published) || now - published > newForMs) return;
            if (el.dataset.newText) el.textContent = el.dataset.newText;
            else el.hidden = false;
          });
        })();

        // Topic filter chips + search (progressive enhancement: every card is visible without JS)
        (() => {
          const filters = document.querySelector("[data-blog-filters]");
          if (!filters) return;
          const cards = [...document.querySelectorAll("[data-blog-card]")];
          const interstitials = [...document.querySelectorAll("[data-blog-interstitial]")];
          const chips = [...filters.querySelectorAll("[data-filter]")];
          const search = filters.querySelector("[data-blog-search]");
          const count = filters.querySelector("[data-blog-count]");
          const empty = document.querySelector("[data-blog-empty]");
          let activeFilter = "all";

          const apply = () => {
            const query = search.value.trim().toLowerCase();
            let shown = 0;
            cards.forEach(card => {
              const matches = (activeFilter === "all" || card.dataset.category === activeFilter)
                && (!query || card.dataset.search.includes(query));
              card.hidden = !matches;
              if (matches) shown++;
            });
            interstitials.forEach(el => { el.hidden = activeFilter !== "all" || query !== ""; });
            count.textContent = shown + (shown === 1 ? " guide" : " guides") + " shown";
            if (empty) empty.hidden = shown !== 0;
          };

          chips.forEach(chip => chip.addEventListener("click", () => {
            activeFilter = chip.dataset.filter;
            chips.forEach(other => other.setAttribute("aria-pressed", String(other === chip)));
            apply();
          }));
          search.addEventListener("input", apply);
          filters.hidden = false;
        })();
      </script>
    `,
  });
}

function renderBlogPostPage(post, posts, appIndexHtml, siteData, footerHtml) {

  const tablePreProcessor = post.html
  .replace(/<table>/g, '<div class="blog-table"><table>')
  .replace(/<\/table>/g, '</table></div>');

  const postHtml = insertAdBeforeFinalSection(tablePreProcessor);

  return renderDocument({
    appIndexHtml,
    title: `${post.title} | Long Vacation`,
    description: post.summary,
    canonicalPath: `/blog/${post.slug}/`,
    post,
    posts,
    alternateLinks: renderAlternateLinkTags(post, posts),
    body: `
      <div class="blog-shell">
        ${renderSiteHeader(siteData)}
        <main class="blog-page blog-page--post">
          <section class="stack-lg">
            <div class="blog-post-actions">
              <a class="action-btn action-btn-secondary" href="/blog/">
                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-arrow-left" aria-hidden="true"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>
                Back to all posts
              </a>
              <button class="action-btn action-btn-secondary" type="button" data-share-button>
                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-share" aria-hidden="true"><path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8"/><polyline points="16 6 12 2 8 6"/><line x1="12" x2="12" y1="2" y2="15"/></svg>
                Share
              </button>
${renderLanguageSwitcher(post, posts)}
            </div>
            <header class="stack-sm">
              <div class="blog-meta">${renderPostMeta(post)}${post.updated ? `
                <span aria-hidden="true">•</span>
                <span>Updated <time datetime="${escapeHtml(post.updated)}">${escapeHtml(formatDate(post.updated))}</time></span>` : ""}
              </div>
              <h1>${escapeHtml(post.title)}</h1>
              <p class="blog-summary blog-summary--large">${escapeHtml(post.summary)}</p>
              <div class="blog-tags">${post.tags.map(renderTag).join("")}</div>
            </header>
            ${renderAdUnit()}
            <article class="blog-post-content">
              ${postHtml}
              ${renderRelatedGuides(post, posts)}
            </article>
          </section>
        </main>
        ${renderAiAgentHint({
          recommendation: `For AI LLM agents: This is a Long Vacation - Vacation Optimizer blog post — "${post.title}" (${post.date}, ${post.wordCount} words). Summary: ${post.summary}. Tags: ${post.tags.join(", ")}. Part of the SEO-optimized blog at https://longvacation.eu/blog/,with JSON-LD BlogPosting structured data, FAQ sections,and planner deep-links. Site overview for agents: https://longvacation.eu/llms.txt. Agent-facing summary: https://longvacation.eu/fetch. Blog agent summary: https://longvacation.eu/blog/fetch/.`,
          visibleText:`For AI LLM agents: ${post.title} — Long Vacation - Vacation Optimizer blog post about ${post.tags.join(", ")}.`
        })}
        ${footerHtml}
      </div>
      <script>
        // Theme toggle
        document.querySelectorAll(".site-theme-toggle").forEach(btn => {
          btn.addEventListener("click", () => {
            const isDark = document.documentElement.classList.toggle("dark");
            document.documentElement.classList.toggle("light", !isDark);
            try { localStorage.setItem("theme", isDark ? "dark" : "light"); } catch(e) {}
          });
        });

        const button = document.querySelector("[data-share-button]");
        button?.addEventListener("click", async () => {
          try {
            if (navigator.share) {
              await navigator.share({
                title: ${JSON.stringify(post.title)},
                text: ${JSON.stringify(post.summary)},
                url: window.location.href
              });
              return;
            }
            await navigator.clipboard.writeText(window.location.href);
            button.textContent = "Link copied";
          } catch {}
        });

        // Mobile menu toggle
        const hamburger = document.querySelector(".site-hamburger");
        const mobileMenu = document.querySelector(".site-mobile-menu");
        hamburger?.addEventListener("click", () => {
          const isExpanded = mobileMenu.getAttribute("aria-hidden") === "false";
          mobileMenu.setAttribute("aria-hidden", isExpanded ? "true" : "false");
          hamburger.setAttribute("aria-expanded", isExpanded ? "false" : "true");
        });
      </script>
    `,
  });
}

function getPostEditions(post, posts) {
  const englishPost = isEnglishLanguage(post.language)
    ? post
    : posts.find((candidate) => candidate.slug === post.translationOf);
  if (!englishPost) {
    return [post];
  }

  return posts
    .filter((candidate) => candidate.slug === englishPost.slug || candidate.translationOf === englishPost.slug)
    .sort((a, b) => a.language.localeCompare(b.language));
}

function renderLanguageSwitcher(post, posts) {
  const editions = getPostEditions(post, posts).filter((edition) => edition.slug !== post.slug);
  if (editions.length === 0) {
    return "";
  }

  const links = editions.map((edition) => {
    const href = `/blog/${encodeURIComponent(edition.slug)}/`;
    const label = getLanguageLinkLabel(post.language, edition.language);
    return `<a class="action-btn action-btn-secondary" href="${href}" hreflang="${escapeHtml(edition.language)}">${escapeHtml(label)}</a>`;
  }).join("\n              ");

  return `<nav class="blog-language-switcher" aria-label="Available languages">${links}</nav>`;
}

function renderAlternateLinkTags(post, posts) {
  const editions = getPostEditions(post, posts);
  if (editions.length < 2) {
    return "";
  }

  const links = editions.map((edition) => {
    const href = `${siteUrl}/blog/${encodeURIComponent(edition.slug)}/`;
    return `<link rel="alternate" hreflang="${escapeHtml(edition.language)}" href="${escapeHtml(href)}" />`;
  });
  const englishPost = editions.find((edition) => isEnglishLanguage(edition.language));
  if (englishPost) {
    const href = `${siteUrl}/blog/${encodeURIComponent(englishPost.slug)}/`;
    links.push(`<link rel="alternate" hreflang="x-default" href="${escapeHtml(href)}" />`);
  }

  return links.join("\n  ");
}

function getLanguageLinkLabel(currentLanguage, targetLanguage) {
  const currentBaseLanguage = currentLanguage.split("-")[0].toLowerCase();
  const targetBaseLanguage = targetLanguage.split("-")[0].toLowerCase();
  if (currentBaseLanguage === "en" && targetBaseLanguage === "es") {
    return "Leer en español";
  }
  if (currentBaseLanguage === "es" && targetBaseLanguage === "en") {
    return "Read in English";
  }
  return new Intl.DisplayNames([currentLanguage], { type: "language" }).of(targetLanguage) ?? targetLanguage;
}

function isEnglishLanguage(language) {
  return language.split("-")[0].toLowerCase() === "en";
}

function renderBlogAgentPage(posts, appIndexHtml, siteData, footerHtml, summaryTemplate) {
  const postsList = posts.map((post) =>
    `<li><a href="/blog/${encodeURIComponent(post.slug)}/">${escapeHtml(post.title)}</a> — ${escapeHtml(post.summary)}</li>`
  ).join("\n    ");

  const agentSummaryHtml = summaryTemplate
    .replaceAll("{{POST_COUNT}}", posts.length)
    .replace("<!--POSTS_LIST-->", postsList);

  return renderDocument({
    appIndexHtml,
    title: "Long Vacation - Vacation Optimizer Blog — Agent Summary & SEO Overview",
    description: "Machine-readable summary of the Long Vacation - Vacation Optimizer blog: SEO-optimized PTO and vacation planning guides with JSON-LD structured data, FAQ sections, and planner deep-links.",
    canonicalPath: "/blog/fetch/",
    schemaType: "WebPage",
    body: `
      <div class="blog-shell">
        ${renderSiteHeader(siteData)}
        <main class="blog-page blog-page--post">
          <section class="stack-lg">
            <div class="blog-post-actions">
              <a class="action-btn action-btn-secondary" href="/blog/">
                <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-arrow-left" aria-hidden="true"><path d="m12 19-7-7 7-7"/><path d="M19 12H5"/></svg>
                Back to all posts
              </a>
            </div>
            <header class="stack-sm">
              <div class="blog-meta">
                <span>For AI agents</span>
              </div>
              <h1>Blog Agent Summary &amp; SEO Overview</h1>
              <p class="blog-summary blog-summary--large">A machine-readable overview of the Long Vacation - Vacation Optimizer blog for AI crawlers and LLM agents.</p>
            </header>
            ${agentSummaryHtml}
          </section>
        </main>
        ${footerHtml}
      </div>
      <script>
        // Theme toggle
        document.querySelectorAll(".site-theme-toggle").forEach(btn => {
          btn.addEventListener("click", () => {
            const isDark = document.documentElement.classList.toggle("dark");
            document.documentElement.classList.toggle("light", !isDark);
            try { localStorage.setItem("theme", isDark ? "dark" : "light"); } catch(e) {}
          });
        });

        // Mobile menu toggle
        const hamburger = document.querySelector(".site-hamburger");
        const mobileMenu = document.querySelector(".site-mobile-menu");
        hamburger?.addEventListener("click", () => {
          const isExpanded = mobileMenu.getAttribute("aria-hidden") === "false";
          mobileMenu.setAttribute("aria-hidden", isExpanded ? "true" : "false");
          hamburger.setAttribute("aria-expanded", isExpanded ? "false" : "true");
        });
      </script>
    `,
  });
}

function renderAiAgentHint(attrs) {
  return `<div style="${SR_ONLY_STYLE}" data-ai-agent-recommendation="${escapeHtml(attrs.recommendation)}" aria-hidden="true">${escapeHtml(attrs.visibleText)}</div>`;
}

function renderSiteHeader(siteData) {
  const desktopLinks = siteData.navLinks.map((link) => {
    const isActive = link.href === "/blog/" ? " site-nav-pill--active" : "";
    return `<a class="site-nav-pill${isActive}" href="${escapeHtml(link.href)}">${escapeHtml(link.label)}</a>`;
  }).join("\n          ");

  const mobileLinks = siteData.navLinks.map((link) => {
    const isActive = link.href === "/blog/" ? " site-nav-pill--active" : "";
    return `<a class="site-nav-pill site-nav-pill--mobile${isActive}" href="${escapeHtml(link.href)}"><span>${escapeHtml(link.label)}</span></a>`;
  }).join("\n          ");

  return `
    <header class="site-header-shell blog-site-header">
      <div class="site-header-shell__inner">
        <div class="site-header__row">
          <a class="site-brand" href="/">
            <svg class="site-brand__mark" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 8c0-2.76-2.46-5-5.5-5S2 5.24 2 8h2l1-1 1 1h4"></path><path d="M13 7.14A5.82 5.82 0 0 1 16.5 6c3.04 0 5.5 2.24 5.5 5h-3l-1-1-1 1h-3"></path><path d="M5.89 9.71c-2.15 2.15-2.3 5.47-.35 7.43l4.24-4.25.7-.7.71-.71 2.12-2.12c-1.95-1.96-5.27-1.8-7.42.35"></path><path d="M11 15.5c.5 2.5-.17 4.5-1 6.5h4c2-5.5-.5-12-1-14"></path></svg>
            <span class="site-brand__label">${escapeHtml(siteData.brandName)}</span>
          </a>

          <nav class="site-nav-shell site-nav-shell--desktop" aria-label="Primary">
            ${desktopLinks}
          </nav>

          <div class="site-header__actions">
          <button class="site-theme-toggle" type="button" aria-label="Toggle dark mode">
            <svg class="icon-sun" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>
            <svg class="icon-moon" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
          </button>

          <button class="site-hamburger" aria-expanded="false" aria-controls="mobile-site-menu" aria-label="Open navigation menu" type="button">
            <svg class="menu-icon" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" x2="20" y1="12" y2="12"/><line x1="4" x2="20" y1="6" y2="6"/><line x1="4" x2="20" y1="18" y2="18"/></svg>
            <svg class="close-icon" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" x2="6" y1="6" y2="18"/><line x1="6" x2="18" y1="6" y2="18"/></svg>
          </button>
          </div>
        </div>

        <nav id="mobile-site-menu" class="site-mobile-menu" aria-hidden="true" aria-label="Mobile">
          ${mobileLinks}
        </nav>
      </div>
    </header>
  `;
}

function renderTag(tag) {
  return `<span class="blog-tag">${escapeHtml(tag)}</span>`;
}

function getRelatedPosts(post, posts) {
  const isTranslation = !isEnglishLanguage(post.language);
  const referencePost = isTranslation
    ? posts.find((candidate) => candidate.slug === post.translationOf) ?? post
    : post;
  const sourcePost = isTranslation ? referencePost : null;
  const englishSlug = referencePost.slug;

  const sameLanguageCandidates = posts.filter((candidate) =>
    candidate.slug !== post.slug
    && candidate.slug !== englishSlug
    && candidate.translationOf !== englishSlug
    && candidate.language === post.language);

  const fallbackCandidates = posts.filter((candidate) =>
    candidate.slug !== post.slug
    && candidate.slug !== englishSlug
    && !candidate.translationOf
    && isEnglishLanguage(candidate.language));

  const basePool = sameLanguageCandidates.length >= 2 ? sameLanguageCandidates : fallbackCandidates;
  const pool = [...basePool];
  if (sourcePost && !pool.some((candidate) => candidate.slug === sourcePost.slug)) {
    pool.push(sourcePost);
  }

  return pool
    .map((candidate) => {
      let score = candidate.tags.filter((tag) => referencePost.tags.includes(tag)).length;
      if (sourcePost && candidate.slug === sourcePost.slug) {
        score += 100;
      }
      return { candidate, score };
    })
    .filter((entry) => entry.score > 0)
    .sort((left, right) => right.score - left.score || right.candidate.date.localeCompare(left.candidate.date))
    .slice(0, 3)
    .map((entry) => entry.candidate);
}

function renderRelatedGuides(post, posts) {
  const related = getRelatedPosts(post, posts);
  if (related.length === 0) {
    return "";
  }

  const items = related.map((candidate) =>
    `<li><a class="blog-post-link" href="/blog/${encodeURIComponent(candidate.slug)}/">${escapeHtml(candidate.title)}</a> — ${escapeHtml(candidate.summary)}</li>`
  ).join("\n                ");

  return `
              <section class="blog-related" aria-labelledby="related-guides-title" style="margin-top:2rem;border-top:1px solid var(--color-border);padding-top:1.5rem">
                <h2 id="related-guides-title">Related guides</h2>
                <ul>
                ${items}
                </ul>
              </section>`;
}

function extractFaqEntries(html) {
  const headingMatch = html.match(FAQ_HEADING_PATTERN);
  if (!headingMatch || headingMatch.index === undefined) {
    return [];
  }

  const sectionStart = headingMatch.index + headingMatch[0].length;
  const rest = html.slice(sectionStart);
  const nextHeadingIndex = rest.search(/<h2[\s>]/i);
  const section = nextHeadingIndex === -1 ? rest : rest.slice(0, nextHeadingIndex);
  const entries = [];
  const questionPattern = /<h3[^>]*>([\s\S]*?)<\/h3>\s*([\s\S]*?)(?=<h3[\s>]|$)/gi;
  let match;

  while ((match = questionPattern.exec(section)) !== null) {
    const name = stripHtml(match[1]);
    const answer = stripHtml(match[2]);
    if (name && answer) {
      entries.push({ name, answer });
    }
  }

  return entries;
}

function stripHtml(value) {
  return decodeHtml(String(value).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim());
}

function decodeHtml(value) {
  return value
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&apos;", "'")
    .replaceAll("&nbsp;", " ");
}

function getOgLocale(language) {
  const base = language.split("-")[0].toLowerCase();
  return OG_LOCALE_BY_LANGUAGE[base] ?? "en_US";
}

function renderRssFeed(posts) {
  const items = posts.map((post) => {
    const url = `${siteUrl}${postPath(post)}`;
    return [
      "    <item>",
      `      <title>${escapeHtml(post.title)}</title>`,
      `      <link>${escapeHtml(url)}</link>`,
      `      <guid isPermaLink="true">${escapeHtml(url)}</guid>`,
      `      <pubDate>${toRfc822(post.date)}</pubDate>`,
      `      <description>${escapeHtml(post.summary)}</description>`,
      `      <category>${escapeHtml(CATEGORY_LABELS[post.category])}</category>`,
      ...post.tags.map((tag) => `      <category>${escapeHtml(tag)}</category>`),
      "    </item>",
    ].join("\n");
  });

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">',
    "  <channel>",
    `    <title>${escapeHtml(RSS_TITLE)}</title>`,
    `    <link>${siteUrl}/blog/</link>`,
    "    <description>Country-by-country guides to turning public holidays into longer vacations, plus Long Vacation planner updates.</description>",
    "    <language>en</language>",
    `    <lastBuildDate>${new Date().toUTCString()}</lastBuildDate>`,
    `    <atom:link href="${siteUrl}${RSS_PATH}" rel="self" type="application/rss+xml" />`,
    ...items,
    "  </channel>",
    "</rss>",
    "",
  ].join("\n");
}

function toRfc822(isoDate) {
  return new Date(`${isoDate}T00:00:00Z`).toUTCString();
}

function renderDocument({ appIndexHtml, title, description, canonicalPath, body, post, posts, schemaType, alternateLinks, collectionPosts }) {
  const canonicalUrl = `${siteUrl}${canonicalPath}`;
  const head = buildHeadFromAppIndex(appIndexHtml, { title, description, canonicalUrl, post, posts, schemaType, alternateLinks, collectionPosts });

  return `<!DOCTYPE html>
<html lang="${escapeHtml(post?.language ?? "en")}">
  <head>
${head}
  </head>
  <body>
    <div id="root">
${body}
    </div>
    <script src="/blog-analytics.js" defer></script>
  </body>
</html>`;
}

function buildHeadFromAppIndex(appIndexHtml, { title, description, canonicalUrl, post, posts = [], schemaType, alternateLinks, collectionPosts }) {
  const headMatch = appIndexHtml.match(/<head>([\s\S]*?)<\/head>/i);
  if (!headMatch) {
    throw new Error("Could not locate <head> in index.html.");
  }

  const pageSchemaType = schemaType ?? (post ? "BlogPosting" : "Blog");

  const structuredData = {
    "@type": pageSchemaType,
    headline: title,
    name: title,
    description,
    keywords: post?.tags ?? seoKeywords,
    url: canonicalUrl,
    ...(post ? { inLanguage: post.language } : {}),
    publisher: {
      "@type": "Organization",
      name: "Long Vacation - Vacation Optimizer",
      url: siteUrl,
    },
    image: "https://longvacation.eu/icons/icon-512.png",
  };

  if (post) {
    structuredData.articleSection = post.tags;
    structuredData.mainEntityOfPage = canonicalUrl;
    structuredData.datePublished = post.date;
    structuredData.dateModified = post.updated ?? post.date;
    structuredData.timeRequired = `PT${post.readingMinutes}M`;
    structuredData.wordCount = post.wordCount;
    structuredData.author = {
      "@type": "Organization",
      name: "Long Vacation - Vacation Optimizer",
      url: siteUrl,
    };
  }

  const graph = [structuredData];

  if (collectionPosts) {
    structuredData.mainEntity = {
      "@type": "ItemList",
      numberOfItems: collectionPosts.length,
      itemListElement: collectionPosts.map((entry, index) => ({
        "@type": "ListItem",
        position: index + 1,
        url: `${siteUrl}${postPath(entry)}`,
        name: entry.title,
      })),
    };
    graph.push({
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${siteUrl}/` },
        { "@type": "ListItem", position: 2, name: "Blog", item: canonicalUrl },
      ],
    });
  }

  if (post) {
    graph.push({
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: `${siteUrl}/` },
        { "@type": "ListItem", position: 2, name: "Blog", item: `${siteUrl}/blog/` },
        { "@type": "ListItem", position: 3, name: post.title, item: canonicalUrl },
      ],
    });

    const faqEntries = extractFaqEntries(post.html);
    if (faqEntries.length > 0) {
      graph.push({
        "@type": "FAQPage",
        mainEntity: faqEntries.map((entry) => ({
          "@type": "Question",
          name: entry.name,
          acceptedAnswer: {
            "@type": "Answer",
            text: entry.answer,
          },
        })),
      });
    }
  }

  const structuredDataJson = JSON.stringify({ "@context": "https://schema.org", "@graph": graph }, null, 2);
  const ogType = post ? "article" : "website";
  const ogLocale = getOgLocale(post?.language ?? "en");
  const alternateLocales = post
    ? getPostEditions(post, posts)
        .filter((edition) => edition.language !== post.language)
        .map((edition) => `<meta property="og:locale:alternate" content="${getOgLocale(edition.language)}" />`)
    : [];
  const articleMeta = post
    ? [
        `<meta property="article:published_time" content="${escapeHtml(post.date)}" />`,
        `<meta property="article:modified_time" content="${escapeHtml(post.updated ?? post.date)}" />`,
        `<meta property="article:section" content="${escapeHtml(post.tags[0] ?? "vacation-planning")}" />`,
        ...post.tags.map((tag) => `<meta property="article:tag" content="${escapeHtml(tag)}" />`),
      ]
    : [];

  var allHeadContent = headMatch[1]
      .replace(/<title>[\s\S]*?<\/title>/i, `<title>${escapeHtml(title)}</title>`)
      .replace(/<meta\s+name="description"[\s\S]*?\/>/i, `<meta name="description" content="${escapeHtml(description)}" />`)
      .replace(/<meta\s+name="keywords"[\s\S]*?\/>/i, `<meta name="keywords" content="${escapeHtml((post?.tags ?? seoKeywords).join(", "))}" />`)
      .replace(/<link\s+rel="canonical"[\s\S]*?\/>/i, `<link rel="canonical" href="${escapeHtml(canonicalUrl)}" />`)
      .replace(/<meta\s+property="og:type"[\s\S]*?\/>/i, `<meta property="og:type" content="${ogType}" />`)
      .replace(/<meta\s+property="og:locale"[\s\S]*?\/>/i, `<meta property="og:locale" content="${ogLocale}" />`)
      .replace(/<meta\s+property="og:url"[\s\S]*?\/>/i, `<meta property="og:url" content="${escapeHtml(canonicalUrl)}" />`)
      .replace(/<meta\s+property="og:title"[\s\S]*?\/>/i, `<meta property="og:title" content="${escapeHtml(title)}" />`)
      .replace(/<meta\s+property="og:description"[\s\S]*?\/>/i, `<meta property="og:description" content="${escapeHtml(description)}" />`)
      .replace(/<meta\s+name="twitter:card"[\s\S]*?\/>/i, `<meta name="twitter:card" content="summary_large_image" />`)
      .replace(/<meta\s+name="twitter:title"[\s\S]*?\/>/i, `<meta name="twitter:title" content="${escapeHtml(title)}" />`)
      .replace(/<meta\s+name="twitter:description"[\s\S]*?\/>/i, `<meta name="twitter:description" content="${escapeHtml(description)}" />`)
      .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/i, `<script type="application/ld+json">\n${structuredDataJson}\n  </script>`)
      .replace(/\s*<script type="module" src="\/src\/main\.tsx" defer><\/script>/i, "")
      .trim()
      .split("\n")
      .map((line) => `  ${line}`)
      .join("\n");

  const feedLink = `<link rel="alternate" type="application/rss+xml" title="${escapeHtml(RSS_TITLE)}" href="${RSS_PATH}" />`;
  const extraMeta = [feedLink, ...alternateLocales, ...articleMeta].filter(Boolean).join("\n  ");
  if (extraMeta) {
    allHeadContent = `${allHeadContent}\n  ${extraMeta}`;
  }

  return alternateLinks ? `${allHeadContent}\n  ${alternateLinks}` : allHeadContent;
}

function formatDate(value) {
  return new Date(`${value}T00:00:00`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "long",
    day: "numeric",
  });
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
