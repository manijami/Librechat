import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import express from "express";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import fetch from "node-fetch";
import { createWorker } from "tesseract.js";
import vegaModule from "vega";
import vegaLite from "vega-lite";
const { createCanvas } = await import("canvas");

// ─────────────────────────────────────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────────────────────────────────────
const BASE_URL         = process.env.MTN_API_BASE_URL  || "http://localhost:3001";
const PORT             = process.env.MCP_PORT          || 5005;
const CHART_PORT       = process.env.CHART_SERVER_PORT || 5006;
const CHART_PUBLIC_URL = process.env.CHART_PUBLIC_URL  || `http://localhost:${CHART_PORT}/charts`;
const CHART_DIR        = "/app/charts";
const CHART_W          = 800;
const CHART_H          = 500;

// ELK Payments
const ELK_URL          = process.env.ELK_URL   || "http://flaselrva101.mtn.co.za:9006";
const ELK_INDEX        = process.env.ELK_INDEX || "paymentstransv1";

// ─────────────────────────────────────────────────────────────────────────────
// HELPERS
// ─────────────────────────────────────────────────────────────────────────────
async function callApi(method, path, body = null) {
  const options = { method, headers: { "Content-Type": "application/json" } };
  if (body) options.body = JSON.stringify(body);
  try {
    const res  = await fetch(`${BASE_URL}${path}`, options);
    return await res.json();
  } catch (err) {
    return { status: "error", message: `API unreachable: ${err.message}` };
  }
}

function textResult(content) {
  return {
    content: [{
      type: "text",
      text: typeof content === "string" ? content : JSON.stringify(content, null, 2)
    }]
  };
}

// ── ELK Helpers ───────────────────────────────────────────────────────────────
async function elkQuery(body, size = 0) {
  try {
    const res = await fetch(`${ELK_URL}/${ELK_INDEX}/_search`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ size, ...body })
    });
    if (!res.ok) {
      const err = await res.text();
      return { status: "error", message: `ELK ${res.status}: ${err.slice(0,300)}` };
    }
    return await res.json();
  } catch (err) {
    return { status: "error", message: `ELK unreachable: ${err.message}` };
  }
}

function dateFilter(from, to) {
  return { range: { createddate: { gte: from, lte: to } } };
}

