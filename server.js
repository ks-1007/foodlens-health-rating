"use strict";

const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const { URL } = require("node:url");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const PUBLIC_DIR = path.join(__dirname, "public");
const OFF_BASE = "https://world.openfoodfacts.org";
const REQUEST_TIMEOUT_MS = 10000;
const CACHE_TTL_MS = 1000 * 60 * 10;

const cache = new Map();

const PRODUCT_FIELDS = [
  "code",
  "product_name",
  "generic_name",
  "brands",
  "quantity",
  "image_front_url",
  "image_front_small_url",
  "image_url",
  "categories",
  "categories_tags",
  "labels_tags",
  "allergens_tags",
  "ingredients_text",
  "additives_n",
  "nova_group",
  "nutriscore_grade",
  "nutriscore_score",
  "serving_size",
  "nutriments"
].join(",");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon"
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*"
  });
  res.end(body);
}

function sendError(res, status, message, details) {
  sendJson(res, status, {
    error: message,
    details: details || null
  });
}

function isValidBarcode(value) {
  return /^[0-9]{6,18}$/.test(String(value || "").trim());
}

function getCached(key) {
  const entry = cache.get(key);
  if (!entry) {
    return null;
  }

  if (Date.now() - entry.createdAt > CACHE_TTL_MS) {
    cache.delete(key);
    return null;
  }

  return entry.value;
}

function setCached(key, value) {
  cache.set(key, { createdAt: Date.now(), value });
}

async function fetchJson(url) {
  const cached = getCached(url);
  if (cached) {
    return cached;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "HealthFoodRatingDemo/1.0 (local full-stack app)",
        Accept: "application/json"
      }
    });

    if (!response.ok) {
      throw new Error(`Open Food Facts returned ${response.status}`);
    }

    const data = await response.json();
    setCached(url, data);
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

function numberOrNull(value) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? numeric : null;
}

function nutrient(nutriments, key) {
  if (!nutriments) {
    return null;
  }
  return numberOrNull(nutriments[key]);
}

function pointsFor(value, thresholds) {
  if (value === null || value === undefined) {
    return 0;
  }

  let points = 0;
  for (const threshold of thresholds) {
    if (value > threshold) {
      points += 1;
    }
  }
  return points;
}

function positivePointsFor(value, thresholds) {
  if (value === null || value === undefined) {
    return 0;
  }

  let points = 0;
  for (const threshold of thresholds) {
    if (value >= threshold) {
      points += 1;
    }
  }
  return points;
}

