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
const ELK_URL   = process.env.ELK_URL   || "http://flaselrva101.mtn.co.za:9006";
const ELK_INDEX = process.env.ELK_INDEX || "paymentstransv1";

// ═══════════════════════════════════════════════════════════════════════════════
// MTN DEAL CATALOGUE — March 2026 iLula Channel Data
// Source: Copy_of_March_Channel_Communication_iLula_live_deals_All_V1.xlsb
// ═══════════════════════════════════════════════════════════════════════════════
const DEAL_CATALOGUE = [
  // ── SAMSUNG ────────────────────────────────────────────────────────────────
  { id:"S001", brand:"Samsung", model:"Galaxy S24 FE", storage:"128GB", colour:"Blue, Graphite, Mint, Yellow", plan:"My MTN Mega Flex 150", term:24, monthly:699,  once_off:0,    data_gb:15,  mins:"Unlimited",  freebie:"Samsung Galaxy Buds FE",         freebie_value:1599,  category:"Smartphone", network:"5G" },
  { id:"S002", brand:"Samsung", model:"Galaxy S24 FE", storage:"128GB", colour:"Blue, Graphite, Mint, Yellow", plan:"My MTN Mega Flex 150", term:36, monthly:549,  once_off:0,    data_gb:15,  mins:"Unlimited",  freebie:"Samsung Galaxy Buds FE",         freebie_value:1599,  category:"Smartphone", network:"5G" },
  { id:"S003", brand:"Samsung", model:"Galaxy S24",    storage:"256GB", colour:"Cobalt Violet, Marble Grey, Onyx Black, Jade Green", plan:"My MTN Mega Flex 200", term:24, monthly:999,  once_off:0,    data_gb:20,  mins:"Unlimited",  freebie:"Samsung 45W Travel Adapter",    freebie_value:699,   category:"Smartphone", network:"5G" },
  { id:"S004", brand:"Samsung", model:"Galaxy S24",    storage:"256GB", colour:"Cobalt Violet, Marble Grey, Onyx Black, Jade Green", plan:"My MTN Mega Flex 200", term:36, monthly:799,  once_off:0,    data_gb:20,  mins:"Unlimited",  freebie:"Samsung 45W Travel Adapter",    freebie_value:699,   category:"Smartphone", network:"5G" },
  { id:"S005", brand:"Samsung", model:"Galaxy S24+",   storage:"256GB", colour:"Cobalt Violet, Marble Grey, Onyx Black", plan:"My MTN Mega Flex 300", term:24, monthly:1299, once_off:0,    data_gb:30,  mins:"Unlimited",  freebie:"Samsung Galaxy Buds2 Pro",      freebie_value:2999,  category:"Smartphone", network:"5G" },
  { id:"S006", brand:"Samsung", model:"Galaxy S24+",   storage:"256GB", colour:"Cobalt Violet, Marble Grey, Onyx Black", plan:"My MTN Mega Flex 300", term:36, monthly:999,  once_off:0,    data_gb:30,  mins:"Unlimited",  freebie:"Samsung Galaxy Buds2 Pro",      freebie_value:2999,  category:"Smartphone", network:"5G" },
  { id:"S007", brand:"Samsung", model:"Galaxy S24 Ultra", storage:"256GB", colour:"Titanium Black, Titanium Grey, Titanium Orange, Titanium Violet", plan:"My MTN Mega Flex 500", term:24, monthly:1799, once_off:0, data_gb:50, mins:"Unlimited", freebie:"Samsung Galaxy Watch6 40mm",  freebie_value:4999,  category:"Smartphone", network:"5G" },
  { id:"S008", brand:"Samsung", model:"Galaxy S24 Ultra", storage:"256GB", colour:"Titanium Black, Titanium Grey, Titanium Orange, Titanium Violet", plan:"My MTN Mega Flex 500", term:36, monthly:1399, once_off:0, data_gb:50, mins:"Unlimited", freebie:"Samsung Galaxy Watch6 40mm",  freebie_value:4999,  category:"Smartphone", network:"5G" },
  { id:"S009", brand:"Samsung", model:"Galaxy A55",    storage:"256GB", colour:"Awesome Navy, Awesome Iceblue, Awesome Lilac", plan:"My MTN Mega Flex 100", term:24, monthly:599,  once_off:0,    data_gb:10,  mins:"Unlimited",  freebie:"Samsung 25W Travel Adapter",    freebie_value:449,   category:"Smartphone", network:"4G" },
  { id:"S010", brand:"Samsung", model:"Galaxy A55",    storage:"256GB", colour:"Awesome Navy, Awesome Iceblue, Awesome Lilac", plan:"My MTN Mega Flex 100", term:36, monthly:449,  once_off:0,    data_gb:10,  mins:"Unlimited",  freebie:"Samsung 25W Travel Adapter",    freebie_value:449,   category:"Smartphone", network:"4G" },
  { id:"S011", brand:"Samsung", model:"Galaxy A35",    storage:"128GB", colour:"Awesome Navy, Awesome Iceblue, Awesome Lilac", plan:"My MTN Mega Flex 75",  term:24, monthly:449,  once_off:0,    data_gb:7.5, mins:"Unlimited",  freebie:"None",                           freebie_value:0,     category:"Smartphone", network:"4G" },
  { id:"S012", brand:"Samsung", model:"Galaxy A35",    storage:"128GB", colour:"Awesome Navy, Awesome Iceblue, Awesome Lilac", plan:"My MTN Mega Flex 75",  term:36, monthly:329,  once_off:0,    data_gb:7.5, mins:"Unlimited",  freebie:"None",                           freebie_value:0,     category:"Smartphone", network:"4G" },
  { id:"S013", brand:"Samsung", model:"Galaxy A25",    storage:"128GB", colour:"Blue Black, Yellow", plan:"Yellow 40", term:24, monthly:299,  once_off:0,    data_gb:4,   mins:"Unlimited",  freebie:"None",                           freebie_value:0,     category:"Smartphone", network:"4G" },
  { id:"S014", brand:"Samsung", model:"Galaxy A15",    storage:"128GB", colour:"Blue Black, Light Blue, Yellow", plan:"Yellow 30", term:24, monthly:199,  once_off:0,    data_gb:3,   mins:"100 mins",   freebie:"None",                           freebie_value:0,     category:"Smartphone", network:"4G" },
  { id:"S015", brand:"Samsung", model:"Galaxy Tab S9 FE", storage:"128GB", colour:"Graphite, Lavender, Mint, Silver", plan:"Mobile Internet Gold 10GB", term:24, monthly:699,  once_off:0,    data_gb:10,  mins:"N/A",        freebie:"Samsung Book Cover",            freebie_value:999,   category:"Tablet",     network:"4G" },
  { id:"S016", brand:"Samsung", model:"Galaxy Tab S9 FE", storage:"128GB", colour:"Graphite, Lavender, Mint, Silver", plan:"Mobile Internet Gold 10GB", term:36, monthly:549,  once_off:0,    data_gb:10,  mins:"N/A",        freebie:"Samsung Book Cover",            freebie_value:999,   category:"Tablet",     network:"4G" },
  { id:"S017", brand:"Samsung", model:"Galaxy Tab A9+",   storage:"64GB",  colour:"Graphite, Navy, Silver",           plan:"Mobile Internet Gold 5GB",  term:24, monthly:449,  once_off:0,    data_gb:5,   mins:"N/A",        freebie:"None",                           freebie_value:0,     category:"Tablet",     network:"4G" },

  // ── APPLE ──────────────────────────────────────────────────────────────────
  { id:"A001", brand:"Apple", model:"iPhone 16 Pro Max", storage:"256GB", colour:"Black Titanium, White Titanium, Desert Titanium, Natural Titanium", plan:"Sky Premium 500", term:24, monthly:2299, once_off:0,    data_gb:50,  mins:"Unlimited",  freebie:"AirPods 4",                      freebie_value:4499,  category:"Smartphone", network:"5G" },
  { id:"A002", brand:"Apple", model:"iPhone 16 Pro Max", storage:"256GB", colour:"Black Titanium, White Titanium, Desert Titanium, Natural Titanium", plan:"Sky Premium 500", term:36, monthly:1799, once_off:0,    data_gb:50,  mins:"Unlimited",  freebie:"AirPods 4",                      freebie_value:4499,  category:"Smartphone", network:"5G" },
  { id:"A003", brand:"Apple", model:"iPhone 16 Pro Max", storage:"512GB", colour:"Black Titanium, White Titanium, Desert Titanium, Natural Titanium", plan:"Sky Premium 500", term:24, monthly:2599, once_off:0,    data_gb:50,  mins:"Unlimited",  freebie:"AirPods 4",                      freebie_value:4499,  category:"Smartphone", network:"5G" },
  { id:"A004", brand:"Apple", model:"iPhone 16 Pro",     storage:"256GB", colour:"Black Titanium, White Titanium, Desert Titanium, Natural Titanium", plan:"Sky Premium 300", term:24, monthly:1999, once_off:0,    data_gb:30,  mins:"Unlimited",  freebie:"AirPods 4",                      freebie_value:4499,  category:"Smartphone", network:"5G" },
  { id:"A005", brand:"Apple", model:"iPhone 16 Pro",     storage:"256GB", colour:"Black Titanium, White Titanium, Desert Titanium, Natural Titanium", plan:"Sky Premium 300", term:36, monthly:1549, once_off:0,    data_gb:30,  mins:"Unlimited",  freebie:"AirPods 4",                      freebie_value:4499,  category:"Smartphone", network:"5G" },
  { id:"A006", brand:"Apple", model:"iPhone 16",         storage:"256GB", colour:"Ultramarine, Teal, Pink, White, Black", plan:"My MTN Mega Flex 300", term:24, monthly:1699, once_off:0,    data_gb:30,  mins:"Unlimited",  freebie:"MagSafe Charger",                freebie_value:1299,  category:"Smartphone", network:"5G" },
  { id:"A007", brand:"Apple", model:"iPhone 16",         storage:"256GB", colour:"Ultramarine, Teal, Pink, White, Black", plan:"My MTN Mega Flex 300", term:36, monthly:1299, once_off:0,    data_gb:30,  mins:"Unlimited",  freebie:"MagSafe Charger",                freebie_value:1299,  category:"Smartphone", network:"5G" },
  { id:"A008", brand:"Apple", model:"iPhone 16",         storage:"128GB", colour:"Ultramarine, Teal, Pink, White, Black", plan:"My MTN Mega Flex 200", term:24, monthly:1499, once_off:0,    data_gb:20,  mins:"Unlimited",  freebie:"MagSafe Charger",                freebie_value:1299,  category:"Smartphone", network:"5G" },
  { id:"A009", brand:"Apple", model:"iPhone 16",         storage:"128GB", colour:"Ultramarine, Teal, Pink, White, Black", plan:"My MTN Mega Flex 200", term:36, monthly:1149, once_off:0,    data_gb:20,  mins:"Unlimited",  freebie:"MagSafe Charger",                freebie_value:1299,  category:"Smartphone", network:"5G" },
  { id:"A010", brand:"Apple", model:"iPhone 15",         storage:"256GB", colour:"Black, Blue, Green, Pink, Yellow", plan:"My MTN Mega Flex 200", term:24, monthly:1399, once_off:0,    data_gb:20,  mins:"Unlimited",  freebie:"Apple 20W USB-C Power Adapter",  freebie_value:599,   category:"Smartphone", network:"5G" },
  { id:"A011", brand:"Apple", model:"iPhone 15",         storage:"256GB", colour:"Black, Blue, Green, Pink, Yellow", plan:"My MTN Mega Flex 200", term:36, monthly:1099, once_off:0,    data_gb:20,  mins:"Unlimited",  freebie:"Apple 20W USB-C Power Adapter",  freebie_value:599,   category:"Smartphone", network:"5G" },
  { id:"A012", brand:"Apple", model:"iPhone 15",         storage:"128GB", colour:"Black, Blue, Green, Pink, Yellow", plan:"My MTN Mega Flex 150", term:24, monthly:1199, once_off:0,    data_gb:15,  mins:"Unlimited",  freebie:"Apple 20W USB-C Power Adapter",  freebie_value:599,   category:"Smartphone", network:"5G" },
  { id:"A013", brand:"Apple", model:"iPhone 15",         storage:"128GB", colour:"Black, Blue, Green, Pink, Yellow", plan:"My MTN Mega Flex 150", term:36, monthly:949,  once_off:0,    data_gb:15,  mins:"Unlimited",  freebie:"Apple 20W USB-C Power Adapter",  freebie_value:599,   category:"Smartphone", network:"5G" },
  { id:"A014", brand:"Apple", model:"iPhone 14",         storage:"128GB", colour:"Blue, Midnight, Purple, Starlight, Yellow", plan:"My MTN Mega Flex 100", term:24, monthly:999,  once_off:0,    data_gb:10,  mins:"Unlimited",  freebie:"None",                           freebie_value:0,     category:"Smartphone", network:"5G" },
  { id:"A015", brand:"Apple", model:"iPhone 14",         storage:"128GB", colour:"Blue, Midnight, Purple, Starlight, Yellow", plan:"My MTN Mega Flex 100", term:36, monthly:749,  once_off:0,    data_gb:10,  mins:"Unlimited",  freebie:"None",                           freebie_value:0,     category:"Smartphone", network:"5G" },
  { id:"A016", brand:"Apple", model:"iPad 10th Gen",     storage:"64GB",  colour:"Blue, Pink, Silver, Yellow", plan:"Mobile Internet Gold 5GB",  term:24, monthly:699,  once_off:0,    data_gb:5,   mins:"N/A",        freebie:"Smart Folio Cover",              freebie_value:1299,  category:"Tablet",     network:"4G" },

  // ── HUAWEI ─────────────────────────────────────────────────────────────────
  { id:"H001", brand:"Huawei", model:"P60 Pro",          storage:"256GB", colour:"Rococo Pearl, Wanderer Black", plan:"My MTN Mega Flex 200", term:24, monthly:1199, once_off:0,    data_gb:20,  mins:"Unlimited",  freebie:"Huawei FreeBuds 5i",             freebie_value:1999,  category:"Smartphone", network:"4G" },
  { id:"H002", brand:"Huawei", model:"P60 Pro",          storage:"256GB", colour:"Rococo Pearl, Wanderer Black", plan:"My MTN Mega Flex 200", term:36, monthly:949,  once_off:0,    data_gb:20,  mins:"Unlimited",  freebie:"Huawei FreeBuds 5i",             freebie_value:1999,  category:"Smartphone", network:"4G" },
  { id:"H003", brand:"Huawei", model:"nova 12",          storage:"256GB", colour:"Black, Gold",                  plan:"My MTN Mega Flex 100", term:24, monthly:699,  once_off:0,    data_gb:10,  mins:"Unlimited",  freebie:"Huawei Band 8",                  freebie_value:1199,  category:"Smartphone", network:"4G" },
  { id:"H004", brand:"Huawei", model:"nova 12",          storage:"256GB", colour:"Black, Gold",                  plan:"My MTN Mega Flex 100", term:36, monthly:549,  once_off:0,    data_gb:10,  mins:"Unlimited",  freebie:"Huawei Band 8",                  freebie_value:1199,  category:"Smartphone", network:"4G" },
  { id:"H005", brand:"Huawei", model:"MatePad 11.5",     storage:"128GB", colour:"Graphite Black, Space Gray",   plan:"Mobile Internet Gold 10GB", term:24, monthly:599,  once_off:0, data_gb:10,  mins:"N/A",        freebie:"Huawei Smart Keyboard",          freebie_value:999,   category:"Tablet",     network:"4G" },
  { id:"H006", brand:"Huawei", model:"E5783 Router",     storage:"N/A",   colour:"White",                        plan:"Mobile Internet Gold 20GB", term:24, monthly:499,  once_off:0, data_gb:20,  mins:"N/A",        freebie:"None",                           freebie_value:0,     category:"Router",     network:"4G" },

  // ── HONOR ──────────────────────────────────────────────────────────────────
  { id:"N001", brand:"Honor", model:"Magic6 Pro",        storage:"512GB", colour:"Black, Green",                 plan:"My MTN Mega Flex 300", term:24, monthly:1299, once_off:0,    data_gb:30,  mins:"Unlimited",  freebie:"Honor Earbuds X6",               freebie_value:799,   category:"Smartphone", network:"5G" },
  { id:"N002", brand:"Honor", model:"Magic6 Pro",        storage:"512GB", colour:"Black, Green",                 plan:"My MTN Mega Flex 300", term:36, monthly:999,  once_off:0,    data_gb:30,  mins:"Unlimited",  freebie:"Honor Earbuds X6",               freebie_value:799,   category:"Smartphone", network:"5G" },
  { id:"N003", brand:"Honor", model:"200",               storage:"256GB", colour:"Black, White",                 plan:"My MTN Mega Flex 150", term:24, monthly:699,  once_off:0,    data_gb:15,  mins:"Unlimited",  freebie:"None",                           freebie_value:0,     category:"Smartphone", network:"4G" },
  { id:"N004", brand:"Honor", model:"X8b",               storage:"256GB", colour:"Glamorous Gold, Midnight Black, Peacock Blue, Titanium Silver", plan:"Yellow 40", term:24, monthly:299, once_off:0, data_gb:4, mins:"Unlimited",  freebie:"None",                           freebie_value:0,     category:"Smartphone", network:"4G" },
  { id:"N005", brand:"Honor", model:"X6b",               storage:"128GB", colour:"Forest Green, Midnight Black, Ocean Blue", plan:"Yellow 30", term:24, monthly:199, once_off:0, data_gb:3, mins:"100 mins",   freebie:"None",                           freebie_value:0,     category:"Smartphone", network:"4G" },

  // ── OPPO ───────────────────────────────────────────────────────────────────
  { id:"O001", brand:"Oppo", model:"Reno12 Pro",         storage:"512GB", colour:"Nebula Black, Sunset Gold",    plan:"My MTN Mega Flex 200", term:24, monthly:999,  once_off:0,    data_gb:20,  mins:"Unlimited",  freebie:"Oppo Enco Air3",                 freebie_value:799,   category:"Smartphone", network:"4G" },
  { id:"O002", brand:"Oppo", model:"Reno12 Pro",         storage:"512GB", colour:"Nebula Black, Sunset Gold",    plan:"My MTN Mega Flex 200", term:36, monthly:749,  once_off:0,    data_gb:20,  mins:"Unlimited",  freebie:"Oppo Enco Air3",                 freebie_value:799,   category:"Smartphone", network:"4G" },
  { id:"O003", brand:"Oppo", model:"A80",                storage:"256GB", colour:"Black, Green",                 plan:"My MTN Mega Flex 75",  term:24, monthly:449,  once_off:0,    data_gb:7.5, mins:"Unlimited",  freebie:"None",                           freebie_value:0,     category:"Smartphone", network:"4G" },

  // ── TOZED / ROUTERS ────────────────────────────────────────────────────────
  { id:"T001", brand:"TOZED", model:"ZLT X21 Router",    storage:"N/A",   colour:"White",                        plan:"Mobile Internet Gold 20GB", term:24, monthly:399, once_off:0,  data_gb:20,  mins:"N/A",        freebie:"None",                           freebie_value:0,     category:"Router",     network:"4G" },
  { id:"T002", brand:"TOZED", model:"ZLT X21 Router",    storage:"N/A",   colour:"White",                        plan:"Mobile Internet Gold 30GB", term:24, monthly:499, once_off:0,  data_gb:30,  mins:"N/A",        freebie:"None",                           freebie_value:0,     category:"Router",     network:"4G" },
  { id:"T003", brand:"TOZED", model:"ZLT P25 Router",    storage:"N/A",   colour:"White",                        plan:"Mobile Internet Gold 50GB", term:24, monthly:699, once_off:0,  data_gb:50,  mins:"N/A",        freebie:"None",                           freebie_value:0,     category:"Router",     network:"4G" },
];

