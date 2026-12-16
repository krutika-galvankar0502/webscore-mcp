# webscore-mcp in a container (stdio transport).
# Without WEBSCORE_API_KEY it starts in mock mode: every tool works with sample data, so
# directory checks can list and call the tools without a key and without spending real scans.
# For real data: docker run -i --rm -e WEBSCORE_API_KEY=waa_your_key -e WEBSCORE_MOCK=0 <image>
FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force
COPY index.js server.js format.js mock.js ./
ENV NODE_ENV=production WEBSCORE_MOCK=1
USER node
ENTRYPOINT ["node", "index.js"]
