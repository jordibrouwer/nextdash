# Build stage
FROM --platform=$BUILDPLATFORM golang:1.26-alpine AS builder

WORKDIR /app

COPY go.mod go.sum ./
RUN go mod download

COPY . .

# Precompute static asset hashes at build time (served from embed in production).
RUN go run scripts/gen-asset-hashes.go

# TARGETOS/TARGETARCH are set automatically by buildx per platform in the
# build matrix (e.g. linux/arm64). Combined with --platform=$BUILDPLATFORM
# above, this makes Go cross-compile natively instead of compiling under
# QEMU emulation, which is dramatically faster for arm64 builds.
ARG TARGETOS
ARG TARGETARCH
# v7 for linux/arm/v7, empty elsewhere.
ARG TARGETVARIANT
ARG VERSION=dev
ARG COMMIT=unknown
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH GOARM=${TARGETVARIANT#v} go build \
    -ldflags "-s -w -X github.com/jordibrouwer/nextDash/internal/app.buildVersion=${VERSION} -X github.com/jordibrouwer/nextDash/internal/app.buildCommit=${COMMIT}" \
    -o main .

# Final stage — binary only; static/templates/locales come from go:embed.
FROM alpine:3.25 AS runtime

# monolith saves a whole page as one file, for Config -> Data & backups ->
# Sources -> Local copies. Included because a container is not a place anyone
# can install something into afterwards: without it that feature is present in
# the UI and permanently unavailable, which is worse than not offering it.
# Around 6 MB. Alpine 3.25 ships 2.10.1, whose quiet flag is -q where 2.8's was
# -s -- archive_monolith.go reads --help and uses whichever this build has.
# `apk upgrade` first: the alpine:3.24 tag can lag behind its own package
# repository, and a busybox or openssl fix that is already there would
# otherwise wait for the next base image. Trivy in CI and the release
# preflight fail the build on a fixed HIGH, so this keeps a release possible.
RUN apk --no-cache upgrade \
    && apk --no-cache add ca-certificates tzdata su-exec monolith \
    && addgroup -S nextdash \
    && adduser -S nextdash -G nextdash

WORKDIR /app

COPY --from=builder /app/main .
COPY scripts/docker-entrypoint.sh /entrypoint.sh

RUN chmod +x /entrypoint.sh \
    && mkdir -p /app/data && chown nextdash:nextdash /app/data

EXPOSE 8080

ENV PORT=8080

ENTRYPOINT ["/entrypoint.sh"]

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
    CMD h="${NEXTDASH_LISTEN_ADDR:-127.0.0.1}"; \
        case "$h" in 0.0.0.0) h=127.0.0.1 ;; ::) h="[::1]" ;; \[*) ;; *:*) h="[$h]" ;; esac; \
        wget -qO- "http://$h:${PORT:-8080}/api/health" >/dev/null || exit 1
