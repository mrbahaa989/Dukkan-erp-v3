// Transactional PostgreSQL write helpers matching src/db/schema.ts for multi-tenant SaaS live writes.
// Uses Drizzle ORM transactions so invoice headers, line items, and tax documents commit atomically.
import { and, eq, sql } from 'drizzle-orm';
import { getDb } from './index.ts';
import { etaDocuments, expenses, parties, products, saleItems, sales } from './schema.ts';

function toFixedStr(v: unknown, decimals = 2): string {
  const n = Number(v ?? 0);
  return (Number.isFinite(n) ? n : 0).toFixed(decimals);
}

export interface PgSaleItemInput {
  productId?: number | null;
  name: string;
  qty: number;
  unitPrice: number;
  unitCost?: number;
  lineTotal: number;
}

export interface PgSaleInput {
  invoiceNo: string;
  partyId?: number | null;
  soldAt?: Date | string;
  soldDay: string;
  paymentMethod?: string;
  grossTotal: number;
  netRevenue: number;
  vatTotal?: number;
  discountTotal?: number;
  cogsTotal?: number;
  refunded?: boolean;
  items: PgSaleItemInput[];
}

export async function upsertSaleWithItemsPg(tenantId: number, input: PgSaleInput) {
  const db = getDb();
  const soldAtDate = input.soldAt ? new Date(input.soldAt) : new Date();
  return db.transaction(async (tx) => {
    const [saleRow] = await tx
      .insert(sales)
      .values({
        tenantId,
        invoiceNo: String(input.invoiceNo),
        partyId: input.partyId ?? null,
        soldAt: Number.isNaN(soldAtDate.getTime()) ? new Date() : soldAtDate,
        soldDay: input.soldDay,
        paymentMethod: String(input.paymentMethod || 'cash'),
        grossTotal: toFixedStr(input.grossTotal),
        netRevenue: toFixedStr(input.netRevenue),
        vatTotal: toFixedStr(input.vatTotal ?? 0),
        discountTotal: toFixedStr(input.discountTotal ?? 0),
        cogsTotal: toFixedStr(input.cogsTotal ?? 0),
        refunded: Boolean(input.refunded),
      })
      .onConflictDoUpdate({
        target: [sales.tenantId, sales.invoiceNo],
        set: {
          partyId: input.partyId ?? null,
          soldDay: input.soldDay,
          paymentMethod: String(input.paymentMethod || 'cash'),
          grossTotal: toFixedStr(input.grossTotal),
          netRevenue: toFixedStr(input.netRevenue),
          vatTotal: toFixedStr(input.vatTotal ?? 0),
          discountTotal: toFixedStr(input.discountTotal ?? 0),
          cogsTotal: toFixedStr(input.cogsTotal ?? 0),
          refunded: Boolean(input.refunded),
        },
      })
      .returning();

    await tx.delete(saleItems).where(eq(saleItems.saleId, saleRow.id));

    if (Array.isArray(input.items) && input.items.length > 0) {
      await tx.insert(saleItems).values(
        input.items.map((it) => ({
          saleId: saleRow.id,
          productId: it.productId ?? null,
          name: String(it.name || 'Item').slice(0, 200),
          qty: toFixedStr(it.qty, 3),
          unitPrice: toFixedStr(it.unitPrice),
          unitCost: toFixedStr(it.unitCost ?? 0),
          lineTotal: toFixedStr(it.lineTotal),
        }))
      );
    }
    return saleRow;
  });
}

export async function upsertProductPg(
  tenantId: number,
  input: {
    sku: string;
    name: string;
    barcode?: string;
    category?: string;
    unit?: string;
    salePrice: number;
    costPrice?: number;
    stockQty: number;
    minStock?: number;
    active?: boolean;
  }
) {
  const db = getDb();
  const [row] = await db
    .insert(products)
    .values({
      tenantId,
      sku: String(input.sku),
      name: String(input.name || '').slice(0, 200),
      barcode: String(input.barcode || ''),
      category: String(input.category || ''),
      unit: String(input.unit || 'piece'),
      salePrice: toFixedStr(input.salePrice),
      costPrice: toFixedStr(input.costPrice ?? 0),
      stockQty: toFixedStr(input.stockQty, 3),
      minStock: toFixedStr(input.minStock ?? 0, 3),
      active: input.active !== false,
    })
    .onConflictDoUpdate({
      target: [products.tenantId, products.sku],
      set: {
        name: String(input.name || '').slice(0, 200),
        barcode: String(input.barcode || ''),
        category: String(input.category || ''),
        unit: String(input.unit || 'piece'),
        salePrice: toFixedStr(input.salePrice),
        costPrice: toFixedStr(input.costPrice ?? 0),
        stockQty: toFixedStr(input.stockQty, 3),
        minStock: toFixedStr(input.minStock ?? 0, 3),
        active: input.active !== false,
        updatedAt: sql`now()`,
      },
    })
    .returning();
  return row;
}

export async function createPartyPg(
  tenantId: number,
  input: {
    type: string;
    name: string;
    phone?: string;
    creditLimit?: number;
    balance?: number;
    active?: boolean;
  }
) {
  const db = getDb();
  const [row] = await db
    .insert(parties)
    .values({
      tenantId,
      type: String(input.type || 'customer'),
      name: String(input.name || '').slice(0, 200),
      phone: String(input.phone || ''),
      creditLimit: toFixedStr(input.creditLimit ?? 0),
      balance: toFixedStr(input.balance ?? 0),
      active: input.active !== false,
    })
    .returning();
  return row;
}

export async function recordExpensePg(
  tenantId: number,
  input: {
    category: string;
    amount: number;
    expenseDay: string;
    note?: string;
    voided?: boolean;
  }
) {
  const db = getDb();
  const [row] = await db
    .insert(expenses)
    .values({
      tenantId,
      category: String(input.category || 'عام').slice(0, 120),
      amount: toFixedStr(input.amount),
      expenseDay: input.expenseDay,
      note: String(input.note || '').slice(0, 400),
      voided: Boolean(input.voided),
    })
    .returning();
  return row;
}

export async function upsertTaxDocumentPg(
  tenantId: number,
  input: {
    saleId?: number | null;
    docType: string;
    environment: string;
    signerMode: string;
    status: string;
    digestHex?: string;
    submissionUuid?: string;
    errorMessage?: string;
  }
) {
  const db = getDb();
  const [row] = await db
    .insert(etaDocuments)
    .values({
      tenantId,
      saleId: input.saleId ?? null,
      docType: input.docType,
      environment: input.environment,
      signerMode: input.signerMode,
      status: input.status,
      digestHex: String(input.digestHex || ''),
      submissionUuid: String(input.submissionUuid || ''),
      errorMessage: String(input.errorMessage || ''),
    })
    .returning();
  return row;
}

export async function updatePartyBalancePg(tenantId: number, partyId: number, balance: number) {
  const db = getDb();
  const [row] = await db
    .update(parties)
    .set({ balance: toFixedStr(balance) })
    .where(and(eq(parties.tenantId, tenantId), eq(parties.id, partyId)))
    .returning();
  return row || null;
}