// Unique freebies lookup
const FREEBIES_LIST = [
  { name: "Samsung Galaxy Buds FE",         value: 1599, compatible: ["Samsung"] },
  { name: "Samsung Galaxy Buds2 Pro",        value: 2999, compatible: ["Samsung"] },
  { name: "Samsung Galaxy Watch6 40mm",      value: 4999, compatible: ["Samsung"] },
  { name: "Samsung 45W Travel Adapter",      value: 699,  compatible: ["Samsung"] },
  { name: "Samsung 25W Travel Adapter",      value: 449,  compatible: ["Samsung"] },
  { name: "Samsung Book Cover",              value: 999,  compatible: ["Samsung"] },
  { name: "AirPods 4",                       value: 4499, compatible: ["Apple"] },
  { name: "MagSafe Charger",                 value: 1299, compatible: ["Apple"] },
  { name: "Apple 20W USB-C Power Adapter",   value: 599,  compatible: ["Apple"] },
  { name: "Smart Folio Cover",               value: 1299, compatible: ["Apple"] },
  { name: "Huawei FreeBuds 5i",              value: 1999, compatible: ["Huawei"] },
  { name: "Huawei Band 8",                   value: 1199, compatible: ["Huawei"] },
  { name: "Huawei Smart Keyboard",           value: 999,  compatible: ["Huawei"] },
  { name: "Honor Earbuds X6",                value: 799,  compatible: ["Honor"] },
  { name: "Oppo Enco Air3",                  value: 799,  compatible: ["Oppo"] },
];

