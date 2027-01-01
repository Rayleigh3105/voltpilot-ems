package cloud

import (
	"encoding/json"
	"os"
	"reflect"
	"testing"
)

// The heartbeat block is a contract with the cloud (VOE-597): every field of
// the shared vectors survives the box's type, and it adds none of its own.
func TestThePhaseProtectionBlockMatchesTheSharedVectors(t *testing.T) {
	raw, err := os.ReadFile("../../../../docs/contracts/status-phase-protection-vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	var doc struct {
		Cases []struct {
			Name  string          `json:"name"`
			Block json.RawMessage `json:"block"`
		} `json:"cases"`
	}
	if err := json.Unmarshal(raw, &doc); err != nil || len(doc.Cases) == 0 {
		t.Fatalf("vectors: %v", err)
	}
	for _, c := range doc.Cases {
		var typed PhaseProtectionSummary
		var want, got any
		if err := json.Unmarshal(c.Block, &typed); err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		out, err := json.Marshal(typed)
		if err != nil {
			t.Fatalf("%s: %v", c.Name, err)
		}
		_ = json.Unmarshal(c.Block, &want)
		_ = json.Unmarshal(out, &got)
		if !reflect.DeepEqual(got, want) {
			t.Errorf("%s:\n got %s\nwant %s", c.Name, out, c.Block)
		}
	}
}