function roundToHalf(value) {
  return Math.round(value * 2) / 2;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function firstNumber(...values) {
  for (const value of values) {
    const numeric = numberOrNull(value);
    if (numeric !== null) {
      return numeric;
    }
  }
  return null;
}

function includesAny(tags, needles) {
  const joined = (tags || []).join(" ").toLowerCase();
  return needles.some((needle) => joined.includes(needle));
}

function calculateHealthRating(product) {
  const nutriments = product.nutriments || {};
  const categories = product.categories_tags || [];
  const isDrink = includesAny(categories, [
    "beverage",
    "beverages",
    "sodas",
    "soft-drinks",
    "fruit-juices",
    "juices",
    "energy-drinks"
  ]);

  const energyKj = firstNumber(
    nutrient(nutriments, "energy-kj_100g"),
    nutrient(nutriments, "energy_100g")
  );
  const energyKcal = nutrient(nutriments, "energy-kcal_100g");
  const energy = energyKj !== null ? energyKj : energyKcal !== null ? energyKcal * 4.184 : null;
  const saturatedFat = nutrient(nutriments, "saturated-fat_100g");
  const sugars = nutrient(nutriments, "sugars_100g");
  const sodiumGrams = nutrient(nutriments, "sodium_100g");
  const saltGrams = nutrient(nutriments, "salt_100g");
  const sodiumMg = sodiumGrams !== null ? sodiumGrams * 1000 : saltGrams !== null ? saltGrams * 400 : null;
  const fiber = firstNumber(nutrient(nutriments, "fiber_100g"), nutrient(nutriments, "fibre_100g"));
  const protein = nutrient(nutriments, "proteins_100g");
  const fruitVegNutLegume = firstNumber(
    nutrient(nutriments, "fruits-vegetables-nuts-estimate-from-ingredients_100g"),
    nutrient(nutriments, "fruits-vegetables-nuts-estimate_100g"),
    nutrient(nutriments, "fruits-vegetables-nuts_100g")
  );

  const risk = {
    energy: pointsFor(energy, [335, 670, 1005, 1340, 1675, 2010, 2345, 2680, 3015, 3350]),
    saturatedFat: pointsFor(saturatedFat, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
    sugars: pointsFor(sugars, [4.5, 9, 13.5, 18, 22.5, 27, 31, 36, 40, 45]),
    sodium: pointsFor(sodiumMg, [90, 180, 270, 360, 450, 540, 630, 720, 810, 900])
  };

  const positive = {
    fiber: positivePointsFor(fiber, [0.9, 1.9, 2.8, 3.7, 4.7]),
    protein: positivePointsFor(protein, [1.6, 3.2, 4.8, 6.4, 8.0]),
    fruitVegNutLegume: positivePointsFor(fruitVegNutLegume, [40, 60, 80])
  };

  const riskTotal = risk.energy + risk.saturatedFat + risk.sugars + risk.sodium;
  const positiveTotal = positive.fiber + positive.protein + positive.fruitVegNutLegume;
  const rawScore = riskTotal - positiveTotal;

  let stars = roundToHalf(clamp(5 - rawScore / (isDrink ? 5.5 : 8), 0.5, 5));
  const caps = [];

  if (isDrink && sugars !== null && sugars >= 8) {
    stars = Math.min(stars, 2.5);
    caps.push("Sweet drinks are capped lower because sugar is easy to overconsume in liquid form.");
  } else if (isDrink && sugars !== null && sugars >= 5) {
    stars = Math.min(stars, 3.5);
    caps.push("This drink has a moderate sugar load.");
  }

  if (sodiumMg !== null && sodiumMg >= 900) {
    stars = Math.min(stars, 2.5);
    caps.push("Very high sodium lowered the rating.");
  } else if (sodiumMg !== null && sodiumMg >= 600) {
    stars = Math.min(stars, 3);
    caps.push("High sodium lowered the rating.");
  }

  if (saturatedFat !== null && saturatedFat >= 10) {
    stars = Math.min(stars, 2.5);
    caps.push("High saturated fat lowered the rating.");
  }

  if (!isDrink && sugars !== null && sugars >= 30) {
    stars = Math.min(stars, 2.5);
    caps.push("High sugar lowered the rating.");
  }

  const presentCore = [energy, saturatedFat, sugars, sodiumMg].filter((value) => value !== null).length;
  const presentPositive = [fiber, protein, fruitVegNutLegume].filter((value) => value !== null).length;
  const confidence =
    presentCore >= 4 && presentPositive >= 1 ? "high" : presentCore >= 3 ? "medium" : "low";

  const reasons = [];
  if (energy !== null && energy < 500) {
    reasons.push("Lower energy density");
  } else if (energy !== null && energy > 1800) {
    reasons.push("Energy dense");
  }

  if (sugars !== null && sugars >= 22.5) {
    reasons.push("High sugar");
  } else if (sugars !== null && sugars <= 5) {
    reasons.push("Low sugar");
  }

  if (saturatedFat !== null && saturatedFat >= 5) {
    reasons.push("Higher saturated fat");
  } else if (saturatedFat !== null && saturatedFat <= 1.5) {
    reasons.push("Low saturated fat");
  }

  if (sodiumMg !== null && sodiumMg >= 600) {
    reasons.push("High sodium");
  } else if (sodiumMg !== null && sodiumMg <= 120) {
    reasons.push("Low sodium");
  }

  if (fiber !== null && fiber >= 3) {
    reasons.push("Source of fibre");
  }

  if (protein !== null && protein >= 8) {
    reasons.push("Higher protein");
  }

  if (fruitVegNutLegume !== null && fruitVegNutLegume >= 40) {
    reasons.push("Meaningful fruit, vegetable, nut or legume content");
  }

  if (reasons.length === 0) {
    reasons.push("Rating is mostly based on available nutrition facts");
  }

  if (confidence !== "high") {
    reasons.push("Some nutrition fields are missing, so treat this as an estimate");
  }

  let label = "Excellent";
  if (stars < 4.5) label = "Strong";
  if (stars < 3.5) label = "Moderate";
  if (stars < 2.5) label = "Limit";
  if (stars < 1.5) label = "Occasional";

  return {
    stars,
    label,
    confidence,
    rawScore,
    riskTotal,
    positiveTotal,
    risk,
    positive,
    caps,
    reasons,
    inputs: {
      energyKj: energy === null ? null : Math.round(energy),
      saturatedFat,
      sugars,
      sodiumMg: sodiumMg === null ? null : Math.round(sodiumMg),
      fiber,
      protein,
      fruitVegNutLegume
    },
    basis: "Estimated from nutrition per 100g/100mL, inspired by Australia's Health Star Rating inputs. It is not an official HSR calculation."
  };
}

function normalizeProduct(product) {
  const nutriments = product.nutriments || {};
  const normalized = {
    code: product.code || "",
    name: product.product_name || product.generic_name || "Unnamed product",
    brand: product.brands || "",
    quantity: product.quantity || "",
    image:
      product.image_front_url ||
      product.image_front_small_url ||
      product.image_url ||
      "",
    ingredients: product.ingredients_text || "",
    allergens: product.allergens_tags || [],
    labels: product.labels_tags || [],
    categories: product.categories_tags || [],
    categoryText: product.categories || "",
    additives: Number.isFinite(Number(product.additives_n)) ? Number(product.additives_n) : null,
    novaGroup: Number.isFinite(Number(product.nova_group)) ? Number(product.nova_group) : null,
    nutriScore: product.nutriscore_grade || null,
    nutriScoreValue: Number.isFinite(Number(product.nutriscore_score)) ? Number(product.nutriscore_score) : null,
    servingSize: product.serving_size || "",
    nutrients: {
      energyKj: firstNumber(nutrient(nutriments, "energy-kj_100g"), nutrient(nutriments, "energy_100g")),
      energyKcal: nutrient(nutriments, "energy-kcal_100g"),
      fat: nutrient(nutriments, "fat_100g"),
      saturatedFat: nutrient(nutriments, "saturated-fat_100g"),
      carbohydrates: nutrient(nutriments, "carbohydrates_100g"),
      sugars: nutrient(nutriments, "sugars_100g"),
      fiber: firstNumber(nutrient(nutriments, "fiber_100g"), nutrient(nutriments, "fibre_100g")),
      protein: nutrient(nutriments, "proteins_100g"),
      salt: nutrient(nutriments, "salt_100g"),
      sodium: nutrient(nutriments, "sodium_100g")
    }
  };

  normalized.health = calculateHealthRating(product);
  return normalized;
}

async function lookupProduct(barcode) {
  const url = `${OFF_BASE}/api/v2/product/${encodeURIComponent(barcode)}.json?fields=${encodeURIComponent(PRODUCT_FIELDS)}`;
  const data = await fetchJson(url);

  if (!data || data.status !== 1 || !data.product) {
    return null;
  }

  return normalizeProduct(data.product);
}

async function searchProducts(query, pageSize) {
  const url = new URL(`${OFF_BASE}/cgi/search.pl`);
  url.searchParams.set("search_terms", query);
  url.searchParams.set("search_simple", "1");
  url.searchParams.set("action", "process");
  url.searchParams.set("json", "1");
  url.searchParams.set("page_size", String(pageSize));
  url.searchParams.set("fields", PRODUCT_FIELDS);

  const data = await fetchJson(url.toString());
  const products = Array.isArray(data.products) ? data.products : [];
  return products
    .filter((product) => product && product.code)
    .map(normalizeProduct);
}

async function handleApi(req, res, url) {
  if (url.pathname.startsWith("/api/product/")) {
    const barcode = decodeURIComponent(url.pathname.replace("/api/product/", "")).trim();

    if (!isValidBarcode(barcode)) {
      sendError(res, 400, "Enter a numeric barcode between 6 and 18 digits.");
      return;
    }

    const product = await lookupProduct(barcode);
    if (!product) {
      sendError(res, 404, "No product found for that barcode.");
      return;
    }

    sendJson(res, 200, { product });
    return;
  }

  if (url.pathname === "/api/search") {
    const query = String(url.searchParams.get("q") || "").trim();
    const pageSize = clamp(Number(url.searchParams.get("limit") || 12), 1, 24);

    if (query.length < 2) {
      sendError(res, 400, "Search with at least two characters.");
      return;
    }

    const products = await searchProducts(query, pageSize);
    sendJson(res, 200, { products, count: products.length });
    return;
  }

  if (url.pathname === "/api/health") {
    sendJson(res, 200, {
      status: "ok",
      dataSource: "Open Food Facts",
      rating: "Estimated health-star score inspired by Australia's Health Star Rating inputs"
    });
    return;
  }

  sendError(res, 404, "Unknown API route.");
}

async function serveStatic(req, res, url) {
  let requestedPath = decodeURIComponent(url.pathname);
  if (requestedPath === "/") {
    requestedPath = "/index.html";
  }

  const safePath = path
    .normalize(requestedPath)
    .replace(/^(\.\.[/\\])+/, "")
    .replace(/^[/\\]/, "");
  const filePath = path.join(PUBLIC_DIR, safePath);

  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  try {
    const content = await fs.readFile(filePath);
    const extension = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[extension] || "application/octet-stream",
      "Cache-Control": extension === ".html" ? "no-store" : "public, max-age=3600"
    });
    res.end(content);
  } catch (error) {
    if (error.code === "ENOENT") {
      const index = await fs.readFile(path.join(PUBLIC_DIR, "index.html"));
      res.writeHead(200, {
        "Content-Type": MIME_TYPES[".html"],
        "Cache-Control": "no-store"
      });
      res.end(index);
      return;
    }

    throw error;
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || `${HOST}:${PORT}`}`);

  try {
    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type"
      });
      res.end();
      return;
    }

    if (req.method !== "GET") {
      sendError(res, 405, "Only GET requests are supported.");
      return;
    }

    if (url.pathname.startsWith("/api/")) {
      await handleApi(req, res, url);
      return;
    }

    await serveStatic(req, res, url);
  } catch (error) {
    const message = error.name === "AbortError" ? "The product data request timed out." : error.message;
    sendError(res, 502, "Could not reach product data right now.", message);
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Food health rating app running at http://${HOST}:${PORT}`);
});
