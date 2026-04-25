"use strict";

const state = {
  stream: null,
  detector: null,
  scanning: false,
  lastDetected: "",
  activeMode: "search"
};

const elements = {
  tabs: Array.from(document.querySelectorAll(".mode-tab")),
  panels: {
    search: document.querySelector("#search-panel"),
    scan: document.querySelector("#scan-panel")
  },
  searchForm: document.querySelector("#search-form"),
  searchInput: document.querySelector("#search-input"),
  searchStatus: document.querySelector("#search-status"),
  results: document.querySelector("#results"),
  resultTemplate: document.querySelector("#result-template"),
  barcodeForm: document.querySelector("#barcode-form"),
  barcodeInput: document.querySelector("#barcode-input"),
  startScan: document.querySelector("#start-scan"),
  stopScan: document.querySelector("#stop-scan"),
  video: document.querySelector("#scanner-video"),
  scannerStatus: document.querySelector("#scanner-status"),
  emptyState: document.querySelector("#empty-state"),
  detail: document.querySelector("#product-detail"),
  headerStars: document.querySelector("#header-stars")
};

const OFF_BASE = "https://world.openfoodfacts.org";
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

function setMode(mode) {
  state.activeMode = mode;
  elements.tabs.forEach((tab) => {
    const isActive = tab.dataset.mode === mode;
    tab.classList.toggle("is-active", isActive);
    tab.setAttribute("aria-selected", String(isActive));
  });

  Object.entries(elements.panels).forEach(([panelMode, panel]) => {
    panel.classList.toggle("is-active", panelMode === mode);
  });
}

function setStatus(target, message, type) {
  target.textContent = message || "";
  target.dataset.type = type || "";
}

function formatValue(value, suffix, digits = 1) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return "Not listed";
  }
  const number = Number(value);
  const formatted = Number.isInteger(number) ? String(number) : number.toFixed(digits);
  return `${formatted}${suffix || ""}`;
}

function cleanTag(tag) {
  return String(tag || "")
    .replace(/^[a-z]{2}:/, "")
    .replace(/-/g, " ")
    .trim();
}

function scoreClass(stars) {
  if (stars >= 3.5) return "good";
  if (stars >= 2.5) return "ok";
  return "low";
}

async function apiGet(url) {
  try {
    const response = await fetch(url);
    const data = await response.json().catch(() => null);

    if (!response.ok || !data) {
      throw new Error(data?.error || "Request failed");
    }

    return data;
  } catch (error) {
    return openFoodFactsFallback(url, error);
  }
}

async function openFoodFactsFallback(url, originalError) {
  const parsed = new URL(url, window.location.href);

  if (parsed.pathname.startsWith("/api/product/")) {
    const barcode = decodeURIComponent(parsed.pathname.replace("/api/product/", "")).trim();
    return lookupOpenFoodFactsProduct(barcode);
  }

  if (parsed.pathname === "/api/search") {
    return searchOpenFoodFactsProducts(parsed.searchParams.get("q") || "", parsed.searchParams.get("limit") || 12);
  }

  throw originalError;
}

async function lookupOpenFoodFactsProduct(barcode) {
  const endpoint = `${OFF_BASE}/api/v2/product/${encodeURIComponent(barcode)}.json?fields=${encodeURIComponent(PRODUCT_FIELDS)}`;
  const response = await fetch(endpoint, { headers: { Accept: "application/json" } });
  const data = await response.json();

  if (!response.ok || data.status !== 1 || !data.product) {
    throw new Error("No product found for that barcode.");
  }

  return { product: normalizeProduct(data.product) };
}