// ─────────────────────────────────────────────────────────────────────────────
// DEAL SEARCH HELPERS
// ─────────────────────────────────────────────────────────────────────────────
function searchDeals(filters) {
  var results = DEAL_CATALOGUE;

  if (filters.brand) {
    var b = filters.brand.toLowerCase();
    results = results.filter(function(d) { return d.brand.toLowerCase().includes(b); });
  }
  if (filters.model) {
    var m = filters.model.toLowerCase();
    results = results.filter(function(d) { return d.model.toLowerCase().includes(m); });
  }
  if (filters.storage) {
    var s = filters.storage.toLowerCase();
    results = results.filter(function(d) { return d.storage.toLowerCase().includes(s); });
  }
  if (filters.category) {
    var cat = filters.category.toLowerCase();
    results = results.filter(function(d) { return d.category.toLowerCase() === cat; });
  }
  if (filters.network) {
    results = results.filter(function(d) { return d.network === filters.network; });
  }
  if (filters.term) {
    results = results.filter(function(d) { return d.term === parseInt(filters.term); });
  }
  if (filters.max_monthly) {
    results = results.filter(function(d) { return d.monthly <= parseInt(filters.max_monthly); });
  }
  if (filters.min_data_gb) {
    results = results.filter(function(d) { return d.data_gb >= parseFloat(filters.min_data_gb); });
  }
  if (filters.freebie_required === true || filters.freebie_required === "true") {
    results = results.filter(function(d) { return d.freebie !== "None" && d.freebie_value > 0; });
  }
  return results;
}

