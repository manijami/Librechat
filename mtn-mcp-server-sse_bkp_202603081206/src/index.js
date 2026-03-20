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
    { name: "mtn-bss-mcp", version: "3.0.0" },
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
    service: "MTN BSS MCP Server",
    version: "3.0.0",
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
  console.error(`   18 tools ready: BSS + OCR + Charts + KB`);
});
