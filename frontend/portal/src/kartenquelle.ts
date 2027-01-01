/**
 * Woher die Kartenkacheln kommen. Ein eigenes Modul, weil die Demo keinen fremden Dienst rufen darf und hier ihr
 * eigenes Kartenbild einsetzt, bevor die erste Karte entsteht.
 */
export const kartenquelle = {
  url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '© OpenStreetMap',
};
