# FoodLens Health Rating

A small full-stack food lookup app that searches Open Food Facts and estimates a 0.5 to 5.0 health-star style rating from nutrition data.

## Features

- Search packaged foods by name or brand.
- Look up products by barcode.
- Scan barcodes with the camera in browsers that support the `BarcodeDetector` API.
- Show product image, brand, serving size, ingredients, allergens, labels, Nutri-Score and NOVA group when available.
- Explain the rating with nutrient inputs, risk points, positive points and confidence.

## Run

With Node directly:

```bash
node server.js
```

Or, if npm is available:

```bash
npm start
```

Then open:

```text
http://127.0.0.1:3000
```

This project has no npm dependencies. It uses Node's built-in HTTP server and `fetch`.

## Deploying ZIP (Node hosting)

If your host supports Node.js apps, upload the full project ZIP and run:

```bash
npm start
```

The app serves both backend APIs and frontend UI from one process.
For managed hosts, make sure the platform sets `PORT` automatically (this server already supports that).

## Data And Rating Notes

Product data comes from [Open Food Facts](https://openfoodfacts.github.io/documentation/docs/Product-Opener/api/), a volunteer-maintained open database. Some products may be incomplete or inaccurate.

The rating is inspired by the inputs used in Australia's Health Star Rating system: energy, saturated fat, sodium, total sugars, fibre, protein and fruit/vegetable/nut/legume content. It is not an official Health Star Rating calculation.
