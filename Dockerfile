ARG BUILD_FROM
FROM golang:1.22-alpine AS build

WORKDIR /src
RUN apk add --no-cache ca-certificates

COPY . .
RUN go build -trimpath -ldflags="-s -w" -o /out/media-browser ./...

FROM $BUILD_FROM
WORKDIR /app
COPY --from=build /out/media-browser /app/media-browser
CMD ["/app/media-browser"]