function fmtRands(cents) {
  if (!cents) return "R0.00";
  return `R${(cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

async function elkBarChart(title, buckets, xLabel, yLabel) {
  const data = buckets
    .map(b => ({ label: String(b.key || "Unknown"), value: b.doc_count || b._value || 0 }))
    .filter(d => d.value > 0)
    .slice(0, 20);
  const spec = {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    width: 560, height: 380,
    title: { text: title, fontSize: 15, fontWeight: "bold", color: "#111", offset: 14 },
    background: "white",
    data: { values: data },
    mark: { type:"bar", color:"#FFCC00", stroke:"#333", strokeWidth:0.5,
            cornerRadiusTopLeft:4, cornerRadiusTopRight:4 },
    encoding: {
      x: { field:"label", type:"ordinal", sort:"-y",
           axis:{ title: xLabel||"", labelAngle:-38, labelFontSize:11, titleFontSize:13 } },
      y: { field:"value", type:"quantitative",
           axis:{ title: yLabel||"Count", labelFontSize:11, titleFontSize:13 }, scale:{zero:true} },
      tooltip:[{ field:"label", title: xLabel||"Category" }, { field:"value", title: yLabel||"Count" }]
    }
  };
  const buf = await renderVegaLite(spec);
  return saveChartAndGetUrl(buf, title);
}

async function elkPieChart(title, buckets) {
  const total = buckets.reduce((s,b) => s + (b.doc_count||0), 0);
  const data  = buckets
    .map(b => ({ label: String(b.key||"Unknown"), value: b.doc_count||0,
                 pct: total > 0 ? Math.round((b.doc_count/total)*100) : 0 }))
    .filter(d => d.value > 0);
  const spec = {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    width: 480, height: 400,
    title: { text: title, fontSize: 15, fontWeight: "bold", color: "#111", offset: 14 },
    background: "white",
    data: { values: data },
    encoding: {
      theta: { field:"value", type:"quantitative", stack:true },
      color: { field:"label", type:"nominal",
               scale:{ range: MTN_COLORS },
               legend:{ title:"", labelFontSize:12, orient:"bottom", columns:2,
                        symbolSize:180, columnPadding:16, rowPadding:6,
                        labelExpr:"datum.label + ': ' + datum.value + ' (' + datum.pct + '%)'"}},
      tooltip:[{ field:"label", title:"Category"}, { field:"value", title:"Count"}, { field:"pct", title:"%"}]
    },
    layer:[
      { mark:{ type:"arc", outerRadius:170, stroke:"white", strokeWidth:2 } },
      { mark:{ type:"text", radius:192, fontSize:12, fontWeight:"bold", color:"#222" },
        encoding:{ text:{ condition:{ test:"datum.pct >= 7", value:{ expr:"datum.pct + '%'" }}, value:"" }}}
    ]
  };
  const buf = await renderVegaLite(spec);
  return saveChartAndGetUrl(buf, title);
}

async function elkStackedBarChart(title, buckets, interval) {
  const data = [];
  for (const b of buckets) {
    const dateStr = new Date(b.key_as_string || b.key).toLocaleDateString("en-ZA");
    for (const sb of (b.by_status?.buckets || [])) {
      data.push({ date: dateStr, status: sb.key, count: sb.doc_count });
    }
  }
  const spec = {
    $schema: "https://vega.github.io/schema/vega-lite/v5.json",
    width: 580, height: 380,
    title: { text: title, fontSize: 15, fontWeight: "bold", color: "#111", offset: 14 },
    background: "white",
    data: { values: data },
    mark: { type:"bar" },
    encoding: {
      x: { field:"date", type:"ordinal",
           axis:{ title: interval||"Date", labelAngle:-38, labelFontSize:10, titleFontSize:13 } },
      y: { field:"count", type:"quantitative",
           axis:{ title:"Transactions", labelFontSize:11, titleFontSize:13 }, scale:{zero:true} },
      color: { field:"status", type:"nominal",
               scale:{ range: MTN_COLORS },
               legend:{ title:"Status", labelFontSize:12, orient:"bottom", columns:2 } },
      tooltip:[{ field:"date", title:"Date"}, { field:"status", title:"Status"}, { field:"count", title:"Count"}]
    }
  };
  const buf = await renderVegaLite(spec);
  return saveChartAndGetUrl(buf, title);
}

// Save chart buffer to disk and return a public URL + markdown image tag
async function saveChartAndGetUrl(buf, title) {
  try {
    if (!fs.existsSync(CHART_DIR)) fs.mkdirSync(CHART_DIR, { recursive: true });
    const filename = `chart-${randomUUID()}.png`;
    const filepath = path.join(CHART_DIR, filename);
    fs.writeFileSync(filepath, buf);
    const url = `${CHART_PUBLIC_URL}/${filename}`;
    return { url, markdown: `![${title}](${url})` };
  } catch (err) {
    console.error("[Chart] Failed to save chart:", err.message);
    return { url: null, markdown: null };
  }
}

// Render a Vega-Lite spec to PNG buffer
async function renderVegaLite(spec) {
  const fullSpec = vegaLite.compile(spec).spec;
  const view = new vegaModule.View(vegaModule.parse(fullSpec), { renderer: "none" });
  await view.runAsync();
  const canvas = await view.toCanvas(2); // 2x pixel ratio for sharp output
  return canvas.toBuffer("image/png");
}

// MTN colour palette for Vega
const MTN_COLORS = ["#FFCC00","#1a1a1a","#888888","#FF6600","#b0b0b0","#3a3a3a"];

// ─────────────────────────────────────────────────────────────────────────────
// MTN BRAND + CHART PALETTE
// ─────────────────────────────────────────────────────────────────────────────
const MTN_YELLOW   = "rgba(255, 204, 0, 0.85)";
const MTN_BLACK    = "rgba(0, 0, 0, 0.85)";
const MTN_GREY     = "rgba(100, 100, 100, 0.85)";
const PALETTE      = [MTN_YELLOW, MTN_BLACK, MTN_GREY,
  "rgba(255,102,0,0.85)", "rgba(180,180,180,0.85)", "rgba(60,60,60,0.85)"];

// ─────────────────────────────────────────────────────────────────────────────
// EMBEDDED KNOWLEDGE BASE
// ─────────────────────────────────────────────────────────────────────────────
const KB = {
  errors: {
    "SBL-EAI-04115":  { system:"Siebel CRM",   desc:"Integration object not found in product catalogue",     cause:"Oracle SOA could not map the order line item to a valid Siebel product catalogue entry", steps:["Delete the failing line item","Re-add using catalogue search — ensure SKU is active","Re-submit the order"], escalate:true },
    "ECW-PAY-0023":   { system:"Ericsson ECW",  desc:"Charging wallet balance insufficient",                  cause:"Customer wallet balance below threshold",                                                steps:["Ask customer to top up","Use alternative payment method (EFT/MoMo)","Retry after top-up"], escalate:false },
    "IOMS-STK-0044":  { system:"IOMS",          desc:"Device SKU not found in store inventory",               cause:"Device not allocated to store or stock record not synced",                               steps:["Check IOMS inventory manually","If device physically present, raise stock sync ticket"], escalate:true },
    "SOA-FAULT-00500":{ system:"Oracle SOA",    desc:"Internal server error on SOA composite",                cause:"Downstream service timeout",                                                             steps:["Retry after 5 minutes","Check SOA EM console","Escalate if persists >15 min"], escalate:true },
    "IBF-PROV-0012":  { system:"IBF",           desc:"MSISDN provisioning failed — subscriber record locked", cause:"Concurrent provisioning locked the subscriber record",                                   steps:["Wait 15 minutes and retry","If locked >1 hour escalate to IBF Operations (ext. 4422)"], escalate:true },
  },
  processes: {
    sim_swap:       "SIM Swap process: 1) Verify customer RICA. 2) Collect old SIM. 3) Issue new SIM with matching ICCID tier. 4) Initiate swap in Siebel. 5) Confirm SMS received within 30 min.",
    provisioning:   "Provisioning flow: Order Capture → Fraud Check → Vetting → SOA Submission → IBF Provisioning → ECW Wallet Setup → SIM Activation. Average 2 hours end-to-end.",
    order_lifecycle:"Order lifecycle: PENDING → IN_PROGRESS → PROVISIONING → COMPLETED. Cancellations only before PROVISIONING stage.",
    rica:           "RICA: Customer must present SA ID or Passport. Verify name, ID number, address. Take photo of ID + customer. Submit via RICA portal. Must be complete before SIM activation.",
  }
};

function searchKB(query) {
  const q = query.toLowerCase();
  const results = [];
  for (const [code, info] of Object.entries(KB.errors)) {
    if (q.includes(code.toLowerCase()) || q.includes(info.system.toLowerCase()))
      results.push({ type:"error", code, ...info });
  }
  for (const [topic, content] of Object.entries(KB.processes)) {
    if (q.includes(topic.replace("_"," ")) || content.toLowerCase().includes(q.split(" ")[0]))
      results.push({ type:"process", topic, content });
  }
  return results.length ? results : [{ type:"not_found", message:"No KB article found. Try a specific error code or process name." }];
}

// ─────────────────────────────────────────────────────────────────────────────
// MCP SERVER — TOOLS
// ─────────────────────────────────────────────────────────────────────────────
function createMcpServer() {
  const server = new Server(
    { name: "mtn-bss-mcp", version: "4.0.0" },
    { capabilities: { tools: {} } }
  );

  // ── Tool List ──────────────────────────────────────────────────────────────
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      // BSS API tools
      { name:"get_order_status",        description:"Get Siebel order status by order ID.",                                          inputSchema:{ type:"object", properties:{ order_id:{ type:"string", description:"Siebel order ID e.g. 1-61352955652" }}, required:["order_id"] }},
      { name:"get_provisioning_status", description:"Check SIM provisioning status by MSISDN.",                                      inputSchema:{ type:"object", properties:{ msisdn:{ type:"string", description:"Mobile number 27XXXXXXXXX" }}, required:["msisdn"] }},
      { name:"get_subscriber_info",     description:"Get full subscriber profile by MSISDN.",                                        inputSchema:{ type:"object", properties:{ msisdn:{ type:"string" }}, required:["msisdn"] }},
      { name:"get_sim_swap_status",     description:"Check SIM swap status. Returns fraud hold warnings if applicable.",             inputSchema:{ type:"object", properties:{ msisdn:{ type:"string" }}, required:["msisdn"] }},
      { name:"initiate_sim_swap",       description:"Initiate a SIM swap for a subscriber.",                                         inputSchema:{ type:"object", properties:{ msisdn:{type:"string"}, new_iccid:{type:"string"}, reason:{type:"string"}, agent_name:{type:"string"}, store_code:{type:"string"} }, required:["msisdn","new_iccid","reason"] }},
      { name:"get_payment_status",      description:"Get payment status by payment_ref OR order_id.",                                inputSchema:{ type:"object", properties:{ payment_ref:{type:"string"}, order_id:{type:"string"} }}},
      { name:"get_stock_availability",  description:"Check device/SIM stock at a store. Optionally filter by SKU.",                  inputSchema:{ type:"object", properties:{ store_code:{type:"string"}, sku:{type:"string"} }, required:["store_code"] }},
      { name:"get_daily_order_summary", description:"Get today's order summary — counts, revenue, insights.",                        inputSchema:{ type:"object", properties:{ store_code:{type:"string"} }, required:["store_code"] }},
      { name:"lookup_error_code",       description:"Look up BSS error code for description, cause and remediation steps.",          inputSchema:{ type:"object", properties:{ error_code:{type:"string"} }, required:["error_code"] }},
      { name:"create_incident",         description:"Raise a ServiceNow incident. Priority 1=Critical(4hr), 2=High(8hr), 3=Medium(24hr), 4=Low(72hr).", inputSchema:{ type:"object", properties:{ short_description:{type:"string"}, description:{type:"string"}, priority:{type:"string",enum:["1","2","3","4"]}, category:{type:"string"}, store_code:{type:"string"}, agent_name:{type:"string"}, affected_system:{type:"string"} }, required:["short_description","description","priority"] }},
      { name:"view_incident",           description:"View ServiceNow incident status by ticket number.",                              inputSchema:{ type:"object", properties:{ ticket_number:{type:"string"} }, required:["ticket_number"] }},
      // OCR tools
      { name:"extract_text_from_image", description:"OCR a screenshot — extracts all visible text including error codes.",           inputSchema:{ type:"object", properties:{ image_base64:{type:"string"}, image_url:{type:"string"} }}},
      { name:"analyse_error_screenshot",description:"Full pipeline: OCR → identify BSS system → lookup error → return remediation. One call does everything.", inputSchema:{ type:"object", properties:{ image_base64:{type:"string"}, image_url:{type:"string"} }}},
      // Chart tools
      { name:"generate_pie_chart",      description:"Generate MTN-branded pie chart as base64 PNG.",                                 inputSchema:{ type:"object", properties:{ title:{type:"string"}, labels:{type:"array",items:{type:"string"}}, values:{type:"array",items:{type:"number"}} }, required:["title","labels","values"] }},
      { name:"generate_bar_chart",      description:"Generate MTN-branded bar chart as base64 PNG.",                                 inputSchema:{ type:"object", properties:{ title:{type:"string"}, x_labels:{type:"array",items:{type:"string"}}, y_values:{type:"array",items:{type:"number"}}, x_label:{type:"string"}, y_label:{type:"string"} }, required:["title","x_labels","y_values"] }},
      { name:"generate_summary_dashboard", description:"Fetch store order summary + auto-generate pie chart in one call.",          inputSchema:{ type:"object", properties:{ store_code:{type:"string"} }, required:["store_code"] }},
      // KB tools
      { name:"search_knowledge_base",   description:"Search MTN KB for error codes, process guides, troubleshooting articles.",     inputSchema:{ type:"object", properties:{ query:{type:"string"} }, required:["query"] }},
      { name:"get_process_guide",       description:"Get step-by-step process guide for: sim_swap, provisioning, order_lifecycle, rica.", inputSchema:{ type:"object", properties:{ topic:{type:"string", enum:["sim_swap","provisioning","order_lifecycle","rica"]} }, required:["topic"] }},
      // ── ELK Payments Analytics Tools ──────────────────────────────────────
      { name:"elk_payment_summary",
        description:"Payment counts & amounts by status (Successful/Unsuccessful/Abandoned/Refunded). Use for: how many payments today/this week, success rate, overall totals.",
        inputSchema:{ type:"object", properties:{
          from:  { type:"string", description:"Date e.g. 'now-7d', 'now/d', '2025-03-01'" },
          to:    { type:"string", description:"Date e.g. 'now', 'now/d', '2025-03-31'" },
          chart: { type:"boolean", description:"Include pie chart (default true)" }
        }, required:["from","to"] }
      },
      { name:"elk_payment_by_source",
        description:"Break down payments by source system (Web Recharges / NG App / Legacy App / WhatsApp / MoMo App / USSD / Siebel CRM / MTN Play etc.). Bar chart included.",
        inputSchema:{ type:"object", properties:{
          from:   { type:"string" },
          to:     { type:"string" },
          status: { type:"string", description:"Optional filter: 'Payment Successful', 'Payment Unsuccessful', 'User Abandoned', 'Refunded'" },
          chart:  { type:"boolean" }
        }, required:["from","to"] }
      },
      { name:"elk_failure_analysis",
        description:"Analyse payment failures. group_by: failureType=Technical/Usability/Risk/Fraud/Unsupported, failureSource=User/Bank/MTN/Mastercard/Paygate, businessFailedReason=human-readable reason.",
        inputSchema:{ type:"object", properties:{
          from:       { type:"string" },
          to:         { type:"string" },
          group_by:   { type:"string", enum:["failureType","failureSource","businessFailedReason"] },
          chart_type: { type:"string", enum:["bar","pie"] },
          top_n:      { type:"number", description:"Top N results (default 10)" }
        }, required:["from","to","group_by"] }
      },
      { name:"elk_payment_trend",
        description:"Payment volume trend over time. Returns stacked bar chart by status. Use for: daily/weekly trend, how have payments changed over time.",
        inputSchema:{ type:"object", properties:{
          from:     { type:"string" },
          to:       { type:"string" },
          interval: { type:"string", enum:["hour","day","week","month"] },
          status:   { type:"string", description:"Optional filter by businessStatusv1" },
          chart:    { type:"boolean" }
        }, required:["from","to","interval"] }
      },
      { name:"elk_payment_lookup",
        description:"Look up a specific payment record by reference number, order ID, transaction ID or customer MSISDN. Returns full payment detail including failure reason.",
        inputSchema:{ type:"object", properties:{
          payment_ref:    { type:"string", description:"paymentreferencenumber" },
          order_id:       { type:"string" },
          transaction_id: { type:"string" },
          msisdn:         { type:"string", description:"Customer MSISDN e.g. 27831234567" },
          cust_id:        { type:"string" },
          from:           { type:"string" },
          to:             { type:"string" }
        }}
      },
      { name:"elk_revenue_summary",
        description:"Total revenue (in Rands) from successful payments, grouped by payment instrument, source system, product (paidFor) or card type. Bar chart included.",
        inputSchema:{ type:"object", properties:{
          from:     { type:"string" },
          to:       { type:"string" },
          group_by: { type:"string", enum:["businessPaymentInstrument","businessSourceSystem","paidFor","cardtype","orderdescription"] },
          chart:    { type:"boolean" }
        }, required:["from","to","group_by"] }
      },
      { name:"elk_bank_analysis",
        description:"Analyse payment success/failure rates per customer bank. Identify which banks are causing the most failures. Bar chart included.",
        inputSchema:{ type:"object", properties:{
          from:  { type:"string" },
          to:    { type:"string" },
          top_n: { type:"number", description:"Top N banks to show (default 10)" },
          chart: { type:"boolean" }
        }, required:["from","to"] }
      },
      { name:"elk_raw_query",
        description:"Run a custom Elasticsearch DSL query on the payments index. Use for complex ad-hoc analysis.",
        inputSchema:{ type:"object", properties:{
          query: { type:"object", description:"Full ES DSL body" },
          size:  { type:"number", description:"Hits to return (default 0 for agg-only)" }
        }, required:["query"] }
      },
    ]
  }));

  // ── Tool Handlers ──────────────────────────────────────────────────────────
  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    try {

      // ── BSS API ────────────────────────────────────────────────────────────
      if (name === "get_order_status")
        return textResult(await callApi("GET", `/api/orders/${args.order_id}`));

      if (name === "get_provisioning_status")
        return textResult(await callApi("GET", `/api/subscribers/${args.msisdn}/provisioning`));

      if (name === "get_subscriber_info")
        return textResult(await callApi("GET", `/api/subscribers/${args.msisdn}`));

      if (name === "get_sim_swap_status")
        return textResult(await callApi("GET", `/api/subscribers/${args.msisdn}/simswap`));

      if (name === "initiate_sim_swap")
        return textResult(await callApi("POST", `/api/subscribers/${args.msisdn}/simswap`, {
          new_iccid: args.new_iccid, reason: args.reason,
          agent_name: args.agent_name || "", store_code: args.store_code || ""
        }));

      if (name === "get_payment_status") {
        if (args.payment_ref) return textResult(await callApi("GET", `/api/payments/${args.payment_ref}`));
        if (args.order_id)    return textResult(await callApi("GET", `/api/payments/order/${args.order_id}`));
        return textResult({ status:"error", message:"Provide payment_ref or order_id" });
      }

      if (name === "get_stock_availability") {
        const path = args.sku
          ? `/api/stock/${args.store_code}/${args.sku}`
          : `/api/stock/${args.store_code}`;
        return textResult(await callApi("GET", path));
      }

      if (name === "get_daily_order_summary")
        return textResult(await callApi("GET", `/api/stock/summary/${args.store_code}`));

      if (name === "lookup_error_code")
        return textResult(await callApi("GET", `/api/incidents/errors/${args.error_code}`));

      if (name === "create_incident")
        return textResult(await callApi("POST", "/api/incidents", {
          short_description: args.short_description,
          description:       args.description,
          priority:          args.priority,
          category:          args.category || "Software",
          store_code:        args.store_code || "",
          agent_name:        args.agent_name || "",
          affected_system:   args.affected_system || ""
        }));

      if (name === "view_incident")
        return textResult(await callApi("GET", `/api/incidents/${args.ticket_number}`));

      // ── OCR ────────────────────────────────────────────────────────────────
      if (name === "extract_text_from_image") {
        const worker = await createWorker("eng");
        let input;
        if (args.image_base64)    input = Buffer.from(args.image_base64, "base64");
        else if (args.image_url) { const r = await fetch(args.image_url); input = Buffer.from(await r.arrayBuffer()); }
        else return textResult({ status:"error", message:"Provide image_base64 or image_url" });
        const { data } = await worker.recognize(input);
        await worker.terminate();
        return textResult({ status:"success", extracted_text: data.text, confidence: Math.round(data.confidence) });
      }

      if (name === "analyse_error_screenshot") {
        const worker = await createWorker("eng");
        let input;
        if (args.image_base64)    input = Buffer.from(args.image_base64, "base64");
        else if (args.image_url) { const r = await fetch(args.image_url); input = Buffer.from(await r.arrayBuffer()); }
        else return textResult({ status:"error", message:"Provide image_base64 or image_url" });
        const { data } = await worker.recognize(input);
        await worker.terminate();
        const text = data.text;
        const patterns = [
          { re:/SBL-[A-Z]+-\d+/,   system:"Siebel CRM" },
          { re:/ECW-[A-Z]+-\d+/,   system:"Ericsson ECW" },
          { re:/IOMS-[A-Z]+-\d+/,  system:"IOMS" },
          { re:/SOA-[A-Z]+-\d+/,   system:"Oracle SOA" },
          { re:/IBF-[A-Z]+-\d+/,   system:"IBF" },
          { re:/FAULT|SoapFault/,   system:"Oracle SOA" },
        ];
        let code = null, system = "Unknown";
        for (const p of patterns) {
          const m = text.match(p.re);
          if (m) { code = m[0]; system = p.system; break; }
        }
        const kb = code && KB.errors[code] ? KB.errors[code] : null;
        return textResult({
          status: "success", ocr_text: text, confidence: Math.round(data.confidence),
          detected_system: system, detected_code: code,
          remediation: kb
            ? { description: kb.desc, root_cause: kb.cause, steps: kb.steps, escalate: kb.escalate }
            : { description:"Error code not found in KB", root_cause:"Manual investigation needed", steps:["Note the full error","Retry the operation","Raise a ServiceNow ticket if persists"], escalate:true }
        });
      }

      // ── CHARTS ─────────────────────────────────────────────────────────────
      if (name === "generate_pie_chart") {
        const total = args.values.reduce((a,b)=>a+b,0);
        const vegaData = args.labels.map((l,i) => ({
          label: l.replace(/[^\x00-\x7F]/g,"").trim(),
          value: args.values[i],
          pct:   total > 0 ? Math.round((args.values[i]/total)*100) : 0
        }));
        const spec = {
          $schema: "https://vega.github.io/schema/vega-lite/v5.json",
          width: 500, height: 400,
          title: { text: args.title, fontSize: 18, fontWeight: "bold", color: "#111", offset: 16 },
          background: "white",
          data: { values: vegaData },
          encoding: {
            theta: { field:"value", type:"quantitative", stack:true },
            color: { field:"label", type:"nominal", scale:{ range: MTN_COLORS },
                     legend:{ title:"Status", titleFontSize:13, labelFontSize:12,
                              orient:"bottom", columns:2, symbolSize:150 } },
            tooltip: [
              { field:"label", title:"Status" },
              { field:"value", title:"Orders" },
              { field:"pct",   title:"%" }
            ]
          },
          layer: [
            { mark: { type:"arc", outerRadius:180, stroke:"white", strokeWidth:2 } },
            { mark: { type:"text", radius:210, fontSize:12, fontWeight:"bold", color:"#333" },
              encoding: { text: { field:"pct", type:"quantitative", format:"d",
                                  condition: { test:"datum.pct > 5", value:{ expr:"datum.pct + \"%\"" } } } } }
          ]
        };
        const buf = await renderVegaLite(spec);
        const { url, markdown } = await saveChartAndGetUrl(buf, args.title);
        if (!url) return textResult({ status:"error", message:"Failed to save chart" });
        return textResult(`## Chart: ${args.title}\n\n${markdown}\n\n[Open in new tab](${url})`);
      }

      if (name === "generate_bar_chart") {
        const vegaData = args.x_labels.map((l,i) => ({
          label: l.replace(/[^\x00-\x7F]/g,"").trim(),
          value: args.y_values[i]
        }));
        const spec = {
          $schema: "https://vega.github.io/schema/vega-lite/v5.json",
          width: 500, height: 350,
          title: { text: args.title, fontSize:18, fontWeight:"bold", color:"#111", offset:16 },
          background: "white",
          data: { values: vegaData },
          mark: { type:"bar", color:"#FFCC00", stroke:"#1a1a1a", strokeWidth:0.5, cornerRadiusTopLeft:4, cornerRadiusTopRight:4 },
          encoding: {
            x: { field:"label", type:"ordinal", axis:{ title: args.x_label||"", labelFontSize:12, titleFontSize:13 } },
            y: { field:"value", type:"quantitative", axis:{ title: args.y_label||"Count", labelFontSize:12, titleFontSize:13 }, scale:{ zero:true } },
            tooltip: [{ field:"label", title:"Category" }, { field:"value", title: args.y_label||"Count" }]
          }
        };
        const buf = await renderVegaLite(spec);
        const { url, markdown } = await saveChartAndGetUrl(buf, args.title);
        if (!url) return textResult({ status:"error", message:"Failed to save chart" });
        return textResult(`## Chart: ${args.title}\n\n${markdown}\n\n[Open in new tab](${url})`);
      }

      if (name === "generate_summary_dashboard") {
        const resp = await callApi("GET", `/api/stock/summary/${args.store_code}`);
        if (resp.status === "error") return textResult(resp);
        const s = resp.data;
        const byStatus = s.orders_by_status;
        const labels   = Object.keys(byStatus);
        const values   = Object.values(byStatus);
        const total    = s.total_orders || values.reduce((a,b)=>a+b,0);

        const icons = { "Completed":"✅","COMPLETED":"✅","In Progress":"🔄","IN_PROGRESS":"🔄","Failed":"❌","FAILED":"❌","Pending":"⏳","PENDING":"⏳","Cancelled":"🚫","CANCELLED":"🚫" };

        const rows = labels.map((l, i) => {
          const icon = icons[l] || "•";
          const pct  = total > 0 ? Math.round((values[i]/total)*100) : 0;
          const bar  = "█".repeat(Math.round(pct/5)) + "░".repeat(20-Math.round(pct/5));
          return `| ${icon} ${l.padEnd(14)} | ${String(values[i]).padStart(5)} | ${String(pct).padStart(3)}% | ${bar} |`;
        });

        const failedCount   = byStatus["Failed"] || byStatus["FAILED"] || 0;
        const progressCount = byStatus["In Progress"] || byStatus["IN_PROGRESS"] || 0;
        const failedPct     = total > 0 ? Math.round((failedCount/total)*100) : 0;
        const alerts = [];
        if (failedPct > 5)       alerts.push(`⚠️  **ALERT:** Failed orders at ${failedPct}% — exceeds 5% threshold. Investigation required.`);
        if (progressCount > 15)  alerts.push(`📋 **ALERT:** ${progressCount} orders In Progress — possible bottleneck.`);
        if (alerts.length === 0) alerts.push(`✅ All metrics within normal thresholds.`);

        const rev = s.revenue_today || {};
        const revenueRows = rev.total_rands
          ? `| 💰 Total Revenue | R${rev.total_rands.toLocaleString()} |\n| 📱 Device Sales  | R${(rev.device_sales||0).toLocaleString()} |\n| 🔌 Airtime/Data  | R${(rev.airtime_data||0).toLocaleString()} |\n| 🔄 SIM Swaps     | R${(rev.sim_swaps||0).toLocaleString()} |`
          : `| 💰 Total Revenue | R0 |`;

        const completionRate = s.completion_rate || (total > 0 ? Math.round(((byStatus["Completed"]||byStatus["COMPLETED"]||0)/total)*100)+"%" : "N/A");

        // ── Generate Vega pie chart ───────────────────────────────────────
        let chartSection = "";
        try {
          const vegaData = labels.map((l,i) => ({
            label: l.replace(/[^\x00-\x7F]/g,"").trim(),
            value: values[i],
            pct:   total > 0 ? Math.round((values[i]/total)*100) : 0
          }));
          const spec = {
            $schema: "https://vega.github.io/schema/vega-lite/v5.json",
            width: 500, height: 400,
            title: {
              text: [`${s.store_name} — Order Status`, `Total: ${total} orders | ${s.report_date}`],
              fontSize: 16, fontWeight: "bold", color: "#111", offset: 16
            },
            background: "white",
            data: { values: vegaData },
            encoding: {
              theta: { field:"value", type:"quantitative", stack:true },
              color: {
                field: "label", type:"nominal",
                scale: { range: MTN_COLORS },
                legend: { title:"Status", titleFontSize:13, labelFontSize:13,
                          orient:"bottom", columns:2, symbolSize:200,
                          labelExpr:"datum.label + ': ' + datum.value + ' (' + datum.pct + '%)'",
                          columnPadding:20, rowPadding:8 }
              },
              tooltip: [
                { field:"label", title:"Status" },
                { field:"value", title:"Orders" },
                { field:"pct",   title:"%" }
              ]
            },
            layer: [
              { mark: { type:"arc", outerRadius:180, stroke:"white", strokeWidth:2 } },
              { mark: { type:"text", radius:205, fontSize:13, fontWeight:"bold", color:"#222" },
                encoding: { text: { condition: { test:"datum.pct >= 8",
                  value: { expr:"datum.pct + '%'" } }, value:"" } } }
            ]
          };
          const buf = await renderVegaLite(spec);
          const { url, markdown: chartMd } = await saveChartAndGetUrl(buf, `${s.store_name} Order Status`);
          if (chartMd) chartSection = `\n---\n### Order Status Chart\n\n${chartMd}\n`;
        } catch(e) {
          console.error("[Chart] Could not generate chart:", e.message);
        }

        const markdown = [
          `## 📊 ${s.store_name} — Daily Summary`,
          `**Date:** ${s.report_date} | **Store:** ${args.store_code}`,
          ``,
          `---`,
          `### 🗂️ Order Status Breakdown`,
          `| Status           | Count |  %   | Distribution         |`,
          `|------------------|-------|------|----------------------|`,
          ...rows,
          `| **TOTAL**        | **${total}** |      |                      |`,
          chartSection,
          `---`,
          `### 💵 Revenue`,
          `| Metric           | Value |`,
          `|------------------|-------|`,
          revenueRows,
          ``,
          `---`,
          `### 🏪 Store Highlights`,
          `| Metric          | Value |`,
          `|-----------------|-------|`,
          `| 🏆 Top Seller   | ${s.top_selling_device || "N/A"} |`,
          `| ⏰ Peak Hour    | ${s.peak_hour || "N/A"} |`,
          `| 📈 Completion   | ${completionRate} |`,
          ``,
          `---`,
          `### 💡 Insights`,
          ...(s.insights||[]).map(i => `- ${i}`),
          ``,
          `---`,
          `### 🚨 Status`,
          ...alerts
        ].join("\n");

        return textResult(markdown);
      }

      // ── KB ─────────────────────────────────────────────────────────────────
      if (name === "search_knowledge_base")
        return textResult({ status:"success", query: args.query, results: searchKB(args.query) });

      if (name === "get_process_guide") {
        const c = KB.processes[args.topic];
        return c
          ? textResult({ status:"success", topic: args.topic, content: c, source:"MTN Internal KB" })
          : textResult({ status:"error", message:`No guide found for: ${args.topic}` });
      }

      // ══════════════════════════════════════════════════════════════════════
      // ELK PAYMENTS ANALYTICS TOOLS
      // ══════════════════════════════════════════════════════════════════════

      // ── elk_payment_summary ────────────────────────────────────────────────
      if (name === "elk_payment_summary") {
        const { from, to, chart = true } = args;
        const resp = await elkQuery({
          query: { bool: { filter: [dateFilter(from, to)] } },
          aggs: {
            by_status:          { terms: { field: "businessStatusv1", size: 10 },
                                  aggs: { total_amount: { sum: { field: "totalamount" } } } },
            grand_total_amount: { sum: { field: "totalamount" } }
          }
        });
        if (resp.status === "error") return textResult(resp);

        const buckets  = resp.aggregations?.by_status?.buckets || [];
        const grandAmt = resp.aggregations?.grand_total_amount?.value || 0;
        const grandCnt = resp.hits?.total?.value || 0;

        const statusIcon = k =>
          k === "Payment Successful"   ? "SUCCESS  " :
          k === "Payment Unsuccessful" ? "FAILED   " :
          k === "User Abandoned"       ? "ABANDONED" : "REFUNDED ";

        const rows = buckets.map(b => {
          const pct = grandCnt > 0 ? Math.round((b.doc_count/grandCnt)*100) : 0;
          return `| ${statusIcon(b.key)} | ${b.doc_count.toLocaleString().padStart(8)} | ${String(pct).padStart(3)}% | ${fmtRands(b.total_amount?.value).padStart(16)} |`;
        });

        const successCnt  = buckets.find(b=>b.key==="Payment Successful")?.doc_count || 0;
        const successRate = grandCnt > 0 ? Math.round((successCnt/grandCnt)*100) : 0;
        const alert = successRate < 70
          ? `
> **ALERT:** Success rate ${successRate}% is BELOW the 70% threshold. Escalation may be required.`
          : `
> Success rate ${successRate}% is within normal range.`;

        let chartMd = "";
        if (chart && buckets.length > 0) {
          const { markdown } = await elkPieChart(`Payment Status  ${from} to ${to}`, buckets);
          if (markdown) chartMd = `
---
${markdown}
`;
        }

        return textResult([
          `## MTN Payments Summary  |  ${from}  →  ${to}`,
          `**Total Transactions:** ${grandCnt.toLocaleString()}   **Total Amount:** ${fmtRands(grandAmt)}   **Success Rate:** ${successRate}%`,
          ``,
          `| Status    |    Count |    % |           Amount |`,
          `|-----------|----------|------|------------------|`,
          ...rows,
          `| **TOTAL** | **${grandCnt.toLocaleString()}** |      | **${fmtRands(grandAmt)}** |`,
          alert,
          chartMd
        ].join("
"));
      }

      // ── elk_payment_by_source ──────────────────────────────────────────────
      if (name === "elk_payment_by_source") {
        const { from, to, status, chart = true } = args;
        const filters = [dateFilter(from, to)];
        if (status) filters.push({ term: { "businessStatusv1": status } });

        const resp = await elkQuery({
          query: { bool: { filter: filters } },
          aggs: {
            by_source: {
              terms: { field: "businessSourceSystem", size: 25 },
              aggs: {
                total_amount: { sum: { field: "totalamount" } },
                successful:   { filter: { term: { "businessStatusv1": "Payment Successful" } } },
                failed:       { filter: { term: { "businessStatusv1": "Payment Unsuccessful" } } }
              }
            }
          }
        });
        if (resp.status === "error") return textResult(resp);

        const buckets  = resp.aggregations?.by_source?.buckets || [];
        const grandCnt = buckets.reduce((s,b)=>s+b.doc_count,0);

        const rows = buckets.map(b => {
          const pct       = grandCnt > 0 ? Math.round((b.doc_count/grandCnt)*100) : 0;
          const successR  = b.doc_count > 0 ? Math.round(((b.successful?.doc_count||0)/b.doc_count)*100) : 0;
          const indicator = successR >= 80 ? "OK " : successR >= 60 ? "WARN" : "LOW";
          return `| ${b.key.slice(0,32).padEnd(32)} | ${b.doc_count.toLocaleString().padStart(8)} | ${String(pct).padStart(3)}% | ${fmtRands(b.total_amount?.value).padStart(14)} | ${indicator} ${String(successR).padStart(3)}% |`;
        });

        let chartMd = "";
        if (chart && buckets.length > 0) {
          const { markdown } = await elkBarChart(
            `Payments by Source${status ? " — "+status : ""}  (${from} to ${to})`,
            buckets, "Source System", "Transactions"
          );
          if (markdown) chartMd = `
---
${markdown}
`;
        }

        return textResult([
          `## Payments by Source System  |  ${from}  →  ${to}${status ? "  |  "+status : ""}`,
          ``,
          `| Source System                    |    Count |    % |         Amount | Success % |`,
          `|----------------------------------|----------|------|----------------|-----------|`,
          ...rows,
          chartMd
        ].join("
"));
      }

      // ── elk_failure_analysis ───────────────────────────────────────────────
      if (name === "elk_failure_analysis") {
        const { from, to, group_by, chart_type = "bar", top_n = 10 } = args;
        const resp = await elkQuery({
          query: { bool: { filter: [
            dateFilter(from, to),
            { term: { "businessStatusv1": "Payment Unsuccessful" } }
          ]}},
          aggs: { breakdown: { terms: { field: group_by, size: top_n } } }
        });
        if (resp.status === "error") return textResult(resp);

        const buckets  = resp.aggregations?.breakdown?.buckets || [];
        const grandCnt = buckets.reduce((s,b)=>s+b.doc_count,0);
        const colLabel = group_by === "failureType"         ? "Failure Category" :
                         group_by === "failureSource"       ? "Responsible Party" :
                                                              "Failure Reason";

        const rows = buckets.map((b,i) => {
          const pct = grandCnt > 0 ? Math.round((b.doc_count/grandCnt)*100) : 0;
          const bar = "#".repeat(Math.round(pct/5)).padEnd(20,".");
          return `| ${String(i+1).padStart(2)} | ${b.key.slice(0,48).padEnd(48)} | ${b.doc_count.toLocaleString().padStart(7)} | ${String(pct).padStart(3)}% | ${bar} |`;
        });

        let chartMd = "";
        if (buckets.length > 0) {
          if (chart_type === "pie") {
            const { markdown } = await elkPieChart(`${colLabel}  (${from} to ${to})`, buckets);
            if (markdown) chartMd = `
---
${markdown}
`;
          } else {
            const { markdown } = await elkBarChart(
              `${colLabel}  (${from} to ${to})`, buckets, colLabel, "Failed Transactions"
            );
            if (markdown) chartMd = `
---
${markdown}
`;
          }
        }

        return textResult([
          `## Failure Analysis — ${colLabel}  |  ${from}  →  ${to}`,
          `**Total Failed Payments: ${grandCnt.toLocaleString()}**`,
          ``,
          `|  # | ${colLabel.padEnd(48)} |   Count |    % | Distribution         |`,
          `|----|--------------------------------------------------|---------|------|----------------------|`,
          ...rows,
          chartMd
        ].join("
"));
      }

      // ── elk_payment_trend ──────────────────────────────────────────────────
      if (name === "elk_payment_trend") {
        const { from, to, interval, status, chart = true } = args;
        const filters = [dateFilter(from, to)];
        if (status) filters.push({ term: { "businessStatusv1": status } });

        const resp = await elkQuery({
          query: { bool: { filter: filters } },
          aggs: {
            over_time: {
              date_histogram: { field: "createddate", calendar_interval: interval,
                               min_doc_count: 0, extended_bounds: { min: from, max: to } },
              aggs: {
                by_status: { terms: { field: "businessStatusv1", size: 5 } },
                total_amt: { sum:   { field: "totalamount" } }
              }
            }
          }
        });
        if (resp.status === "error") return textResult(resp);

        const buckets = (resp.aggregations?.over_time?.buckets || []).filter(b => b.doc_count > 0);

        const rows = buckets.map(b => {
          const d   = new Date(b.key_as_string || b.key).toLocaleDateString("en-ZA");
          const amt = fmtRands(b.total_amt?.value || 0);
          const parts = (b.by_status?.buckets||[]).map(s =>
            `${s.key.replace("Payment ","").replace("User ","")}: ${s.doc_count}`
          ).join("  |  ");
          return `| ${d.padEnd(12)} | ${b.doc_count.toLocaleString().padStart(8)} | ${amt.padStart(14)} | ${parts} |`;
        });

        let chartMd = "";
        if (chart && buckets.length > 0) {
          const { markdown } = await elkStackedBarChart(
            `Payment Trend by ${interval}${status ? " — "+status : ""}  (${from} to ${to})`,
            buckets, interval
          );
          if (markdown) chartMd = `
---
${markdown}
`;
        }

        return textResult([
          `## Payment Trend — ${interval}ly  |  ${from}  →  ${to}${status ? "  |  "+status : ""}`,
          ``,
          `| Date         |    Count |         Amount | Breakdown by Status |`,
          `|--------------|----------|----------------|---------------------|`,
          ...rows,
          chartMd
        ].join("
"));
      }

      // ── elk_payment_lookup ─────────────────────────────────────────────────
      if (name === "elk_payment_lookup") {
        const { payment_ref, order_id, transaction_id, msisdn, cust_id, from, to } = args;
        const clauses = [];
        if (payment_ref)    clauses.push({ term: { "paymentreferencenumber.keyword": payment_ref } });
        if (order_id)       clauses.push({ term: { "orderid.keyword": order_id } });
        if (transaction_id) clauses.push({ term: { "transactionid.keyword": transaction_id } });
        if (msisdn)         clauses.push({ term: { "communicationvalue.keyword": msisdn } });
        if (cust_id)        clauses.push({ term: { "cust_id_value.keyword": cust_id } });

        if (clauses.length === 0)
          return textResult({ status:"error", message:"Provide at least one: payment_ref, order_id, transaction_id, msisdn, or cust_id" });

        const filters = [...clauses];
        if (from && to) filters.push(dateFilter(from, to));

        const resp = await elkQuery({ query: { bool: { filter: filters } } }, 10);
        if (resp.status === "error") return textResult(resp);

        const hits = resp.hits?.hits || [];
        if (hits.length === 0)
          return textResult("No payment records found matching the search criteria.");

        const cards = hits.map((h,idx) => {
          const s = h._source;
          const date    = s.createddate ? new Date(s.createddate).toLocaleString("en-ZA") : "N/A";
          const bStatus = s.businessStatusv1 || s.paymentstatus || "N/A";
          const amount  = s.totalamount ? fmtRands(s.totalamount) : "N/A";
          const lines   = [
            `### Record ${idx+1} of ${hits.length}`,
            `| Field | Value |`,
            `|-------|-------|`,
            `| **Payment Ref** | ${s.paymentreferencenumber||"N/A"} |`,
            `| **Transaction ID** | ${s.transactionid||"N/A"} |`,
            `| **Order ID** | ${s.orderid||"N/A"} |`,
            `| **Date / Time** | ${date} |`,
            `| **Status** | **${bStatus}** |`,
            `| **Amount** | ${amount} |`,
            `| **Source System** | ${s.businessSourceSystem||s.assourcesystem||"N/A"} |`,
            `| **Product** | ${s.orderdescription||"N/A"} |`,
            `| **Payment Method** | ${s.businessPaymentInstrument||s.paymentinstruments||"N/A"} |`,
            `| **Card Type** | ${s.cardtype||"N/A"} |`,
            `| **Customer Bank** | ${s.card_customer_bank_name||"N/A"} |`,
            `| **MSISDN** | ${s.communicationvalue||"N/A"} |`,
            `| **Customer ID** | ${s.cust_id_value||"N/A"} |`,
          ];
          if (bStatus === "Payment Unsuccessful") {
            lines.push(`| **Failure Reason** | ${s.businessFailedReason||s.cardfailedreason||"N/A"} |`);
            lines.push(`| **Failure Type** | ${s.failureType||"N/A"} |`);
            lines.push(`| **Responsible** | ${s.failureSource||"N/A"} |`);
          }
          return lines.join("
");
        });

        return textResult([`## Payment Lookup — ${hits.length} record(s) found`, ...cards].join("

"));
      }

      // ── elk_revenue_summary ────────────────────────────────────────────────
      if (name === "elk_revenue_summary") {
        const { from, to, group_by, chart = true } = args;
        const resp = await elkQuery({
          query: { bool: { filter: [
            dateFilter(from, to),
            { term: { "businessStatusv1": "Payment Successful" } }
          ]}},
          aggs: {
            by_dim: {
              terms: { field: group_by, size: 20 },
              aggs: {
                total_amount: { sum: { field: "totalamount" } },
                avg_amount:   { avg: { field: "totalamount" } }
              }
            },
            grand_total: { sum: { field: "totalamount" } }
          }
        });
        if (resp.status === "error") return textResult(resp);

        const buckets  = resp.aggregations?.by_dim?.buckets || [];
        const grandAmt = resp.aggregations?.grand_total?.value || 0;
        const label    = { businessPaymentInstrument:"Payment Instrument",
                           businessSourceSystem:"Source System",
                           paidFor:"Product / Purpose",
                           cardtype:"Card Type",
                           orderdescription:"Order Description" }[group_by] || group_by;

        const sorted = [...buckets].sort((a,b)=>(b.total_amount?.value||0)-(a.total_amount?.value||0));
        const rows   = sorted.map(b => {
          const amt = b.total_amount?.value || 0;
          const avg = b.avg_amount?.value   || 0;
          const pct = grandAmt > 0 ? Math.round((amt/grandAmt)*100) : 0;
          return `| ${b.key.slice(0,38).padEnd(38)} | ${b.doc_count.toLocaleString().padStart(7)} | ${fmtRands(amt).padStart(16)} | ${String(pct).padStart(3)}% | ${fmtRands(avg).padStart(12)} |`;
        });

        let chartMd = "";
        if (chart && sorted.length > 0) {
          const revBuckets = sorted.map(b=>({ key:b.key, doc_count: Math.round((b.total_amount?.value||0)/100) }));
          const { markdown } = await elkBarChart(
            `Revenue by ${label}  (${from} to ${to})`, revBuckets, label, "Revenue (R)"
          );
          if (markdown) chartMd = `
---
${markdown}
`;
        }

        return textResult([
          `## Revenue by ${label}  |  ${from}  →  ${to}`,
          `**Total Successful Revenue: ${fmtRands(grandAmt)}**  (${resp.hits?.total?.value?.toLocaleString() || "?"} transactions)`,
          ``,
          `| ${label.padEnd(38)} |   Count |          Revenue |    % |      Avg Amount |`,
          `|${"-".repeat(40)}|---------|------------------|------|-----------------|`,
          ...rows,
          chartMd
        ].join("
"));
      }

      // ── elk_bank_analysis ──────────────────────────────────────────────────
      if (name === "elk_bank_analysis") {
        const { from, to, top_n = 10, chart = true } = args;
        const resp = await elkQuery({
          query: { bool: { filter: [dateFilter(from, to)] } },
          aggs: {
            by_bank: {
              terms: { field: "card_customer_bank_name.keyword", size: top_n },
              aggs: {
                by_status:    { terms: { field: "businessStatusv1", size: 5 } },
                total_amount: { sum:   { field: "totalamount" } }
              }
            }
          }
        });
        if (resp.status === "error") return textResult(resp);

        const buckets = resp.aggregations?.by_bank?.buckets || [];
        const rows    = buckets.map(b => {
          const smap     = {};
          (b.by_status?.buckets||[]).forEach(s => smap[s.key] = s.doc_count);
          const success  = smap["Payment Successful"]   || 0;
          const failed   = smap["Payment Unsuccessful"] || 0;
          const abandoned= smap["User Abandoned"]       || 0;
          const rate     = b.doc_count > 0 ? Math.round((success/b.doc_count)*100) : 0;
          const flag     = rate >= 80 ? "GOOD" : rate >= 60 ? "WARN" : "LOW!";
          return `| ${b.key.slice(0,30).padEnd(30)} | ${b.doc_count.toLocaleString().padStart(7)} | ${success.toLocaleString().padStart(9)} | ${failed.toLocaleString().padStart(7)} | ${abandoned.toLocaleString().padStart(9)} | ${flag} ${String(rate).padStart(3)}% |`;
        });

        let chartMd = "";
        if (chart && buckets.length > 0) {
          const rateBuckets = buckets.map(b => {
            const success = (b.by_status?.buckets||[]).find(s=>s.key==="Payment Successful")?.doc_count||0;
            return { key: b.key, doc_count: b.doc_count > 0 ? Math.round((success/b.doc_count)*100) : 0 };
          });
          const { markdown } = await elkBarChart(
            `Success Rate by Bank  (${from} to ${to})`, rateBuckets, "Bank", "Success Rate %"
          );
          if (markdown) chartMd = `
---
${markdown}
`;
        }

        return textResult([
          `## Bank Analysis  |  ${from}  →  ${to}`,
          ``,
          `| Bank                           |   Total | Successful |  Failed | Abandoned | Rate      |`,
          `|--------------------------------|---------|------------|---------|-----------|-----------|`,
          ...rows,
          chartMd
        ].join("
"));
      }

      // ── elk_raw_query ──────────────────────────────────────────────────────
      if (name === "elk_raw_query") {
        const resp = await elkQuery(args.query, args.size || 0);
        if (resp.status === "error") return textResult(resp);
        const total = resp.hits?.total?.value || 0;
        const hits  = resp.hits?.hits || [];
        const aggs  = resp.aggregations;
        let out = `**Total matching documents:** ${total.toLocaleString()}

`;
        if (aggs) out += `**Aggregations:**
\`\`\`json
${JSON.stringify(aggs, null, 2)}
\`\`\`
`;
        if (hits.length > 0) {
          out += `**Sample hits (${hits.length}):**
`;
          hits.slice(0,5).forEach((h,i) => { out += `
**[${i+1}]** \`\`\`json
${JSON.stringify(h._source, null, 2)}
\`\`\`
`; });
        }
        return textResult(out);
      }

      return textResult({ status:"error", message:`Unknown tool: ${name}` });

    } catch (err) {
      return { content:[{ type:"text", text: JSON.stringify({ status:"error", message: err.message }) }], isError:true };
    }
  });

  return server;
}

// ─────────────────────────────────────────────────────────────────────────────
// EXPRESS + SSE TRANSPORT
// ─────────────────────────────────────────────────────────────────────────────
const app = express();
// Store active transports keyed by sessionId
const transports = {};

app.get("/sse", async (req, res) => {
  console.error(`[SSE] New connection from ${req.ip}`);
  const transport = new SSEServerTransport("/messages", res);
  const mcpServer = createMcpServer();
  transports[transport.sessionId] = transport;

  res.on("close", () => {
    console.error(`[SSE] Connection closed: ${transport.sessionId}`);
    delete transports[transport.sessionId];
  });

  await mcpServer.connect(transport);
});

app.post("/messages", express.json(), async (req, res) => {
  const sessionId = req.query.sessionId;
  const transport = transports[sessionId];
  if (!transport) {
    res.status(404).json({ error: `Session not found: ${sessionId}` });
    return;
  }
  await transport.handlePostMessage(req, res, req.body);
});

app.get("/health", (req, res) => {
  res.json({
    status: "UP",
    service: "MTN BSS + ELK Payments MCP Server",
    version: "4.0.0",
    transport: "SSE",
    port: PORT,
    api_base: BASE_URL,
    active_sessions: Object.keys(transports).length
  });
});

// ── Static file server for charts on separate port ───────────────────────────

// Ensure charts directory exists on startup
if (!fs.existsSync(CHART_DIR)) fs.mkdirSync(CHART_DIR, { recursive: true });

// Serve charts as static files
const chartApp = express();
chartApp.use("/charts", express.static(CHART_DIR, {
  maxAge: "1h",
  setHeaders: (res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Cache-Control", "public, max-age=3600");
  }
}));
chartApp.get("/health", (req, res) => res.json({ status:"UP", charts_dir: CHART_DIR }));

chartApp.listen(CHART_PORT, "0.0.0.0", () => {
  console.error(`🖼️  Chart file server running on port ${CHART_PORT}`);
  console.error(`   Charts URL: ${CHART_PUBLIC_URL}`);
});

// ── MCP + SSE server ──────────────────────────────────────────────────────────
app.listen(PORT, "0.0.0.0", () => {
  console.error(`✅ MTN BSS MCP Server v3.1 running on port ${PORT}`);
  console.error(`   SSE endpoint:   http://0.0.0.0:${PORT}/sse`);
  console.error(`   Health check:   http://0.0.0.0:${PORT}/health`);
  console.error(`   Chart server:   http://0.0.0.0:${CHART_PORT}/charts`);
  console.error(`   Chart pub URL:  ${CHART_PUBLIC_URL}`);
  console.error(`   API base URL:   ${BASE_URL}`);
  console.error(`   26 tools ready: BSS + OCR + Charts + KB + ELK Payments Analytics`);
});