async function searchOpenFoodFactsProducts(query, limit) {
  const endpoint = new URL(`${OFF_BASE}/cgi/search.pl`);
  endpoint.searchParams.set("search_terms", query);
  endpoint.searchParams.set("search_simple", "1");
  endpoint.searchParams.set("action", "process");
  endpoint.searchParams.set("json", "1");
  endpoint.searchParams.set("page_size", String(limit));
  endpoint.searchParams.set("fields", PRODUCT_FIELDS);

  const response = await fetch(endpoint, { headers: { Accept: "application/json" } });
  const data = await response.json();

  if (!response.ok) {
    throw new Error("Could not search product data right now.");
  }

  const products = Array.isArray(data.products)
    ? data.products.filter((product) => product && product.code).map(normalizeProduct)
    : [];

  return { products, count: products.length };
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

  return thresholds.reduce((points, threshold) => points + (value > threshold ? 1 : 0), 0);
}

function positivePointsFor(value, thresholds) {
  if (value === null || value === undefined) {
    return 0;
  }

  return thresholds.reduce((points, threshold) => points + (value >= threshold ? 1 : 0), 0);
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

  const energyKj = firstNumber(nutrient(nutriments, "energy-kj_100g"), nutrient(nutriments, "energy_100g"));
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

  if (energy !== null && energy < 500) reasons.push("Lower energy density");
  else if (energy !== null && energy > 1800) reasons.push("Energy dense");
  if (sugars !== null && sugars >= 22.5) reasons.push("High sugar");
  else if (sugars !== null && sugars <= 5) reasons.push("Low sugar");
  if (saturatedFat !== null && saturatedFat >= 5) reasons.push("Higher saturated fat");
  else if (saturatedFat !== null && saturatedFat <= 1.5) reasons.push("Low saturated fat");
  if (sodiumMg !== null && sodiumMg >= 600) reasons.push("High sodium");
  else if (sodiumMg !== null && sodiumMg <= 120) reasons.push("Low sodium");
  if (fiber !== null && fiber >= 3) reasons.push("Source of fibre");
  if (protein !== null && protein >= 8) reasons.push("Higher protein");
  if (fruitVegNutLegume !== null && fruitVegNutLegume >= 40) {
    reasons.push("Meaningful fruit, vegetable, nut or legume content");
  }
  if (reasons.length === 0) reasons.push("Rating is mostly based on available nutrition facts");
  if (confidence !== "high") reasons.push("Some nutrition fields are missing, so treat this as an estimate");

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

  return {
    code: product.code || "",
    name: product.product_name || product.generic_name || "Unnamed product",
    brand: product.brands || "",
    quantity: product.quantity || "",
    image: product.image_front_url || product.image_front_small_url || product.image_url || "",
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
    },
    health: calculateHealthRating(product)
  };
}

