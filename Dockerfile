FROM node:20-alpine

# Native deps for canvas (charts) and tesseract (OCR)
RUN apk add --no-cache \
    python3 make g++ \
    cairo-dev jpeg-dev pango-dev giflib-dev librsvg-dev \
    tesseract-ocr tesseract-ocr-data-eng

WORKDIR /app

COPY package.json .
RUN npm install --legacy-peer-deps

COPY src/ ./src/

ENV MTN_API_BASE_URL=http://mtn_stub_api:3000
ENV MCP_PORT=5005
ENV NODE_ENV=production

EXPOSE 5005

CMD ["node", "src/index.js"]