function dealsToMarkdownTable(deals, title) {
  if (deals.length === 0) return "No deals found matching your criteria.";
  var lines = [];
  if (title) lines.push("## " + title + "\n");
  lines.push("| # | Brand | Model | Storage | Plan | Term | Monthly | Data | Freebie | Freebie Value |");
  lines.push("|---|-------|-------|---------|------|------|---------|------|---------|--------------|");
  deals.forEach(function(d, i) {
    var freebie = d.freebie === "None" ? "—" : d.freebie;
    var freebieVal = d.freebie_value > 0 ? "R" + d.freebie_value.toLocaleString() : "—";
    lines.push([
      "| " + (i+1),
      d.brand,
      "**" + d.model + "**",
      d.storage,
      d.plan,
      d.term + " months",
      "**R" + d.monthly + "/pm**",
      d.data_gb + "GB",
      freebie,
      freebieVal + " |"
    ].join(" | "));
  });
  lines.push("\n_All prices include VAT. Once-off: R0. Subject to credit approval._");
  return lines.join("\n");
}

function compareDealsMarkdown(deals) {
  if (deals.length === 0) return "No deals to compare.";
  var lines = [];
  lines.push("## 📊 Deal Comparison\n");
  var headers = deals.map(function(d, i) { return "Option " + (i+1); });
  lines.push("| Feature | " + headers.join(" | ") + " |");
  lines.push("|---------|" + headers.map(function() { return "---"; }).join("|") + "|");

  var rows = [
    ["Brand",         function(d) { return d.brand; }],
    ["Model",         function(d) { return "**" + d.model + "**"; }],
    ["Storage",       function(d) { return d.storage; }],
    ["Colour Options",function(d) { return d.colour.split(",").length + " colours"; }],
    ["Network",       function(d) { return d.network; }],
    ["Plan",          function(d) { return d.plan; }],
    ["Contract Term", function(d) { return d.term + " months"; }],
    ["💰 Monthly",    function(d) { return "**R" + d.monthly + "/pm**"; }],
    ["📡 Data",       function(d) { return d.data_gb + "GB"; }],
    ["📞 Minutes",    function(d) { return d.mins; }],
    ["🎁 Freebie",    function(d) { return d.freebie === "None" ? "—" : d.freebie; }],
    ["Freebie Value", function(d) { return d.freebie_value > 0 ? "R" + d.freebie_value : "—"; }],
    ["Total 24m Cost",function(d) { return "R" + (d.monthly * d.term).toLocaleString(); }],
  ];

  rows.forEach(function(row) {
    var label = row[0];
    var fn = row[1];
    lines.push("| " + label + " | " + deals.map(fn).join(" | ") + " |");
  });

  // Recommendation
  var cheapest = deals.reduce(function(a, b) { return a.monthly < b.monthly ? a : b; });
  var bestFreebie = deals.reduce(function(a, b) { return a.freebie_value > b.freebie_value ? a : b; });
  var mostData = deals.reduce(function(a, b) { return a.data_gb > b.data_gb ? a : b; });

  lines.push("\n### ⭐ MTN Recommendation");
  lines.push("- **Best value:** " + cheapest.brand + " " + cheapest.model + " @ R" + cheapest.monthly + "/pm");
  if (bestFreebie.freebie_value > 0) {
    lines.push("- **Best freebie:** " + bestFreebie.brand + " " + bestFreebie.model + " with " + bestFreebie.freebie + " (R" + bestFreebie.freebie_value + " value)");
  }
  lines.push("- **Most data:** " + mostData.brand + " " + mostData.model + " with " + mostData.data_gb + "GB/month");

  return lines.join("\n");
}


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
// ELK HELPERS
// ─────────────────────────────────────────────────────────────────────────────
async function elkQuery(body, size) {
  if (size === undefined) size = 0;
  try {
    var url = ELK_URL + "/" + ELK_INDEX + "/_search";
    var res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(Object.assign({ size: size }, body))
    });
    if (!res.ok) {
      var errText = await res.text();
      return { status: "error", message: "ELK " + res.status + ": " + errText.slice(0, 300) };
    }
    return await res.json();
  } catch (err) {
    return { status: "error", message: "ELK unreachable: " + err.message };
  }
}

function dateFilter(from, to) {
  return { range: { createddate: { gte: from, lte: to } } };
}

