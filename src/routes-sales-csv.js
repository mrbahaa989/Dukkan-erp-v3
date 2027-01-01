// CSV parsing and product catalog CSV preview/import handlers.
// Extracted from routes-sales.js to keep route modules focused and maintainable.
import { send, readBody } from './http.js';
import { round3, multiplyToMinor, fromMinor, PIASTER_SCALE } from './money.js';
import { normalizeSku, skuKey, findSkuConflict, nextAutoSku } from './sku.js';

export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        inQuotes = false;
      } else {
        cell += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',' || c === ';' || c === '\t') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += c;
    }
  }
  if (cell || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim()));
}

const CSV_ALIAS = {
  name: ['name', 'الاسم', 'المنتج', 'الصنف'],
  barcode: ['barcode', 'الباركود'],
  sku: ['sku', 'code', 'الكود'],
  etaCode: ['etacode', 'eta_code', 'egs', 'gs1', 'كود الضرائب'],
  category: ['category', 'القسم', 'الفئة'],
  unit: ['unit', 'الوحدة'],
  price: ['price', 'السعر', 'سعر البيع'],
  cost: ['cost', 'التكلفة', 'سعر الشراء'],
  stock: ['stock', 'qty', 'quantity', 'الكمية', 'الرصيد'],
  min: ['min', 'minstock', 'الحد الأدنى'],
};