function renderResults(products) {
  elements.results.innerHTML = "";

  if (!products.length) {
    elements.results.innerHTML = `<p class="status-line">No matching packaged foods found.</p>`;
    return;
  }

  const fragment = document.createDocumentFragment();

  products.forEach((product) => {
    const node = elements.resultTemplate.content.firstElementChild.cloneNode(true);
    const image = node.querySelector(".result-image");

    node.querySelector(".result-name").textContent = product.name;
    node.querySelector(".result-brand").textContent = product.brand || "Brand not listed";
    node.querySelector(".result-meta").textContent = product.quantity || product.code || "Nutrition available";
    node.querySelector(".result-stars").textContent = `${product.health.stars.toFixed(1)}`;
    node.querySelector(".result-stars").title = `${product.health.label} estimated rating`;

    if (product.image) {
      image.src = product.image;
      image.alt = product.name;
    } else {
      image.remove();
      node.querySelector(".result-image-wrap").textContent = "No image";
    }

    node.addEventListener("click", () => {
      renderProduct(product);
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    fragment.appendChild(node);
  });

  elements.results.appendChild(fragment);
}

function renderProduct(product) {
  const { health } = product;
  const imageMarkup = product.image
    ? `<img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}">`
    : `<span>No image</span>`;
  const tags = [
    product.nutriScore ? `Nutri-Score ${String(product.nutriScore).toUpperCase()}` : "",
    product.novaGroup ? `NOVA ${product.novaGroup}` : "",
    product.additives !== null ? `${product.additives} additives listed` : "",
    product.servingSize ? `Serving ${product.servingSize}` : ""
  ].filter(Boolean);

  const capNotes = health.caps.map((note) => `<div class="note warn">${escapeHtml(note)}</div>`).join("");
  const allergenTags = product.allergens.slice(0, 5).map(cleanTag).filter(Boolean);
  const labelTags = product.labels.slice(0, 5).map(cleanTag).filter(Boolean);

  elements.emptyState.classList.add("hidden");
  elements.detail.classList.remove("hidden");
  elements.headerStars.textContent = health.stars.toFixed(1);

  elements.detail.innerHTML = `
    <div class="product-hero">
      <div class="product-image-box">${imageMarkup}</div>
      <div class="product-title">
        <p class="eyebrow">Barcode ${escapeHtml(product.code || "not listed")}</p>
        <h2>${escapeHtml(product.name)}</h2>
        <p>${escapeHtml([product.brand, product.quantity].filter(Boolean).join(" · ") || "Brand and pack size not listed")}</p>
      </div>
    </div>

    <div class="rating-band">
      <div class="star-badge ${scoreClass(health.stars)}">
        <strong>${health.stars.toFixed(1)}</strong>
        <span>stars</span>
      </div>
      <div class="rating-copy">
        <h3>${escapeHtml(health.label)} estimated rating</h3>
        <p>${escapeHtml(health.basis)} Confidence: ${escapeHtml(health.confidence)}.</p>
        <ul class="reason-list">
          ${health.reasons.map((reason) => `<li>${escapeHtml(reason)}</li>`).join("")}
        </ul>
      </div>
    </div>

    <div class="score-grid">
      <div class="metric"><span>Risk points</span><strong>${health.riskTotal}</strong></div>
      <div class="metric"><span>Positive points</span><strong>${health.positiveTotal}</strong></div>
      <div class="metric"><span>Raw score</span><strong>${health.rawScore}</strong></div>
      <div class="metric"><span>Confidence</span><strong>${escapeHtml(health.confidence)}</strong></div>
    </div>

    <section>
      <h3 class="section-title">Nutrition per 100g or 100mL</h3>
      <table class="nutrient-table">
        <tbody>
          <tr><th>Energy</th><td>${formatValue(health.inputs.energyKj, " kJ", 0)}</td></tr>
          <tr><th>Saturated fat</th><td>${formatValue(health.inputs.saturatedFat, " g")}</td></tr>
          <tr><th>Sugars</th><td>${formatValue(health.inputs.sugars, " g")}</td></tr>
          <tr><th>Sodium</th><td>${formatValue(health.inputs.sodiumMg, " mg", 0)}</td></tr>
          <tr><th>Fibre</th><td>${formatValue(health.inputs.fiber, " g")}</td></tr>
          <tr><th>Protein</th><td>${formatValue(health.inputs.protein, " g")}</td></tr>
          <tr><th>Fruit, vegetable, nut or legume estimate</th><td>${formatValue(health.inputs.fruitVegNutLegume, "%", 0)}</td></tr>
        </tbody>
      </table>
    </section>

    <section class="notes">
      ${capNotes}
      ${
        tags.length
          ? `<div class="note info">${tags.map(escapeHtml).join(" · ")}</div>`
          : ""
      }
      ${
        allergenTags.length
          ? `<div><h3 class="section-title">Allergens</h3><div class="reason-list">${allergenTags.map((tag) => `<span class="tag-pill">${escapeHtml(tag)}</span>`).join("")}</div></div>`
          : ""
      }
      ${
        labelTags.length
          ? `<div><h3 class="section-title">Labels</h3><div class="reason-list">${labelTags.map((tag) => `<span class="tag-pill">${escapeHtml(tag)}</span>`).join("")}</div></div>`
          : ""
      }
      ${
        product.ingredients
          ? `<div><h3 class="section-title">Ingredients</h3><p>${escapeHtml(product.ingredients)}</p></div>`
          : `<div class="note">Ingredients are not listed for this product in the data source.</div>`
      }
    </section>
  `;
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

async function searchProducts(event) {
  event.preventDefault();
  const query = elements.searchInput.value.trim();

  if (query.length < 2) {
    setStatus(elements.searchStatus, "Type at least two characters.", "warn");
    return;
  }

  setStatus(elements.searchStatus, "Searching product database...", "loading");
  elements.results.innerHTML = "";

  try {
    const data = await apiGet(`/api/search?q=${encodeURIComponent(query)}&limit=12`);
    renderResults(data.products);
    setStatus(elements.searchStatus, `${data.count} result${data.count === 1 ? "" : "s"} found.`, "ok");
  } catch (error) {
    setStatus(elements.searchStatus, error.message, "error");
  }
}

async function lookupBarcode(barcode) {
  const clean = String(barcode || "").replace(/\D/g, "");

  if (!/^[0-9]{6,18}$/.test(clean)) {
    setStatus(elements.scannerStatus, "Enter a numeric barcode between 6 and 18 digits.", "warn");
    return;
  }

  setStatus(elements.scannerStatus, `Looking up ${clean}...`, "loading");

  try {
    const data = await apiGet(`/api/product/${encodeURIComponent(clean)}`);
    elements.barcodeInput.value = clean;
    renderProduct(data.product);
    setStatus(elements.scannerStatus, "Product found.", "ok");
  } catch (error) {
    setStatus(elements.scannerStatus, error.message, "error");
  }
}

async function startScanner() {
  if (!("BarcodeDetector" in window)) {
    setStatus(
      elements.scannerStatus,
      "This browser does not expose camera barcode detection. Type the barcode below instead.",
      "warn"
    );
    return;
  }

  if (!navigator.mediaDevices?.getUserMedia) {
    setStatus(elements.scannerStatus, "Camera access is not available in this browser.", "warn");
    return;
  }

  try {
    state.detector = new BarcodeDetector({
      formats: ["ean_13", "ean_8", "upc_a", "upc_e", "code_128"]
    });
  } catch (error) {
    state.detector = new BarcodeDetector();
  }

  try {
    state.stream = await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: "environment" },
        width: { ideal: 1280 },
        height: { ideal: 720 }
      },
      audio: false
    });
    elements.video.srcObject = state.stream;
    await elements.video.play();
    state.scanning = true;
    state.lastDetected = "";
    setStatus(elements.scannerStatus, "Point the camera at a barcode.", "ok");
    requestAnimationFrame(scanFrame);
  } catch (error) {
    setStatus(elements.scannerStatus, "Camera permission was blocked or no camera was found.", "error");
  }
}

