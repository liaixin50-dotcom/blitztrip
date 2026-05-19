/**
 * BlitzTrip Backend Server v3.1
 * RedNote scraping with browser reuse for speed
 * Run: node server.js  |  Port: 3456
 */

const http = require("http");

const PORT = 3456;

// Lazy-load Playwright for browser reuse
let browser = null;
let cookieManager = null;

async function getCookieManager() {
  if (!cookieManager) {
    const { CookieManager } = require("./rednote-mcp/dist/auth/cookieManager");
    const path = require("path");
    const os = require("os");
    const cookiePath = path.join(os.homedir(), ".mcp", "rednote", "cookies.json");
    cookieManager = new CookieManager(cookiePath);
  }
  return cookieManager;
}

async function getBrowser() {
  if (browser && browser.isConnected()) return browser;

  const { chromium } = require("playwright");
  browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-blink-features=AutomationControlled"],
  });
  console.log("  [Browser] Launched (headless)");
  return browser;
}

async function cleanupBrowser() {
  if (browser) {
    try { await browser.close(); } catch (e) {}
    browser = null;
  }
}

// Serialize RedNote requests (share one browser page)
let searchQueue = Promise.resolve();

// ===== REDNOTE SEARCH =====
async function searchRedNote(keyword, count = 5) {
  const startTime = Date.now();
  const br = await getBrowser();
  const cm = await getCookieManager();
  const context = await br.newContext();
  const page = await context.newPage();

  try {
    // Load cookies
    const cookies = await cm.loadCookies();
    if (cookies.length > 0) {
      await context.addCookies(cookies);
      console.log(`  [RedNote] Loaded ${cookies.length} cookies`);
    }

    console.log(`  [RedNote] Searching: "${keyword}"`);

    // Navigate to search page
    const searchUrl = `https://www.xiaohongshu.com/search_result?keyword=${encodeURIComponent(keyword)}&type=general`;
    await page.goto(searchUrl, { waitUntil: "networkidle", timeout: 30000 });

    // Wait for results
    try {
      await page.waitForSelector(".feeds-container .note-item", { timeout: 15000 });
    } catch { /* continue anyway */ }
    await new Promise(r => setTimeout(r, 3000));

    // Extract note URLs from search page
    const noteLinks = await page.evaluate(() => {
      const items = document.querySelectorAll(".feeds-container .note-item");
      const links = [];
      items.forEach((item) => {
        const coverLink = item.querySelector("a.cover.mask.ld");
        const exploreLink = item.querySelector('a[href*="/explore/"]');
        const href = coverLink?.href || exploreLink?.href || "";
        if (href && !href.includes("/user/")) links.push(href);
      });
      return links;
    });

    console.log(`  [RedNote] Found ${noteLinks.length} note links`);

    // Navigate to each note for full details
    const notes = [];
    const limit = Math.min(noteLinks.length, count);

    for (let i = 0; i < limit; i++) {
      const noteUrl = noteLinks[i];
      if (!noteUrl) continue;

      try {
        await page.goto(noteUrl, { waitUntil: "networkidle", timeout: 20000 });
        await new Promise(r => setTimeout(r, 2000));

        const note = await page.evaluate(() => {
          const titleEl = document.querySelector("#detail-title");
          const contentEl = document.querySelector("#detail-desc .note-text");
          const authorEl = document.querySelector(".author-wrapper .username");
          const engageBar = document.querySelector(".engage-bar-style");
          const pureNum = (s) => parseInt((s || "0").replace(/[^\d]/g, "")) || 0;

          return {
            title: titleEl?.textContent?.trim() || "",
            content: contentEl?.textContent?.trim() || "",
            author: authorEl?.textContent?.trim() || "",
            likes: pureNum(engageBar?.querySelector(".like-wrapper .count")?.textContent),
            collects: pureNum(engageBar?.querySelector(".collect-wrapper .count")?.textContent),
            comments: pureNum(engageBar?.querySelector(".chat-wrapper .count")?.textContent),
            url: window.location.href,
          };
        });

        if (note && note.title) {
          console.log(`    [${i + 1}] "${note.title.substring(0, 50)}" | ❤${note.likes}`);
          notes.push(note);
        }
      } catch (e) {
        console.error(`    [${i + 1}] Error: ${e.message}`);
      }
      await new Promise(r => setTimeout(r, 800));
    }

    const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
    console.log(`  [RedNote] Done: ${notes.length} notes in ${elapsed}s`);

    return {
      notes: notes.map((n) => ({
        title: n.title || "",
        author: n.author || "小红书用户",
        content: (n.content || "").substring(0, 300),
        likes: n.likes || 0,
        comments: n.comments || 0,
        collects: n.collects || 0,
        url: n.url || "",
      })),
      source: "xiaohongshu-mcp",
    };
  } catch (e) {
    console.error(`  [RedNote] Fatal: ${e.message}`);
    return { notes: [], source: "xiaohongshu-error", error: e.message };
  } finally {
    await context.close().catch(() => {});
  }
}

