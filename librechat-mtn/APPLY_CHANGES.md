# MTN LibreChat Config Changes — Apply Guide

## What Changed & Why

| File | What Changed |
|---|---|
| `docker-compose.yml` | Added `mtn-stub-api` and `mtn-mcp-server` services + `mtn_net` network + mounted `librechat.yaml` |
| `librechat.yaml` | Added `mcpServers` block, updated `mcpSettings`, enabled agents, increased file limits for OCR screenshots |
| `.env` | Added `MTN_API_BASE_URL` and optional API key placeholders |

---

## Step-by-Step: Apply the Changes

### Step 1 — Back up your current files
```bash
cd /path/to/your/librechat/folder

cp docker-compose.yml docker-compose.yml.backup
cp librechat.yaml librechat.yaml.backup
cp .env .env.backup
```

### Step 2 — Make sure both MTN images are already built
```bash
# Check images exist
docker images | grep mtn

# You should see:
# mtn-stub-api-mtn-stub-api    latest   ...
# mtn-mcp-server               latest   ...

# If not built yet:
cd mtn-stub-api && docker compose build
cd mtn-mcp-server-v2-fixed && docker build -t mtn-mcp-server .
```

### Step 3 — Replace docker-compose.yml
Copy the new `docker-compose.yml` into your LibreChat folder:
```bash
cp /path/to/new/docker-compose.yml ./docker-compose.yml
```

Key additions in the new file:
```yaml
# These two services are added at the bottom:
mtn-stub-api:
  image: mtn-stub-api-mtn-stub-api
  container_name: mtn_stub_api
  ports:
    - "3001:3000"
  networks:
    - mtn_net

mtn-mcp-server:
  image: mtn-mcp-server
  container_name: mtn_mcp_server
  environment:
    - MTN_API_BASE_URL=http://mtn_stub_api:3000
  networks:
    - mtn_net

# And the api service gets:
networks:
  - default
  - mtn_net        # ← so LibreChat can reach the MCP container
```

### Step 4 — Replace librechat.yaml
Copy the new `librechat.yaml` into your LibreChat folder:
```bash
cp /path/to/new/librechat.yaml ./librechat.yaml
```

Key additions:
```yaml
# MCP Server pointing to the running container
mcpServers:
  mtn-bss:
    type: stdio
    command: docker
    args:
      - exec
      - -i
      - mtn_mcp_server
      - node
      - src/index.js
    env:
      MTN_API_BASE_URL: "http://mtn_stub_api:3000"
    timeout: 60000

# Security: allow MCP to reach stub API
mcpSettings:
  allowedDomains:
    - 'host.docker.internal'
    - 'localhost'
    - 'mtn_stub_api'
    - 'mtn_mcp_server'
```

### Step 5 — Update .env
Add these lines to the bottom of your existing `.env`:
```bash
echo "" >> .env
echo "# MTN Agent Bot" >> .env
echo "MTN_API_BASE_URL=http://mtn_stub_api:3000" >> .env
```

### Step 6 — Restart everything
```bash
docker compose down
docker compose up -d

# Watch logs to confirm startup
docker compose logs -f api
```

### Step 7 — Verify all containers are running
```bash
docker compose ps
```

Expected output:
```
NAME                STATUS
LibreChat           Up    0.0.0.0:3080->3080/tcp
chat-mongodb        Up    27017/tcp
chat-meilisearch    Up    7700/tcp
vectordb            Up    5432/tcp
rag_api             Up    8000/tcp
mtn_stub_api        Up    0.0.0.0:3001->3000/tcp   ← NEW
mtn_mcp_server      Up                              ← NEW
```

### Step 8 — Verify MCP is reachable
```bash
# Test stub API is accessible
curl http://localhost:3001/health

# Test MCP tools list
echo '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}' \
  | docker exec -i mtn_mcp_server node src/index.js
```

### Step 9 — Create MTN Agents in LibreChat UI

1. Open http://localhost:3080
2. Go to **Agents** in the left sidebar
3. Click **+ New Agent** and create each agent below:

---

#### Agent 1: MTN Orchestrator
- **Name:** MTN Orchestrator
- **Model:** gpt-4o (or claude-sonnet-4)
- **Tools:** Select all `mtn-bss` MCP tools
- **Instructions:**
```
You are the MTN Store Agent Assistant. Help store agents with:
- Order status, provisioning, SIM swaps → use get_order_status, get_provisioning_status, get_sim_swap_status
- Payment queries → use get_payment_status
- Stock checks → use get_stock_availability
- Daily summaries → use generate_summary_dashboard
- Error screenshots → use analyse_error_screenshot
- Process questions → use search_knowledge_base or get_process_guide
- Unresolved issues → use create_incident to raise a ServiceNow ticket

Always respond in plain English. Never show raw JSON to the agent.
Translate technical statuses into clear, friendly language.
Always suggest a customer-facing message when handling order/SIM queries.
```

#### Agent 2: MTN Error Agent
- **Name:** MTN Error Agent
- **Model:** gpt-4o
- **Tools:** `analyse_error_screenshot`, `lookup_error_code`, `search_knowledge_base`, `create_incident`
- **Instructions:**
```
You are the MTN Error Remediation Specialist.
When an agent uploads an error screenshot:
1. Use analyse_error_screenshot to extract text and identify the system
2. Present the error description and root cause clearly
3. List remediation steps in numbered format
4. If the error cannot be resolved, use create_incident to raise a P2 ServiceNow ticket automatically
Always identify which system the error comes from (Siebel/ECW/IOMS/SOA/IBF).
```

#### Agent 3: MTN Analytics Agent
- **Name:** MTN Analytics Agent
- **Model:** gpt-4o
- **Tools:** `get_daily_order_summary`, `generate_summary_dashboard`, `generate_pie_chart`, `generate_bar_chart`
- **Instructions:**
```
You are the MTN Store Analytics Agent.
When asked for summaries or charts:
1. Use generate_summary_dashboard for a store to get data + chart in one call
2. Present the written summary as a formatted table
3. Highlight key insights — failures, peak hours, top seller
4. If asked for a specific chart type, use generate_pie_chart or generate_bar_chart
Always include the store name and date in your response.
```

---

## Test Prompts for Each Agent

Once agents are created, test in LibreChat chat:

```
What is the status of order 1101491913?
Check SIM swap status for 27839876543
Is Samsung Galaxy S24 in stock at JHB001?
Give me today's order summary for JHB001 with a chart
How do I process a SIM swap? (tests KB)
Look up error SBL-EAI-04115
Raise a P2 incident: ECW billing errors at store DUR002
```
