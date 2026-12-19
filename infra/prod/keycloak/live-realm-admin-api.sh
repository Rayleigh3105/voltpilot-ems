#!/usr/bin/env bash
# Gibt dem Dienstkonto voltpilot-api eines BESTEHENDEN Realms den Client-Scope kc-admin-api. Ab Keycloak 26.8
# nimmt die Admin-Schnittstelle nur noch Token mit diesem Scope an; ohne ihn scheitert jede Kontoverwaltung des
# Portals. Keycloak legt den Scope beim Upgrade an, gibt ihn aber nur admin-cli und der Admin-Konsole - und ein
# Realm-Import aendert keinen bestehenden Realm.
#
#   angleichen  weist den Scope als Vorgabe-Scope zu (ein zweiter Lauf aendert nichts)
#   pruefen     liest nur; Exit 0 = zugewiesen, sonst 1
#
# Laeuft dort, wo kcadm.sh liegt (im Keycloak-Pod), NACH dem Upgrade und NACH `kcadm.sh config credentials ...`.
# Nur Bash-Bordmittel: das Keycloak-Image hat kein jq. Anleitung: live-realm-import.md.
set -euo pipefail

MODUS="${1:-}"
R="${REALM:-voltpilot}"
KC="${KCADM:-/opt/keycloak/bin/kcadm.sh}"
CLIENT=voltpilot-api
SCOPE=kc-admin-api

case "$MODUS" in
  angleichen|pruefen) ;;
  *) echo "Aufruf: live-realm-admin-api.sh angleichen|pruefen   (Realm: REALM=${R})" >&2; exit 2 ;;
esac

# Im Cluster setzt der Pod JAVA_TOOL_OPTIONS fuer den Server; Java schriebe sonst bei jedem Aufruf von kcadm
# "Picked up JAVA_TOOL_OPTIONS: ..." zwischen die Zeilen dieses Skripts.
kc() { (unset JAVA_TOOL_OPTIONS; "$KC" "$@"); }

client_id="$(kc get clients -r "$R" -q "clientId=$CLIENT" --fields id --format csv --noquotes)"
if [[ -z "$client_id" ]]; then echo "FEHLER: Client $CLIENT fehlt im Realm $R" >&2; exit 1; fi

zugewiesen() {
  local namen
  namen="$(kc get "clients/$client_id/default-client-scopes" -r "$R" --fields name --format csv --noquotes)"
  [[ $'\n'"$namen"$'\n' == *$'\n'"$SCOPE"$'\n'* ]]
}

if zugewiesen; then echo "Client $CLIENT im Realm $R traegt den Scope $SCOPE."; exit 0; fi
if [[ "$MODUS" == pruefen ]]; then echo "ABWEICHUNG Client $CLIENT: Scope $SCOPE fehlt"; exit 1; fi

scope_id=""
while IFS=, read -r id name; do
  if [[ "$name" == "$SCOPE" ]]; then scope_id="$id"; fi
done <<< "$(kc get client-scopes -r "$R" --fields id,name --format csv --noquotes)"
if [[ -z "$scope_id" ]]; then
  echo "FEHLER: Realm $R hat keinen Scope $SCOPE - laeuft hier schon Keycloak 26.8?" >&2
  exit 1
fi
kc update "clients/$client_id/default-client-scopes/$scope_id" -r "$R" -n
if ! zugewiesen; then echo "FEHLER: Der Scope $SCOPE ist nach der Zuweisung nicht da" >&2; exit 1; fi
echo "Client $CLIENT im Realm $R traegt jetzt den Scope $SCOPE."