// ===== WEATHER DATA =====
function getWeatherData(city, startDate, endDate) {
  const month = new Date(startDate).getMonth();
  const climateData = {
    Tokyo: [5, 6, 8, 15, 20, 23, 27, 30, 25, 20, 13, 8],
    Osaka: [5, 6, 9, 16, 21, 24, 28, 31, 26, 20, 13, 8],
    Seoul: [-4, 0, 6, 13, 19, 23, 26, 27, 21, 14, 6, 0],
    Bangkok: [26, 28, 30, 32, 32, 31, 30, 30, 29, 28, 27, 26],
    Singapore: [27, 27, 28, 28, 28, 28, 28, 28, 27, 27, 27, 27],
    Paris: [4, 5, 8, 11, 15, 18, 21, 21, 17, 13, 7, 5],
    London: [5, 5, 7, 9, 13, 16, 19, 18, 15, 11, 7, 5],
    "New York": [1, 2, 6, 12, 18, 23, 27, 26, 22, 16, 10, 4],
    Barcelona: [10, 11, 13, 15, 19, 23, 27, 28, 24, 19, 14, 11],
    Sydney: [23, 23, 22, 19, 16, 13, 12, 13, 16, 18, 20, 22],
  };
  const avgTemp = (climateData[city] || climateData["Tokyo"])[month];
  const conditions =
    month >= 5 && month <= 9
      ? ["Sunny", "Partly Cloudy", "Clear"]
      : month >= 2 && month <= 4
        ? ["Mild", "Occasional Rain", "Spring"]
        : ["Cool", "Cloudy", "Possible Rain"];
  const start = new Date(startDate);
  const end = new Date(endDate);
  const days = Math.max(1, Math.floor((end - start) / 86400000));
  const forecast = [];
  for (let i = 0; i < days; i++) {
    const date = new Date(start.getTime() + i * 86400000).toISOString().split("T")[0];
    forecast.push({
      date,
      temp_high: avgTemp + Math.floor(Math.random() * 6) - 2,
      temp_low: avgTemp - 8 + Math.floor(Math.random() * 4),
      condition: conditions[Math.floor(Math.random() * conditions.length)],
      humidity: 40 + Math.floor(Math.random() * 40),
      wind_kmh: 5 + Math.floor(Math.random() * 20),
    });
  }
  return { city, forecast };
}

// ===== HTTP SERVER =====
const server = http.createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(200);
    res.end();
    return;
  }

  const chunks = [];
  req.on("data", (chunk) => chunks.push(chunk));

  req.on("end", async () => {
    let params = {};
    try {
      const body = Buffer.concat(chunks).toString("utf-8");
      if (body) params = JSON.parse(body);
    } catch (e) {}

    const url = new URL(req.url, "http://localhost");

    if (url.pathname === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok", server: "blitztrip", version: "3.1" }));
      return;
    }

    if (url.pathname === "/weather" && req.method === "POST") {
      console.log(`[Weather] ${params.city || "unknown"}`);
      const result = getWeatherData(params.city, params.startDate, params.endDate);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(result));
      return;
    }

    if (url.pathname === "/rednote" && req.method === "POST") {
      const keyword = params.keyword || "";
      const count = Math.min(params.count || 3, 5);
      console.log(`\n[RedNote] >>> "${keyword}" (${count} results)`);

      // Serialize rednote requests (one at a time, sharing browser)
      searchQueue = searchQueue.then(async () => {
        const result = await searchRedNote(keyword, count);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      }).catch((e) => {
        console.error(`[RedNote] Queue error: ${e.message}`);
        if (!res.headersSent) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ notes: [], source: "error", error: e.message }));
        }
      });
      return;
    }

    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Not found" }));
  });
});

server.listen(PORT, () => {
  console.log("========================================");
  console.log("  BlitzTrip Backend Server v3.1");
  console.log("  Browser reuse | Headless mode");
  console.log(`  http://localhost:${PORT}`);
  console.log("========================================");
});

// Graceful shutdown
process.on("SIGINT", async () => {
  console.log("\nShutting down...");
  await cleanupBrowser();
  process.exit(0);
});
process.on("SIGTERM", async () => {
  await cleanupBrowser();
  process.exit(0);
});
