FROM oven/bun:1.4.5 AS build
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY tsconfig.json ./
COPY src ./src
RUN bun build src/cli.ts --compile --minify --outfile /app/vieta

# The compiled binary needs only glibc: no Bun, no Node, no node_modules in the final image.
FROM debian:bookworm-slim
ENV HOST=0.0.0.0 PORT=8787 VIETA_DB=/data/vieta.db
COPY --from=build /app/vieta /usr/local/bin/vieta
RUN useradd --system --create-home vieta && mkdir -p /data && chown vieta /data
USER vieta
VOLUME /data
EXPOSE 8787
ENTRYPOINT ["vieta"]
CMD ["serve"]
