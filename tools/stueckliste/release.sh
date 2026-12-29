#!/usr/bin/env bash
# release.sh - erzeugt die Stueckliste einer Box-Fassung und haengt sie an ihr
# Forgejo-Release. Die Release-Workflows rufen es NACH dem Veroeffentlichen und
# mit continue-on-error: eine fehlende Stueckliste haelt kein Release auf,
# sondern wird vom taeglichen Abgleich gemeldet.
#
#   release.sh edge-light|edge-industrie <tag> <go-programm>...
#   release.sh docker <tag> <image-basis> <image-tag>
set -euo pipefail

hier="$(cd "$(dirname "$0")" && pwd)"
repo="$(cd "$hier/../.." && pwd)"
# shellcheck source=../ota/release-publish.sh
. "$repo/tools/ota/release-publish.sh"

# Fest samt Pruefsumme: das Werkzeug laeuft mit der Anmeldung an der Registry.
SYFT_VERSION="1.58.0"
SYFT_SHA256="8bf6b1b9f1cd0b9eaca595f8f4b45f5d2815850a5b0f78d31fac0023772d24e8"

linie="${1:?Linie fehlt}"
tag="${2:?Tag fehlt}"
shift 2

arbeit="$(mktemp -d)"
trap 'rm -rf "$arbeit"' EXIT
ausgabe="$arbeit/stueckliste-$linie.cdx.json"
args=()

if [ "$linie" = docker ]; then
	basis="${1:?Image-Basis fehlt}"
	bild_tag="${2:?Image-Tag fehlt}"
	curl -fsSL -o "$arbeit/syft.tar.gz" \
		"https://github.com/anchore/syft/releases/download/v$SYFT_VERSION/syft_${SYFT_VERSION}_linux_amd64.tar.gz"
	echo "$SYFT_SHA256  $arbeit/syft.tar.gz" | sha256sum -c - >/dev/null
	tar -xzf "$arbeit/syft.tar.gz" -C "$arbeit" syft
	for teil in core nodered updater; do
		for arch in amd64 arm64; do
			SYFT_CHECK_FOR_APP_UPDATE=false "$arbeit/syft" scan "registry:$basis/edge-app-$teil:$bild_tag" \
				--platform "linux/$arch" -q -o "cyclonedx-json=$arbeit/$teil-$arch.json"
			args+=(--syft "$teil=$arbeit/$teil-$arch.json")
		done
	done
else
	for programm in "$@"; do
		args+=(--programm "$programm")
	done
fi

python3 "$hier/stueckliste.py" "$linie" --fassung "$tag" --repo "$repo" --ausgabe "$ausgabe" "${args[@]}"

auth="$(ota_forgejo_auth_header "${VP_OTA_FORGEJO_TOKEN:-}" "${FORGEJO_USERNAME:-}" "${FORGEJO_PASSWORD:-}")" ||
	ota_die "Keine Forgejo-Zugangsdaten zum Anhaengen der Stueckliste."
base="${GITHUB_SERVER_URL:-https://git.tecmaxx.de}"
rel="$(ota_forgejo_release_id "$base" "${GITHUB_REPOSITORY:-mamotec/voltpilot-ems}" "$tag" "$auth")"
ota_forgejo_upload "$base" "${GITHUB_REPOSITORY:-mamotec/voltpilot-ems}" "$rel" "$ausgabe" "$auth"
