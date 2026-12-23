package biogasbild

// Faehigkeit is the heartbeat capability word (supports[]) of a box that reads
// the Biogas image with this package: its Messwerte-Bibliothek hands the
// biogas.* points of catalog family voltpilot.biogas_bild_v1 to the reader in
// layer1/biogas.go, and the samples carry a catalog version whose metadata the
// server knows. The Docker box's palette has no reader and refuses those points
// (driver_unavailable), so only the Go-core box kinds report the word
// (cloud.BuiltSupports). The vocabulary is checked across three languages:
// docs/contracts/v2/edge-supports-vectors.json against services/api's
// EdgeSupports.NAMES and the portal's capability table.
const Faehigkeit = "biogas_bild"
