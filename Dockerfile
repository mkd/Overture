# Stage 1: Build Hyperion C++26 UCI engine with embedded SFNNv19 NNUE
FROM debian:trixie AS hyperion-builder

ARG HYPERION_REPO=https://github.com/mkd/hyperion.git
ARG HYPERION_REF=main

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    g++ \
    git \
    make \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /build
RUN git clone "${HYPERION_REPO}" hyperion \
  && cd hyperion \
  && git checkout "${HYPERION_REF}"

WORKDIR /build/hyperion
RUN make net \
  && for f in nn-*.nnue; do [ -f "$f" ] && ln -sf "../$f" "src/$f" && ln -sf "../../../$f" "src/stockfish_probe/nnue/$f"; done \
  && ARCH_TARGET="$(uname -m)" \
  && if [ "$ARCH_TARGET" = "x86_64" ]; then HYPERION_ARCH="x86-64-avx2"; else HYPERION_ARCH="arm64-dotprod"; fi \
  && mkdir -p /out \
  && make -j2 ARCH="${HYPERION_ARCH}" PORTABLE=0 LTO=0 STRIP=1 OUT=/out/hyperion build \
  && cd /tmp \
  && printf "uci\nisready\nquit\n" | /out/hyperion | grep -q "readyok"

# Stage 2: Overture Bun runtime + Hyperion binary
FROM oven/bun:1-debian AS runtime

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates \
    curl \
    libstdc++6 \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV PORT=3420
ENV HYPERION_BIN=/opt/hyperion/hyperion
ENV HYPERION_MAX_WORKERS=2
ENV HYPERION_THREADS=1
ENV HYPERION_HASH_MB=128

RUN mkdir -p /opt/hyperion
COPY --from=hyperion-builder /out/hyperion /opt/hyperion/hyperion
RUN chmod 755 /opt/hyperion/hyperion

WORKDIR /app

COPY package.json bun.lock tsconfig.base.json tsconfig.json ./
COPY packages/core/package.json packages/core/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json

RUN bun install --frozen-lockfile

COPY packages ./packages
COPY apps ./apps

RUN if [ -f apps/web/package.json ]; then bun run --cwd apps/web build && test -f apps/web/dist/index.html; fi

ARG GIT_SHA=unknown
ENV GIT_SHA=${GIT_SHA}

EXPOSE 3420

CMD ["bun", "apps/server/src/index.ts"]