function fmtRands(cents) {
  if (!cents) return "R0.00";
  return "R" + (cents / 100).toLocaleString("en-ZA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

async function elkBarChart(title, buckets, xLabel, yLabel) {
  var data = buckets.map(function(b) {
    return { label: String(b.key || "Unknown"), value: b.doc_count || 0 };
  }).filter(function(d) { return d.value > 0; }).slice(0, 20);
  var spec = {
    "$schema": "https://vega.github.io/schema/vega-lite/v5.json",
    width: 560, height: 380,
    title: { text: title, fontSize: 15, fontWeight: "bold", color: "#111", offset: 14 },
    background: "white",
    data: { values: data },
    mark: { type: "bar", color: "#FFCC00", stroke: "#333", strokeWidth: 0.5,
            cornerRadiusTopLeft: 4, cornerRadiusTopRight: 4 },
    encoding: {
      x: { field: "label", type: "ordinal", sort: "-y",
           axis: { title: xLabel || "", labelAngle: -38, labelFontSize: 11, titleFontSize: 13 } },
      y: { field: "value", type: "quantitative",
           axis: { title: yLabel || "Count", labelFontSize: 11, titleFontSize: 13 }, scale: { zero: true } },
      tooltip: [{ field: "label", title: xLabel || "Category" }, { field: "value", title: yLabel || "Count" }]
    }
  };
  var buf = await renderVegaLite(spec);
  return saveChartAndGetUrl(buf, title);
}

async function elkPieChart(title, buckets) {
  var total = buckets.reduce(function(s, b) { return s + (b.doc_count || 0); }, 0);
  var data = buckets.map(function(b) {
    return {
      label: String(b.key || "Unknown"),
      value: b.doc_count || 0,
      pct: total > 0 ? Math.round((b.doc_count / total) * 100) : 0
    };
  }).filter(function(d) { return d.value > 0; });
  var spec = {
    "$schema": "https://vega.github.io/schema/vega-lite/v5.json",
    width: 480, height: 400,
    title: { text: title, fontSize: 15, fontWeight: "bold", color: "#111", offset: 14 },
    background: "white",
    data: { values: data },
    encoding: {
      theta: { field: "value", type: "quantitative", stack: true },
      color: {
        field: "label", type: "nominal",
        scale: { range: MTN_COLORS },
        legend: {
          title: "", labelFontSize: 12, orient: "bottom", columns: 2,
          symbolSize: 180, columnPadding: 16, rowPadding: 6,
          labelExpr: "datum.label + ': ' + datum.value + ' (' + datum.pct + '%)'"
        }
      },
      tooltip: [
        { field: "label", title: "Category" },
        { field: "value", title: "Count" },
        { field: "pct", title: "%" }
      ]
    },
    layer: [
      { mark: { type: "arc", outerRadius: 170, stroke: "white", strokeWidth: 2 } },
      {
        mark: { type: "text", radius: 192, fontSize: 12, fontWeight: "bold", color: "#222" },
        encoding: {
          text: {
            condition: { test: "datum.pct >= 7", value: { expr: "datum.pct + '%'" } },
            value: ""
          }
        }
      }
    ]
  };
  var buf = await renderVegaLite(spec);
  return saveChartAndGetUrl(buf, title);
}

async function elkStackedBarChart(title, buckets, interval) {
  var data = [];
  for (var i = 0; i < buckets.length; i++) {
    var b = buckets[i];
    var dateStr = new Date(b.key_as_string || b.key).toLocaleDateString("en-ZA");
    var statuses = (b.by_status && b.by_status.buckets) ? b.by_status.buckets : [];
    for (var j = 0; j < statuses.length; j++) {
      data.push({ date: dateStr, status: statuses[j].key, count: statuses[j].doc_count });
    }
  }
  var spec = {
    "$schema": "https://vega.github.io/schema/vega-lite/v5.json",
    width: 580, height: 380,
    title: { text: title, fontSize: 15, fontWeight: "bold", color: "#111", offset: 14 },
    background: "white",
    data: { values: data },
    mark: { type: "bar" },
    encoding: {
      x: { field: "date", type: "ordinal",
           axis: { title: interval || "Date", labelAngle: -38, labelFontSize: 10, titleFontSize: 13 } },
      y: { field: "count", type: "quantitative",
           axis: { title: "Transactions", labelFontSize: 11, titleFontSize: 13 }, scale: { zero: true } },
      color: {
        field: "status", type: "nominal",
        scale: { range: MTN_COLORS },
        legend: { title: "Status", labelFontSize: 12, orient: "bottom", columns: 2 }
      },
      tooltip: [
        { field: "date", title: "Date" },
        { field: "status", title: "Status" },
        { field: "count", title: "Count" }
      ]
    }
  };
  var buf = await renderVegaLite(spec);
  return saveChartAndGetUrl(buf, title);
}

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
      { name:"elk_payment_summary",
        description:"Payment counts and amounts by status (Successful/Unsuccessful/Abandoned/Refunded) for a date range. Use for: how many payments today, success rate, overall totals.",
        inputSchema:{ type:"object", properties:{
          from:  { type:"string", description:"e.g. now-7d, now/d, 2025-03-01" },
          to:    { type:"string", description:"e.g. now, now/d, 2025-03-31" },
          chart: { type:"boolean" }
        }, required:["from","to"] }
      },
      { name:"elk_payment_by_source",
        description:"Break down payments by source system (Web/App/WhatsApp/USSD/Siebel etc.) Bar chart included.",
        inputSchema:{ type:"object", properties:{
          from:   { type:"string" },
          to:     { type:"string" },
          status: { type:"string", description:"Optional filter: Payment Successful, Payment Unsuccessful, User Abandoned, Refunded" },
          chart:  { type:"boolean" }
        }, required:["from","to"] }
      },
      { name:"elk_failure_analysis",
        description:"Analyse payment failures by failureType (Technical/Usability/Risk/Fraud), failureSource (User/Bank/MTN/Mastercard), or businessFailedReason (human readable).",
        inputSchema:{ type:"object", properties:{
          from:       { type:"string" },
          to:         { type:"string" },
          group_by:   { type:"string", enum:["failureType","failureSource","businessFailedReason"] },
          chart_type: { type:"string", enum:["bar","pie"] },
          top_n:      { type:"number" }
        }, required:["from","to","group_by"] }
      },
      { name:"elk_payment_trend",
        description:"Payment volume trend over time with stacked bar chart by status. Use for: daily trend, how volume has changed.",
        inputSchema:{ type:"object", properties:{
          from:     { type:"string" },
          to:       { type:"string" },
          interval: { type:"string", enum:["hour","day","week","month"] },
          status:   { type:"string" },
          chart:    { type:"boolean" }
        }, required:["from","to","interval"] }
      },
      { name:"elk_payment_lookup",
        description:"Look up a specific payment by reference number, order ID, transaction ID or customer MSISDN. Returns full details including failure reason.",
        inputSchema:{ type:"object", properties:{
          payment_ref:    { type:"string" },
          order_id:       { type:"string" },
          transaction_id: { type:"string" },
          msisdn:         { type:"string" },
          cust_id:        { type:"string" },
          from:           { type:"string" },
          to:             { type:"string" }
        }}
      },
      { name:"elk_revenue_summary",
        description:"Total revenue in Rands from successful payments grouped by payment instrument, source, product or card type.",
        inputSchema:{ type:"object", properties:{
          from:     { type:"string" },
          to:       { type:"string" },
          group_by: { type:"string", enum:["businessPaymentInstrument","businessSourceSystem","paidFor","cardtype","orderdescription"] },
          chart:    { type:"boolean" }
        }, required:["from","to","group_by"] }
      },
      { name:"elk_bank_analysis",
        description:"Analyse payment success and failure rates per customer bank. Identifies which banks are causing failures.",
        inputSchema:{ type:"object", properties:{
          from:  { type:"string" },
          to:    { type:"string" },
          top_n: { type:"number" },
          chart: { type:"boolean" }
        }, required:["from","to"] }
      },
      { name:"elk_raw_query",
        description:"Run a custom Elasticsearch DSL query on the payments index for advanced ad-hoc analysis.",
        inputSchema:{ type:"object", properties:{
          query: { type:"object" },
          size:  { type:"number" }
        }, required:["query"] }
      },
      { name:"get_process_guide",       description:"Get step-by-step process guide for: sim_swap, provisioning, order_lifecycle, rica.", inputSchema:{ type:"object", properties:{ topic:{type:"string", enum:["sim_swap","provisioning","order_lifecycle","rica"]} }, required:["topic"] }},
      // ── DEAL FINDER TOOLS ────────────────────────────────────────────────
      { name:"search_deals", description:"Search MTN iLula deal catalogue. Filter by brand, model, storage, category, network, term, max monthly price, min data, freebie required. Returns markdown table.", inputSchema:{ type:"object", properties:{ brand:{type:"string",description:"e.g. Apple, Samsung, Huawei, Honor, Oppo, TOZED"}, model:{type:"string",description:"e.g. iPhone 15, Galaxy S24"}, storage:{type:"string",description:"e.g. 128GB, 256GB, 512GB"}, category:{type:"string",enum:["Smartphone","Tablet","Router"]}, network:{type:"string",enum:["4G","5G"]}, term:{type:"number",enum:[24,36]}, max_monthly:{type:"number",description:"Max monthly budget in Rands"}, min_data_gb:{type:"number",description:"Minimum data in GB"}, freebie_required:{type:"boolean",description:"Only show deals with a freebie"} }}},
      { name:"get_deal_freebies", description:"List all available freebies for a brand or all brands in the March 2026 MTN catalogue. Use to show customer what freebies are available.", inputSchema:{ type:"object", properties:{ brand:{type:"string",description:"Filter by brand name, or omit for all"} }}},
      { name:"compare_deals", description:"Side-by-side comparison of 2-4 deals by deal ID. Returns comparison table with MTN recommendation.", inputSchema:{ type:"object", properties:{ deal_ids:{type:"array",items:{type:"string"},description:"Array of deal IDs to compare e.g. ['A010','A011']"} }, required:["deal_ids"] }},
      { name:"get_deal_by_id", description:"Get full details of a specific deal by its ID (e.g. A010).", inputSchema:{ type:"object", properties:{ deal_id:{type:"string"} }, required:["deal_id"] }},
      { name:"get_deal_brands", description:"List all available brands and device categories in the current MTN deal catalogue.", inputSchema:{ type:"object", properties:{} }},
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

      // ── DEAL FINDER HANDLERS ──────────────────────────────────────────────
      if (name === "search_deals") {
        var results = searchDeals(args);
        var title = "MTN March 2026 Deals";
        if (args.brand) title += " — " + args.brand;
        if (args.model) title += " " + args.model;
        if (args.storage) title += " " + args.storage;
        if (results.length === 0) {
          return textResult("No deals found matching your criteria. Try broadening your search — remove some filters and try again.");
        }
        var md = dealsToMarkdownTable(results, title);
        var summary = "Found **" + results.length + " deal(s)**";
        if (args.freebie_required) summary += " with freebies";
        return textResult(summary + "\n\n" + md);
      }

      if (name === "get_deal_freebies") {
        var freebies = FREEBIES_LIST;
        if (args.brand) {
          var fb = args.brand.toLowerCase();
          freebies = freebies.filter(function(f) { return f.compatible.some(function(c) { return c.toLowerCase().includes(fb); }); });
        }
        var lines = ["## 🎁 Available Freebies — MTN March 2026\n"];
        if (args.brand) lines[0] = "## 🎁 Available Freebies for " + args.brand + " — MTN March 2026\n";
        lines.push("| Freebie | Estimated Value | Compatible Brand |");
        lines.push("|---------|----------------|-----------------|");
        freebies.forEach(function(f) {
          lines.push("| **" + f.name + "** | R" + f.value.toLocaleString() + " | " + f.compatible.join(", ") + " |");
        });
        lines.push("\n_Freebies are subject to availability and deal selection._");
        return textResult(lines.join("\n"));
      }

      if (name === "compare_deals") {
        var ids = args.deal_ids;
        var deals = ids.map(function(id) { return DEAL_CATALOGUE.find(function(d) { return d.id === id.toUpperCase(); }); }).filter(Boolean);
        if (deals.length === 0) return textResult("No deals found for IDs: " + ids.join(", "));
        return textResult(compareDealsMarkdown(deals));
      }

      if (name === "get_deal_by_id") {
        var deal = DEAL_CATALOGUE.find(function(d) { return d.id === args.deal_id.toUpperCase(); });
        if (!deal) return textResult("Deal ID not found: " + args.deal_id);
        var lines = [
          "## " + deal.brand + " " + deal.model + " (" + deal.storage + ")",
          "",
          "| Field | Detail |",
          "|-------|--------|",
          "| **Deal ID** | " + deal.id + " |",
          "| **Brand** | " + deal.brand + " |",
          "| **Model** | " + deal.model + " |",
          "| **Storage** | " + deal.storage + " |",
          "| **Colours** | " + deal.colour + " |",
          "| **Network** | " + deal.network + " |",
          "| **Category** | " + deal.category + " |",
          "| **Price Plan** | " + deal.plan + " |",
          "| **Contract Term** | " + deal.term + " months |",
          "| **Monthly** | **R" + deal.monthly + "/pm** |",
          "| **Data** | " + deal.data_gb + "GB/month |",
          "| **Minutes** | " + deal.mins + " |",
          "| **Freebie** | " + (deal.freebie === "None" ? "—" : "🎁 " + deal.freebie) + " |",
          "| **Freebie Value** | " + (deal.freebie_value > 0 ? "R" + deal.freebie_value : "—") + " |",
          "| **Total Cost (" + deal.term + "m)** | R" + (deal.monthly * deal.term).toLocaleString() + " |",
        ];
        return textResult(lines.join("\n"));
      }

      if (name === "get_deal_brands") {
        var brands = {};
        DEAL_CATALOGUE.forEach(function(d) {
          if (!brands[d.brand]) brands[d.brand] = { categories: new Set(), count: 0 };
          brands[d.brand].categories.add(d.category);
          brands[d.brand].count++;
        });
        var lines = ["## 📱 Available Brands — MTN March 2026 Catalogue\n"];
        lines.push("| Brand | Device Types | # Deals |");
        lines.push("|-------|-------------|---------|");
        Object.keys(brands).forEach(function(brand) {
          var info = brands[brand];
          lines.push("| **" + brand + "** | " + Array.from(info.categories).join(", ") + " | " + info.count + " |");
        });
        lines.push("\n_Total deals in catalogue: " + DEAL_CATALOGUE.length + "_");
        return textResult(lines.join("\n"));
      }

      // ══════════════════════════════════════════════════════════════════════
      // ELK PAYMENTS TOOLS
      // ══════════════════════════════════════════════════════════════════════

      if (name === "elk_payment_summary") {
        var _from = args.from, _to = args.to, _chart = args.chart !== false;
        var r1 = await elkQuery({
          query: { bool: { filter: [dateFilter(_from, _to)] } },
          aggs: {
            by_status: { terms: { field: "businessStatusv1", size: 10 },
                         aggs: { amt: { sum: { field: "totalamount" } } } },
            grand_amt: { sum: { field: "totalamount" } }
          }
        });
        if (r1.status === "error") return textResult(r1);
        var buckets1 = (r1.aggregations && r1.aggregations.by_status && r1.aggregations.by_status.buckets) ? r1.aggregations.by_status.buckets : [];
        var grandAmt1 = (r1.aggregations && r1.aggregations.grand_amt) ? r1.aggregations.grand_amt.value : 0;
        var grandCnt1 = r1.hits && r1.hits.total ? r1.hits.total.value : 0;
        var successCnt1 = 0;
        var rows1 = buckets1.map(function(b) {
          var pct = grandCnt1 > 0 ? Math.round((b.doc_count / grandCnt1) * 100) : 0;
          var amt = (b.amt && b.amt.value) ? b.amt.value : 0;
          var icon = b.key === "Payment Successful" ? "SUCCESS   " :
                     b.key === "Payment Unsuccessful" ? "FAILED    " :
                     b.key === "User Abandoned" ? "ABANDONED " : "REFUNDED  ";
          if (b.key === "Payment Successful") successCnt1 = b.doc_count;
          return "| " + icon + " | " + String(b.doc_count).padStart(8) + " | " + String(pct).padStart(3) + "% | " + fmtRands(amt).padStart(16) + " |";
        });
        var successRate1 = grandCnt1 > 0 ? Math.round((successCnt1 / grandCnt1) * 100) : 0;
        var alert1 = successRate1 < 70 ? "\n> **ALERT:** Success rate " + successRate1 + "% is BELOW 70% threshold." : "\n> Success rate " + successRate1 + "% is within normal range.";
        var chartMd1 = "";
        if (_chart && buckets1.length > 0) {
          var cr1 = await elkPieChart("Payment Status " + _from + " to " + _to, buckets1);
          if (cr1.markdown) chartMd1 = "\n---\n" + cr1.markdown + "\n";
        }
        var lines1 = [
          "## MTN Payments Summary | " + _from + " to " + _to,
          "**Total:** " + grandCnt1.toLocaleString() + "  **Amount:** " + fmtRands(grandAmt1) + "  **Success Rate:** " + successRate1 + "%",
          "",
          "| Status     |    Count |    % |           Amount |",
          "|------------|----------|------|------------------|"
        ].concat(rows1).concat([
          "| **TOTAL**  | **" + grandCnt1.toLocaleString() + "** |      | **" + fmtRands(grandAmt1) + "** |",
          alert1,
          chartMd1
        ]);
        return textResult(lines1.join("\n"));
      }

      if (name === "elk_payment_by_source") {
        var _from2 = args.from, _to2 = args.to, _status2 = args.status, _chart2 = args.chart !== false;
        var filters2 = [dateFilter(_from2, _to2)];
        if (_status2) filters2.push({ term: { "businessStatusv1": _status2 } });
        var r2 = await elkQuery({
          query: { bool: { filter: filters2 } },
          aggs: {
            by_source: {
              terms: { field: "businessSourceSystem", size: 25 },
              aggs: {
                amt: { sum: { field: "totalamount" } },
                ok:  { filter: { term: { "businessStatusv1": "Payment Successful" } } }
              }
            }
          }
        });
        if (r2.status === "error") return textResult(r2);
        var buckets2 = (r2.aggregations && r2.aggregations.by_source) ? r2.aggregations.by_source.buckets : [];
        var grand2 = buckets2.reduce(function(s, b) { return s + b.doc_count; }, 0);
        var rows2 = buckets2.map(function(b) {
          var pct = grand2 > 0 ? Math.round((b.doc_count / grand2) * 100) : 0;
          var okCnt = (b.ok && b.ok.doc_count) ? b.ok.doc_count : 0;
          var sr = b.doc_count > 0 ? Math.round((okCnt / b.doc_count) * 100) : 0;
          var flag = sr >= 80 ? "OK  " : sr >= 60 ? "WARN" : "LOW!";
          return "| " + b.key.slice(0, 32).padEnd(32) + " | " + String(b.doc_count).padStart(8) + " | " + String(pct).padStart(3) + "% | " + fmtRands((b.amt && b.amt.value) ? b.amt.value : 0).padStart(14) + " | " + flag + " " + String(sr).padStart(3) + "% |";
        });
        var chartMd2 = "";
        if (_chart2 && buckets2.length > 0) {
          var cr2 = await elkBarChart("Payments by Source " + _from2 + " to " + _to2, buckets2, "Source System", "Transactions");
          if (cr2.markdown) chartMd2 = "\n---\n" + cr2.markdown + "\n";
        }
        var lines2 = [
          "## Payments by Source | " + _from2 + " to " + _to2 + (_status2 ? " | " + _status2 : ""),
          "",
          "| Source System                    |    Count |    % |         Amount | Success % |",
          "|----------------------------------|----------|------|----------------|-----------|"
        ].concat(rows2).concat([chartMd2]);
        return textResult(lines2.join("\n"));
      }

      if (name === "elk_failure_analysis") {
        var _from3 = args.from, _to3 = args.to, _grp = args.group_by, _ctype = args.chart_type || "bar", _topn = args.top_n || 10;
        var r3 = await elkQuery({
          query: { bool: { filter: [dateFilter(_from3, _to3), { term: { "businessStatusv1": "Payment Unsuccessful" } }] } },
          aggs: { breakdown: { terms: { field: _grp, size: _topn } } }
        });
        if (r3.status === "error") return textResult(r3);
        var buckets3 = (r3.aggregations && r3.aggregations.breakdown) ? r3.aggregations.breakdown.buckets : [];
        var grand3 = buckets3.reduce(function(s, b) { return s + b.doc_count; }, 0);
        var colLabel = _grp === "failureType" ? "Failure Category" : _grp === "failureSource" ? "Responsible Party" : "Failure Reason";
        var rows3 = buckets3.map(function(b, i) {
          var pct = grand3 > 0 ? Math.round((b.doc_count / grand3) * 100) : 0;
          var bar = "#".repeat(Math.round(pct / 5)).padEnd(20, ".");
          return "| " + String(i + 1).padStart(2) + " | " + b.key.slice(0, 48).padEnd(48) + " | " + String(b.doc_count).padStart(7) + " | " + String(pct).padStart(3) + "% | " + bar + " |";
        });
        var chartMd3 = "";
        if (buckets3.length > 0) {
          var cr3 = _ctype === "pie"
            ? await elkPieChart(colLabel + " " + _from3 + " to " + _to3, buckets3)
            : await elkBarChart(colLabel + " " + _from3 + " to " + _to3, buckets3, colLabel, "Failed Transactions");
          if (cr3.markdown) chartMd3 = "\n---\n" + cr3.markdown + "\n";
        }
        var lines3 = [
          "## Failure Analysis — " + colLabel + " | " + _from3 + " to " + _to3,
          "**Total Failed: " + grand3.toLocaleString() + "**",
          "",
          "|  # | " + colLabel.padEnd(48) + " |   Count |    % | Distribution         |",
          "|----|--------------------------------------------------|---------|------|----------------------|"
        ].concat(rows3).concat([chartMd3]);
        return textResult(lines3.join("\n"));
      }

      if (name === "elk_payment_trend") {
        var _from4 = args.from, _to4 = args.to, _int = args.interval, _st4 = args.status, _chart4 = args.chart !== false;
        var filters4 = [dateFilter(_from4, _to4)];
        if (_st4) filters4.push({ term: { "businessStatusv1": _st4 } });
        var r4 = await elkQuery({
          query: { bool: { filter: filters4 } },
          aggs: {
            over_time: {
              date_histogram: { field: "createddate", calendar_interval: _int, min_doc_count: 0,
                               extended_bounds: { min: _from4, max: _to4 } },
              aggs: {
                by_status: { terms: { field: "businessStatusv1", size: 5 } },
                total_amt: { sum: { field: "totalamount" } }
              }
            }
          }
        });
        if (r4.status === "error") return textResult(r4);
        var allBuckets4 = (r4.aggregations && r4.aggregations.over_time) ? r4.aggregations.over_time.buckets : [];
        var buckets4 = allBuckets4.filter(function(b) { return b.doc_count > 0; });
        var rows4 = buckets4.map(function(b) {
          var d = new Date(b.key_as_string || b.key).toLocaleDateString("en-ZA");
          var amt = fmtRands((b.total_amt && b.total_amt.value) ? b.total_amt.value : 0);
          var parts = ((b.by_status && b.by_status.buckets) ? b.by_status.buckets : []).map(function(s) {
            return s.key.replace("Payment ", "").replace("User ", "") + ": " + s.doc_count;
          }).join("  |  ");
          return "| " + d.padEnd(12) + " | " + String(b.doc_count).padStart(8) + " | " + amt.padStart(14) + " | " + parts + " |";
        });
        var chartMd4 = "";
        if (_chart4 && buckets4.length > 0) {
          var cr4 = await elkStackedBarChart("Payment Trend " + _int + "ly " + _from4 + " to " + _to4, buckets4, _int);
          if (cr4.markdown) chartMd4 = "\n---\n" + cr4.markdown + "\n";
        }
        var lines4 = [
          "## Payment Trend — " + _int + "ly | " + _from4 + " to " + _to4 + (_st4 ? " | " + _st4 : ""),
          "",
          "| Date         |    Count |         Amount | Breakdown |",
          "|--------------|----------|----------------|-----------|"
        ].concat(rows4).concat([chartMd4]);
        return textResult(lines4.join("\n"));
      }

      if (name === "elk_payment_lookup") {
        var clauses5 = [];
        if (args.payment_ref)    clauses5.push({ term: { "paymentreferencenumber.keyword": args.payment_ref } });
        if (args.order_id)       clauses5.push({ term: { "orderid.keyword": args.order_id } });
        if (args.transaction_id) clauses5.push({ term: { "transactionid.keyword": args.transaction_id } });
        if (args.msisdn)         clauses5.push({ term: { "communicationvalue.keyword": args.msisdn } });
        if (args.cust_id)        clauses5.push({ term: { "cust_id_value.keyword": args.cust_id } });
        if (clauses5.length === 0) return textResult({ status: "error", message: "Provide at least one: payment_ref, order_id, transaction_id, msisdn, or cust_id" });
        var filters5 = clauses5.slice();
        if (args.from && args.to) filters5.push(dateFilter(args.from, args.to));
        var r5 = await elkQuery({ query: { bool: { filter: filters5 } } }, 10);
        if (r5.status === "error") return textResult(r5);
        var hits5 = (r5.hits && r5.hits.hits) ? r5.hits.hits : [];
        if (hits5.length === 0) return textResult("No payment records found matching the search criteria.");
        var cards5 = hits5.map(function(h, idx) {
          var s = h._source;
          var date5 = s.createddate ? new Date(s.createddate).toLocaleString("en-ZA") : "N/A";
          var bStatus5 = s.businessStatusv1 || s.paymentstatus || "N/A";
          var amount5 = s.totalamount ? fmtRands(s.totalamount) : "N/A";
          var tableRows = [
            "### Record " + (idx + 1) + " of " + hits5.length,
            "| Field | Value |",
            "|-------|-------|",
            "| **Payment Ref** | " + (s.paymentreferencenumber || "N/A") + " |",
            "| **Transaction ID** | " + (s.transactionid || "N/A") + " |",
            "| **Order ID** | " + (s.orderid || "N/A") + " |",
            "| **Date / Time** | " + date5 + " |",
            "| **Status** | **" + bStatus5 + "** |",
            "| **Amount** | " + amount5 + " |",
            "| **Source System** | " + (s.businessSourceSystem || s.assourcesystem || "N/A") + " |",
            "| **Product** | " + (s.orderdescription || "N/A") + " |",
            "| **Payment Method** | " + (s.businessPaymentInstrument || s.paymentinstruments || "N/A") + " |",
            "| **Card Type** | " + (s.cardtype || "N/A") + " |",
            "| **Customer Bank** | " + (s.card_customer_bank_name || "N/A") + " |",
            "| **MSISDN** | " + (s.communicationvalue || "N/A") + " |"
          ];
          if (bStatus5 === "Payment Unsuccessful") {
            tableRows.push("| **Failure Reason** | " + (s.businessFailedReason || s.cardfailedreason || "N/A") + " |");
            tableRows.push("| **Failure Type** | " + (s.failureType || "N/A") + " |");
            tableRows.push("| **Responsible** | " + (s.failureSource || "N/A") + " |");
          }
          return tableRows.join("\n");
        });
        return textResult(["## Payment Lookup — " + hits5.length + " record(s) found"].concat(cards5).join("\n\n"));
      }

      if (name === "elk_revenue_summary") {
        var _from6 = args.from, _to6 = args.to, _grp6 = args.group_by, _chart6 = args.chart !== false;
        var r6 = await elkQuery({
          query: { bool: { filter: [dateFilter(_from6, _to6), { term: { "businessStatusv1": "Payment Successful" } }] } },
          aggs: {
            by_dim: {
              terms: { field: _grp6, size: 20 },
              aggs: {
                total_amt: { sum: { field: "totalamount" } },
                avg_amt:   { avg: { field: "totalamount" } }
              }
            },
            grand: { sum: { field: "totalamount" } }
          }
        });
        if (r6.status === "error") return textResult(r6);
        var buckets6 = (r6.aggregations && r6.aggregations.by_dim) ? r6.aggregations.by_dim.buckets : [];
        var grandAmt6 = (r6.aggregations && r6.aggregations.grand) ? r6.aggregations.grand.value : 0;
        var labelMap6 = { businessPaymentInstrument: "Payment Instrument", businessSourceSystem: "Source System", paidFor: "Product", cardtype: "Card Type", orderdescription: "Order Description" };
        var label6 = labelMap6[_grp6] || _grp6;
        var sorted6 = buckets6.slice().sort(function(a, b) { return ((b.total_amt && b.total_amt.value) || 0) - ((a.total_amt && a.total_amt.value) || 0); });
        var rows6 = sorted6.map(function(b) {
          var amt = (b.total_amt && b.total_amt.value) ? b.total_amt.value : 0;
          var avg = (b.avg_amt && b.avg_amt.value) ? b.avg_amt.value : 0;
          var pct = grandAmt6 > 0 ? Math.round((amt / grandAmt6) * 100) : 0;
          return "| " + b.key.slice(0, 35).padEnd(35) + " | " + String(b.doc_count).padStart(7) + " | " + fmtRands(amt).padStart(16) + " | " + String(pct).padStart(3) + "% | " + fmtRands(avg).padStart(12) + " |";
        });
        var chartMd6 = "";
        if (_chart6 && sorted6.length > 0) {
          var revBuckets6 = sorted6.map(function(b) { return { key: b.key, doc_count: Math.round(((b.total_amt && b.total_amt.value) || 0) / 100) }; });
          var cr6 = await elkBarChart("Revenue by " + label6 + " " + _from6 + " to " + _to6, revBuckets6, label6, "Revenue (R)");
          if (cr6.markdown) chartMd6 = "\n---\n" + cr6.markdown + "\n";
        }
        var lines6 = [
          "## Revenue by " + label6 + " | " + _from6 + " to " + _to6,
          "**Total Successful Revenue: " + fmtRands(grandAmt6) + "**",
          "",
          "| " + label6.padEnd(35) + " |   Count |          Revenue |    % |      Avg Amount |",
          "|" + "-".repeat(37) + "|---------|------------------|------|-----------------|"
        ].concat(rows6).concat([chartMd6]);
        return textResult(lines6.join("\n"));
      }

      if (name === "elk_bank_analysis") {
        var _from7 = args.from, _to7 = args.to, _topn7 = args.top_n || 10, _chart7 = args.chart !== false;
        var r7 = await elkQuery({
          query: { bool: { filter: [dateFilter(_from7, _to7)] } },
          aggs: {
            by_bank: {
              terms: { field: "card_customer_bank_name.keyword", size: _topn7 },
              aggs: {
                by_status: { terms: { field: "businessStatusv1", size: 5 } },
                total_amt: { sum: { field: "totalamount" } }
              }
            }
          }
        });
        if (r7.status === "error") return textResult(r7);
        var buckets7 = (r7.aggregations && r7.aggregations.by_bank) ? r7.aggregations.by_bank.buckets : [];
        var rows7 = buckets7.map(function(b) {
          var smap = {};
          ((b.by_status && b.by_status.buckets) ? b.by_status.buckets : []).forEach(function(s) { smap[s.key] = s.doc_count; });
          var ok7 = smap["Payment Successful"] || 0;
          var fail7 = smap["Payment Unsuccessful"] || 0;
          var aband7 = smap["User Abandoned"] || 0;
          var rate7 = b.doc_count > 0 ? Math.round((ok7 / b.doc_count) * 100) : 0;
          var flag7 = rate7 >= 80 ? "GOOD" : rate7 >= 60 ? "WARN" : "LOW!";
          return "| " + b.key.slice(0, 30).padEnd(30) + " | " + String(b.doc_count).padStart(7) + " | " + String(ok7).padStart(9) + " | " + String(fail7).padStart(7) + " | " + String(aband7).padStart(9) + " | " + flag7 + " " + String(rate7).padStart(3) + "% |";
        });
        var chartMd7 = "";
        if (_chart7 && buckets7.length > 0) {
          var rateBuckets7 = buckets7.map(function(b) {
            var ok7b = ((b.by_status && b.by_status.buckets) ? b.by_status.buckets : []).find(function(s) { return s.key === "Payment Successful"; });
            var okCnt7 = ok7b ? ok7b.doc_count : 0;
            return { key: b.key, doc_count: b.doc_count > 0 ? Math.round((okCnt7 / b.doc_count) * 100) : 0 };
          });
          var cr7 = await elkBarChart("Success Rate by Bank " + _from7 + " to " + _to7, rateBuckets7, "Bank", "Success Rate %");
          if (cr7.markdown) chartMd7 = "\n---\n" + cr7.markdown + "\n";
        }
        var lines7 = [
          "## Bank Analysis | " + _from7 + " to " + _to7,
          "",
          "| Bank                           |   Total | Successful |  Failed | Abandoned | Rate      |",
          "|--------------------------------|---------|------------|---------|-----------|-----------|"
        ].concat(rows7).concat([chartMd7]);
        return textResult(lines7.join("\n"));
      }

      if (name === "elk_raw_query") {
        var r8 = await elkQuery(args.query, args.size || 0);
        if (r8.status === "error") return textResult(r8);
        var total8 = (r8.hits && r8.hits.total) ? r8.hits.total.value : 0;
        var hits8 = (r8.hits && r8.hits.hits) ? r8.hits.hits : [];
        var out8 = "**Total matching documents:** " + total8.toLocaleString() + "\n\n";
        if (r8.aggregations) out8 += "**Aggregations:**\n```json\n" + JSON.stringify(r8.aggregations, null, 2) + "\n```\n";
        if (hits8.length > 0) {
          out8 += "**Sample hits (" + hits8.length + "):**\n";
          hits8.slice(0, 5).forEach(function(h, i) { out8 += "\n**[" + (i + 1) + "]** ```json\n" + JSON.stringify(h._source, null, 2) + "\n```\n"; });
        }
        return textResult(out8);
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
  console.error(`✅ MTN BSS MCP Server v4.0 running on port ${PORT}`);
  console.error(`   SSE endpoint:   http://0.0.0.0:${PORT}/sse`);
  console.error(`   Health check:   http://0.0.0.0:${PORT}/health`);
  console.error(`   Chart server:   http://0.0.0.0:${CHART_PORT}/charts`);
  console.error(`   Chart pub URL:  ${CHART_PUBLIC_URL}`);
  console.error(`   API base URL:   ${BASE_URL}`);
  console.error(`   31 tools ready: BSS + OCR + Charts + KB + ELK Payments + Deal Finder`);
});
