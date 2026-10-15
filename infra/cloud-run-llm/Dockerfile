ARG LLAMA_IMAGE=ghcr.io/ggml-org/llama.cpp@sha256:8a0a31d0b342f96b2c5453eedadbb0544d6d426bd43c9ea6f62b2bd2489be676
ARG GOLANG_IMAGE=golang:1.25-alpine
FROM ${GOLANG_IMAGE} AS gateway-build
WORKDIR /src
COPY gateway.go ./gateway.go
RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags="-s -w" -o /out/gateway ./gateway.go

FROM ${LLAMA_IMAGE}
ARG MODEL_URL
ARG MODEL_SHA256
ARG MODEL_LICENSE_URL
ARG MODEL_NOTICE_URL
ARG MODEL_CARD_URL
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates curl \
    && rm -rf /var/lib/apt/lists/* \
    && test -n "${MODEL_URL}" \
    && test -n "${MODEL_SHA256}" \
    && test -n "${MODEL_LICENSE_URL}" \
    && mkdir -p /models /licenses \
    && curl --fail --location --retry 5 --retry-all-errors --output /models/model.gguf "${MODEL_URL}" \
    && echo "${MODEL_SHA256}  /models/model.gguf" | sha256sum --check --status \
    && if [ -n "${MODEL_LICENSE_URL}" ]; then curl --fail --location --retry 3 --output /licenses/LICENSE "${MODEL_LICENSE_URL}"; fi \
    && if [ -n "${MODEL_NOTICE_URL}" ]; then curl --fail --location --retry 3 --output /licenses/NOTICE "${MODEL_NOTICE_URL}"; fi \
    && if [ -n "${MODEL_CARD_URL}" ]; then curl --fail --location --retry 3 --output /licenses/MODEL_CARD.md "${MODEL_CARD_URL}"; fi
COPY --from=gateway-build /out/gateway /app/gateway
ARG MODEL_ALIAS
ARG MODEL_REVISION
LABEL org.opencontainers.image.title="SocialAI public CPU inference runtime" \
      org.opencontainers.image.description="llama.cpp CPU server, bounded OpenAI-compatible gateway, and one public model checkpoint" \
      org.opencontainers.image.source="https://github.com/adskfauri/personal-ai-content-agent" \
      io.socialai.model.alias="${MODEL_ALIAS}" \
      io.socialai.model.revision="${MODEL_REVISION}"
ENV MODEL_PATH=/models/model.gguf \
    LLAMA_PORT=8081 \
    LLAMA_CTX_SIZE=4096 \
    LLAMA_MAX_TOKENS=800 \
    LLAMA_THREADS=2
EXPOSE 8080
ENTRYPOINT ["/app/gateway"]
