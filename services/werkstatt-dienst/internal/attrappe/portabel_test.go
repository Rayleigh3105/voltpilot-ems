package attrappe

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// TestPrintfFormateOhneBackslashAnfuehrung: Die Attrappen schreiben Skripte
// mit printf '<format>'. Ein \" im Format übersetzt das printf von bash (sh
// unter macOS) zu ", das von dash (sh unter Debian/Ubuntu, also in der CI)
// lässt es stehen. So lief der Werkstatt-Dienst lokal grün und in der CI rot:
// echo \"geraet=netz: 443 -> ...\" wurde dort zu einer Umleitung in eine
// Datei, und der Schritt tunnel sah kein geraet=. In einem Format in
// einfachen Anführungszeichen braucht " keinen Backslash.
func TestPrintfFormateOhneBackslashAnfuehrung(t *testing.T) {
	dateien, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range dateien {
		inhalt, err := os.ReadFile(d)
		if err != nil {
			t.Fatal(err)
		}
		for nr, zeile := range strings.Split(string(inhalt), "\n") {
			rest := zeile
			for {
				i := strings.Index(rest, "printf '")
				if i < 0 {
					break
				}
				rest = rest[i+len("printf '"):]
				format, danach, _ := strings.Cut(rest, "'")
				if strings.Contains(format, `\"`) {
					t.Errorf("%s:%d: printf-Format mit \\\" (dash lässt den Backslash stehen): %.80s", d, nr+1, format)
				}
				rest = danach
			}
		}
	}
}
