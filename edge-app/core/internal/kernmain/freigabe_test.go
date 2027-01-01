package kernmain

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/agent"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/geraetesuche"
	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/web"
)

// Audit finding CORE-3, as the person at the box page meets it on each box type:
// saving the inverter form unchanged keeps the control grant, saving it with another
// battery sign takes it away - on the page and in the grant file the next start reads.
func TestSavingAnotherSignOnTheBoxPageTakesTheGrantOnEveryBoxType(t *testing.T) {
	for _, boxArt := range []string{
		geraetesuche.BoxArtDocker, geraetesuche.BoxArtEdgeLight, geraetesuche.BoxArtEdgeIndustrie,
	} {
		t.Run(boxArt, func(t *testing.T) {
			t.Parallel()
			cfg := boxConfig(t, boxArt)
			grantFile := filepath.Join(cfg.DataDir, "calibration-certified.json")
			start := func() http.Handler {
				a, err := agent.New(cfg)
				if err != nil {
					t.Fatal(err)
				}
				return web.Handler(a.State, a, a, a, a.History(), a, a, a, a, a, a, a, a, a, nil)
			}
			save := func(box http.Handler, battSign bool) {
				t.Helper()
				body, _ := json.Marshal(map[string]any{
					"brand": "deye", "model": "sun-12k-sg04lp3",
					"connection": map[string]any{
						"ip": "192.168.0.28", "port": 8899, "serial": "2985159064", "mb_slave_id": 1,
						"invert_grid_sign": false, "invert_batt_sign": battSign,
						"power_scale": 0, "control_write_fc": 0,
						"remote_mode": "auto", "remote_watchdog_s": 0, "remote_battery_strategy": 0,
					},
				})
				res := httptest.NewRecorder()
				req := httptest.NewRequest(http.MethodPost, "/api/inverter", bytes.NewReader(body))
				req.Header.Set("Content-Type", "application/json")
				box.ServeHTTP(res, req)
				if res.Code != http.StatusOK {
					t.Fatalf("POST /api/inverter: %d %s", res.Code, res.Body)
				}
			}
			granted := func(box http.Handler) bool {
				t.Helper()
				res := httptest.NewRecorder()
				box.ServeHTTP(res, httptest.NewRequest(http.MethodGet, "/api/calibration", nil))
				var page struct {
					Calibration struct {
						DeviceCertified bool `json:"device_certified"`
					} `json:"calibration"`
				}
				if err := json.Unmarshal(res.Body.Bytes(), &page); err != nil {
					t.Fatalf("GET /api/calibration: %v %s", err, res.Body)
				}
				return page.Calibration.DeviceCertified
			}

			save(start(), false)
			if err := os.WriteFile(grantFile,
				[]byte(`{"version":1,"families":["hybrid_3p"],"paths":{"hybrid_3p":"remote"}}`), 0o600); err != nil {
				t.Fatal(err)
			}
			box := start()
			save(box, false)
			if !granted(box) {
				t.Fatal("saving the form unchanged took the grant")
			}
			save(box, true)
			if granted(box) {
				t.Fatal("the grant is still there with the other battery sign")
			}
			if granted(start()) {
				t.Fatal("the next start brought the grant back")
			}
		})
	}
}