export function createProductCsvHandlers({ data, clean, normDigits, move, books, save, newProduct, applyProduct }) {
  function parseProductCsvPreview(text) {
    const rows = parseCsv(String(text || '').replace(/^\uFEFF/, ''));
    if (rows.length < 2) return { error: 'The file needs a header row and at least one product' };
    const head = rows[0].map((h) => h.trim().toLowerCase());
    const col = Object.fromEntries(
      Object.entries(CSV_ALIAS).map(([k, names]) => [k, head.findIndex((h) => names.includes(h))])
    );
    if (col.name < 0) return { error: 'No name column' };

    const seenBarcodes = new Set();
    const seenSkus = new Set();
    const parsed = [];
    let valid = 0;
    let invalid = 0;
    let creates = 0;
    let updates = 0;

    rows.slice(1).forEach((r, idx) => {
      const line = idx + 2;
      const v = (k) => (col[k] >= 0 ? normDigits(r[col[k]] ?? '').trim() : '');
      const name = clean(r[col.name], 120);
      const barcode = v('barcode');
      const sku = v('sku');
      const etaCode = v('etaCode');
      const category = v('category');
      const unit = v('unit');
      const rawPrice = v('price');
      const rawCost = v('cost');
      const rawStock = v('stock');
      const rawMin = v('min');

      const errors = [];
      const warnings = [];
      if (!name) errors.push('اسم المنتج مطلوب');
      const checkNum = (raw, label) => {
        if (raw === '') return null;
        const n = Number(raw);
        if (!Number.isFinite(n) || n < 0) {
          errors.push(`${label} غير صالح`);
          return null;
        }
        return n;
      };
      const price = checkNum(rawPrice, 'السعر');
      const cost = checkNum(rawCost, 'التكلفة');
      const stock = checkNum(rawStock, 'الكمية');
      const minStock = checkNum(rawMin, 'الحد الأدنى');

      if (barcode) {
        if (seenBarcodes.has(barcode)) warnings.push('باركود مكرر داخل الملف');
        seenBarcodes.add(barcode);
      }
      const normSku = normalizeSku(sku, normDigits);
      const skuNormKey = skuKey(normSku, normDigits);
      const existing = name
        ? (barcode && data.products.find((x) => x.barcode === barcode)) ||
          (skuNormKey && data.products.find((x) => skuKey(x.sku, normDigits) === skuNormKey)) ||
          data.products.find((x) => x.name === name)
        : null;

      if (normSku) {
        if (seenSkus.has(skuNormKey)) warnings.push('كود SKU مكرر داخل الملف');
        seenSkus.add(skuNormKey);
        const skuConflict = findSkuConflict(data.products, normSku, existing?.id || null, normDigits);
        if (skuConflict) errors.push(`كود SKU "${normSku}" مستخدم للمنتج "${skuConflict.name}"`);
      } else if (!existing) {
        warnings.push('سيُنشأ كود منتج تلقائي لعدم وجود كود في الملف');
      }

      const isValid = errors.length === 0;
      const action = !isValid ? 'skip' : existing ? 'update' : 'create';
      if (isValid) {
        valid += 1;
        if (existing) updates += 1;
        else creates += 1;
      } else {
        invalid += 1;
      }

      parsed.push({
        line,
        action,
        valid: isValid,
        errors,
        warnings,
        name,
        barcode,
        sku,
        etaCode,
        category,
        unit,
        price: price === null ? '' : rawPrice,
        cost: cost === null ? '' : rawCost,
        stock: stock === null ? '' : rawStock,
        minStock: minStock === null ? '' : rawMin,
        raw: {
          name,
          barcode,
          sku,
          etaCode,
          category,
          unit,
          price: rawPrice,
          cost: rawCost,
          stock: rawStock,
          min: rawMin,
        },
        existingId: existing?.id || null,
      });
    });

    return {
      summary: { total: parsed.length, valid, invalid, creates, updates },
      rows: parsed,
    };
  }

  async function importCsvPreview(req, res) {
    const text = (await readBody(req, 5 * 1024 * 1024)).toString('utf8');
    const out = parseProductCsvPreview(text);
    if (out.error) return send(res, 400, { error: out.error });
    const safeRows = out.rows || [];
    return send(res, 200, {
      summary: out.summary,
      rows: safeRows.slice(0, 200).map(({ raw: _raw, existingId: _eid, ...pub }) => pub),
      truncated: safeRows.length > 200,
    });
  }

  async function importCsv(req, res) {
    const text = (await readBody(req, 5 * 1024 * 1024)).toString('utf8');
    const out = parseProductCsvPreview(text);
    if (out.error) return send(res, 400, { error: out.error });

    let created = 0;
    let updated = 0;
    let skipped = 0;
    for (const row of out.rows || []) {
      if (!row.valid) {
        skipped++;
        continue;
      }
      const f = row.raw;
      const normSku = normalizeSku(f.sku, normDigits);
      const skuNormKey = skuKey(normSku, normDigits);
      let pr =
        (f.barcode && data.products.find((x) => x.barcode === f.barcode)) ||
        (skuNormKey && data.products.find((x) => skuKey(x.sku, normDigits) === skuNormKey)) ||
        data.products.find((x) => x.name === f.name);
      const effectiveSku = normSku || (pr?.sku ? pr.sku : nextAutoSku(data.products, normDigits));
      const fields = {
        name: f.name,
        barcode: f.barcode,
        sku: effectiveSku,
        etaCode: f.etaCode,
        category: f.category,
        unit: f.unit,
        price: f.price,
        cost: f.cost,
        minStock: f.min,
      };
      if (!pr) {
        pr = newProduct();
        const err = applyProduct(pr, Object.fromEntries(Object.entries(fields).filter(([, x]) => x !== '')), {
          requireSku: false,
        });
        if (err) {
          skipped++;
          continue;
        }
        data.products.push(pr);
        created++;
      } else {
        const err = applyProduct(pr, Object.fromEntries(Object.entries(fields).filter(([, x]) => x !== '')), {
          requireSku: false,
        });
        if (err) {
          skipped++;
          continue;
        }
        updated++;
      }
      if (f.stock !== '') {
        const target = round3(f.stock);
        if (target !== pr.stock) {
          const diff = round3(target - pr.stock);
          const wasEmpty = pr.stock === 0;
          move(pr, 'adjust', diff, { note: 'CSV import', by: req.actor });
          if (wasEmpty && diff > 0) books.postOpeningStock(pr, diff, req.actor);
          else
            books.postStockCount(
              'csv-' + pr.id + '-' + Date.now(),
              fromMinor(multiplyToMinor(diff, pr.cost || 0, PIASTER_SCALE)),
              req.actor
            );
        }
      }
    }
    save();
    return send(res, 200, { created, updated, skipped });
  }

  return { parseProductCsvPreview, importCsvPreview, importCsv };
}
