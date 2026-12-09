# Build Stage
FROM node:20-alpine AS builder

WORKDIR /app

COPY package*.json ./
RUN npm ci --no-audit --no-fund

ARG REACT_APP_API_BASE_URL=/api
ARG REACT_APP_GOOGLE_CLIENT_ID=""
ARG REACT_APP_GROQ_MODEL="openai/gpt-oss-120b"
ARG REACT_APP_AGORA_APP_ID=""

ENV REACT_APP_API_BASE_URL=$REACT_APP_API_BASE_URL \
    REACT_APP_GOOGLE_CLIENT_ID=$REACT_APP_GOOGLE_CLIENT_ID \
    REACT_APP_GROQ_MODEL=$REACT_APP_GROQ_MODEL \
    REACT_APP_AGORA_APP_ID=$REACT_APP_AGORA_APP_ID \
    GENERATE_SOURCEMAP=false

COPY . .
RUN npm run build

# Production Serving Stage
FROM nginx:alpine

COPY --from=builder /app/build /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget --quiet --tries=1 --spider http://127.0.0.1:80/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
