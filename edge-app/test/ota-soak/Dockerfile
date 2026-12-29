# Der Pruefstand als Image: ein eigener Docker-Daemon, die Skripte, vp-ota und
# die Quellen, aus denen er den Updater mit der Wegwerf-Wurzel baut. Alles
# kommt ueber den Build-Kontext hinein, nie ueber einen Bind-Mount (warum:
# container.sh).
#
# Baut run.sh; Kontext ist edge-app, GO_FASSUNG kommt aus core/go.mod.
ARG GO_FASSUNG
FROM golang:${GO_FASSUNG}-alpine AS build
WORKDIR /src
COPY core/go.mod core/go.sum ./
RUN go mod download
COPY core/cmd ./cmd
COPY core/internal ./internal
RUN CGO_ENABLED=0 go build -trimpath -o /out/vp-ota ./cmd/vp-ota

FROM docker:29-dind
RUN apk add --no-cache bash curl python3
COPY --from=build /out/vp-ota /usr/local/bin/vp-ota
COPY core/go.mod core/go.sum core/Dockerfile.updater /edge-app/core/
COPY core/cmd /edge-app/core/cmd
COPY core/internal /edge-app/core/internal
COPY test/ota-soak/run.sh test/ota-soak/lib.sh /edge-app/test/ota-soak/
# Leer = der Daemon lauscht nur auf seinem Unix-Socket, ohne TLS-Port.
ENV DOCKER_TLS_CERTDIR= VP_SOAK_INNEN=1
