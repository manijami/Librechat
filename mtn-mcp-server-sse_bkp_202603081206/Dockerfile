FROM node:20-alpine

RUN apk add --no-cache \
    python3 make g++ \
    cairo-dev jpeg-dev pango-dev giflib-dev librsvg-dev \
    fontconfig ttf-dejavu \
    tesseract-ocr tesseract-ocr-data-eng

WORKDIR /app

COPY package.json .
RUN npm install --legacy-peer-deps

COPY src/ ./src/

ENV MTN_API_BASE_URL=http://mtn_stub_api:3000
ENV MCP_PORT=5005
ENV CHART_SERVER_PORT=5006
ENV CHART_PUBLIC_URL=http://localhost:5006/charts
ENV NODE_ENV=production

EXPOSE 5005
EXPOSE 5006

CMD ["node", "src/index.js"]