async function scanFrame() {
  if (!state.scanning || !state.detector) {
    return;
  }

  try {
    const barcodes = await state.detector.detect(elements.video);
    const value = barcodes?.[0]?.rawValue;

    if (value && value !== state.lastDetected) {
      state.lastDetected = value;
      stopScanner();
      await lookupBarcode(value);
      return;
    }
  } catch (error) {
    setStatus(elements.scannerStatus, "Could not read the frame. Try better light or type the barcode.", "warn");
  }

  requestAnimationFrame(scanFrame);
}

function stopScanner() {
  state.scanning = false;

  if (state.stream) {
    state.stream.getTracks().forEach((track) => track.stop());
    state.stream = null;
  }

  elements.video.srcObject = null;
}

function init() {
  elements.tabs.forEach((tab) => {
    tab.addEventListener("click", () => setMode(tab.dataset.mode));
  });

  elements.searchForm.addEventListener("submit", searchProducts);
  elements.barcodeForm.addEventListener("submit", (event) => {
    event.preventDefault();
    lookupBarcode(elements.barcodeInput.value);
  });
  elements.startScan.addEventListener("click", startScanner);
  elements.stopScan.addEventListener("click", () => {
    stopScanner();
    setStatus(elements.scannerStatus, "Camera stopped.", "ok");
  });

  if (!("BarcodeDetector" in window)) {
    setStatus(
      elements.scannerStatus,
      "BarcodeDetector is not available in this browser. Manual barcode lookup still works.",
      "warn"
    );
  }
}

window.addEventListener("beforeunload", stopScanner);
init();
