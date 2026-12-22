/*
 * Chromium im Playwright-Lauf sieht keine Netzwechsel des Rechners.
 *
 * Chromium beobachtet unter Linux die Adressen aller Schnittstellen über einen
 * NETLINK_ROUTE-Socket (net/base/address_tracker_linux.cc). Kommt eine Adresse
 * hinzu oder fällt eine weg, schließt es alle Verbindungen mit
 * net::ERR_NETWORK_CHANGED - auch laufende Anfragen an den Entwicklungsserver
 * auf 127.0.0.1. Auf einem Rechner, auf dem nebenher Docker-Container starten
 * und enden (Testcontainers anderer Läufe), legt jeder Container eine
 * veth-Schnittstelle mit IPv6-Adresse an und räumt sie wieder ab. Fiel dabei
 * eine Modulanfrage weg, lief das Einstiegsmodul eines e2e-Wirts nie, #root
 * blieb leer und die erste Zusicherung lief nach 5 s ab (22.12.2026,
 * fernwartung.spec „bei 768 px“: src/live.ts und src/plausible.ts mit
 * ERR_NETWORK_CHANGED, 42 ms vor dem „network disconnect“ eines Containers).
 *
 * Diese Bibliothek wird nur dem Browser vorgeladen (LD_PRELOAD aus
 * playwright.netzwechsel.ts) und lässt genau diesen einen Socket scheitern.
 * Chromium hat dafür einen eigenen Weg: AddressTrackerLinux::Init ruft dann
 * AbortAndForceOnline, gilt als online und meldet keinen Wechsel mehr.
 * Einen Schalter dafür hat Chromium nicht (ignore_ip_address_changes setzt es
 * nur für an ein Netz gebundene Kontexte).
 *
 * Den echten Socket holt syscall() statt dlsym(RTLD_NEXT): so hängt die
 * Bibliothek an keiner libdl-Eigenheit.
 */
#define _GNU_SOURCE
#include <errno.h>
#include <linux/netlink.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <unistd.h>

int socket(int domain, int type, int protocol) {
  if (domain == AF_NETLINK && protocol == NETLINK_ROUTE) {
    errno = EACCES;
    return -1;
  }
  return (int)syscall(SYS_socket, domain, type, protocol);
}
