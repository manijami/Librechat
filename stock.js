const router = require("express").Router();
const { STOCK, DAILY_SUMMARY } = require("../data/stubs");
const { success, notFound } = require("../middleware/response");

// ── IMPORTANT: /summary/:storeCode MUST be defined BEFORE /:storeCode ────────
// Otherwise Express matches "summary" as the storeCode parameter

// ── GET /stock/summary/:storeCode ─────────────────────────────────────────────
// get_daily_order_summary
router.get("/summary/:storeCode", (req, res) => {
  const code    = req.params.storeCode.toUpperCase();
  const summary = DAILY_SUMMARY[code];

  if (!summary) {
    return notFound(res, "Store summary", code);
  }

  const total       = summary.total_orders || 1;
  const completed   = summary.orders_by_status.COMPLETED  || 0;
  const failed      = summary.orders_by_status.FAILED      || 0;
  const inProgress  = summary.orders_by_status.IN_PROGRESS || 0;
  const pending     = summary.orders_by_status.PENDING     || 0;

  const enriched = {
    ...summary,
    orders_by_status: {
      Completed:     completed,
      "In Progress": inProgress,
      Failed:        failed,
      Pending:       pending,
    },
    completion_rate: `${Math.round((completed / total) * 100)}%`,
    failure_rate:    `${Math.round((failed    / total) * 100)}%`,
    insights:        generateInsights(summary)
  };

  success(res, enriched, "Daily summary retrieved");
});

// ── GET /stock/:storeCode ─────────────────────────────────────────────────────
// get_stock_availability — all stock for a store
router.get("/:storeCode", (req, res) => {
  const code  = req.params.storeCode.toUpperCase();
  const stock = STOCK[code];
  if (!stock) return notFound(res, "Store stock", code);

  const result = {
    store_code:        code,
    total_skus:        stock.length,
    in_stock_count:    stock.filter(s => s.qty_available > 0).length,
    out_of_stock_count:stock.filter(s => s.qty_available === 0).length,
    items: stock.map(s => ({
      ...s,
      availability: s.qty_available === 0
        ? "OUT OF STOCK"
        : s.qty_available <= 3
        ? `LOW STOCK (${s.qty_available} left)`
        : `AVAILABLE (${s.qty_available} units)`
    }))
  };
  success(res, result, "Stock retrieved successfully");
});

// ── GET /stock/:storeCode/:sku ────────────────────────────────────────────────
// get_stock_availability — specific SKU
router.get("/:storeCode/:sku", (req, res) => {
  const code  = req.params.storeCode.toUpperCase();
  const stock = STOCK[code];
  if (!stock) return notFound(res, "Store", code);

  const item = stock.find(s => s.sku.toUpperCase() === req.params.sku.toUpperCase());
  if (!item) {
    return success(res, {
      store_code:   code,
      sku:          req.params.sku,
      qty_available:0,
      availability: "NOT STOCKED AT THIS STORE",
      suggestion:   "Check nearby stores or order via IOMS inter-store transfer"
    }, "SKU not found at this store");
  }

  success(res, {
    ...item,
    availability: item.qty_available === 0
      ? "OUT OF STOCK"
      : item.qty_available <= 3
      ? `LOW STOCK (${item.qty_available} left)`
      : `AVAILABLE (${item.qty_available} units)`
  }, "Stock item retrieved");
});

// ── Helpers ───────────────────────────────────────────────────────────────────
function generateInsights(summary) {
  const insights  = [];
  const total     = summary.total_orders || 1;
  const failed    = summary.orders_by_status.FAILED      || 0;
  const progress  = summary.orders_by_status.IN_PROGRESS || 0;
  const failRate  = failed / total;

  if (failRate > 0.05)
    insights.push(`⚠️ ${failed} failed orders today (${Math.round(failRate * 100)}%) — investigate system errors`);
  if (progress > 10)
    insights.push(`📋 ${progress} orders still in progress — check for bottlenecks`);

  insights.push(`🏆 Best-selling product: ${summary.top_selling_device}`);
  insights.push(`⏰ Peak trading hour: ${summary.peak_hour}`);
  insights.push(`💰 Total revenue: R${summary.revenue_today.total_rands.toLocaleString()}`);

  return insights;
}

module.exports = router;
