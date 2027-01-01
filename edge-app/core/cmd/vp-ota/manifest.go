package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"git.tecmaxx.de/mamotec/voltpilot-ems/edge-app/core/internal/otaverify"
)

func cmdManifest(args []string) error {
	fs := flag.NewFlagSet("manifest", flag.ExitOnError)
	release := fs.String("release", "", "Release-Tag edge-JJJJ.MM.N oder edge-light-JJJJ.MM.N (Pflicht)")
	seq := fs.Int64("seq", 0, "release_seq - die monotone Ordnung aus dem Register (Pflicht)")
	commit := fs.String("commit", "", "target_commit im voltpilot-ems-Repo (Pflicht)")
	minFrom := fs.Int64("min-from-seq", 0, "Anti-Rollback-Boden: darunter fehlt eine Zwischenstufe")
	stateSchema := fs.Int("state-schema", 1, "/data-Zustandsversion, die dieses Release unterstuetzt")
	keyID := fs.String("key-id", "", "signing_key_id des Release-Schluessels (Pflicht)")
	validUntil := fs.String("valid-until", "", "advisory (RFC 3339), nie ein Ablehnungsgrund")
	allowDowngrade := fs.Bool("allow-downgrade", false, "bewusster Tief-Rollback freigeben")
	notes := fs.String("notes", "", "Release-Notiz fuer Register und Oberflaeche")
	urgent := fs.Bool("urgent", false,
		"Eil-Release: der autonome Tausch verschiebt nicht, sondern stellt die Anlage zuerst bewusst neutral")
	out := fs.String("out", "release.json", "Zieldatei")
	var artifacts stringList
	fs.Var(&artifacts, "artifact", "name=ref@sha256:… (Docker-Box, mehrfach angebbar)")
	var binaries stringList
	fs.Var(&binaries, "binary",
		"name:GOOS/GOARCH=programm[,programm.gz] (Edge Light, je Architektur einmal; ohne ,… gilt programm.gz)")
	skripte := fs.String("skripte", "",
		"Edge Light und Edge Industrie: der Skriptstand (edge-light-openwrt.tar.gz bzw. edge-industrie-skripte.tar.gz); Pruefsumme und Groesse kommen signiert ins Manifest (fuer die Werkstatt)")
	pakete := fs.String("pakete", "",
		"Edge Light: der Paket-Anhang edge-light-pakete.tar.gz (OpenWrt-Pakete fuer den Direktvermarkter-Anschluss); Pruefsumme und Groesse kommen signiert ins Manifest - Werkstatt UND Box installieren nur aus der geprueften Datei")
	wartung := fs.String("wartung", "",
		"Edge Industrie: das Tunnel-Programm vp-wartung-linux-arm; Pruefsumme und Groesse kommen signiert ins Manifest (fuer die Werkstatt, kein Bestandteil des Updates)")
	grundprogramm := fs.String("grundprogramm", "",
		"Edge Industrie: die CODESYS-Bootapplikation des Basisprojekts, gepackt als edge-industrie-grundprogramm.tar.gz (optional, auch bei Edge Industrie; Pruefsumme und Groesse kommen signiert ins Manifest, fuer die Werkstatt, kein Bestandteil des Updates)")
	var backends stringList
	fs.Var(&backends, "backend", "Apply-Backend, fuer das dieses Release gilt (Vorgabe: compose, mit --binary light, unter edge-industrie-JJJJ.MM.N industrie)")
	fs.Usage = func() {
		fmt.Fprint(os.Stderr, `vp-ota manifest - unsigniertes release.json erzeugen

Die Referenzen MUESSEN voll digest-gepinnt sein (…@sha256:…). Ein Tag waere
kein Pin: die Integritaet des Releases haengt genau daran, dass die Bytes
festgenagelt sind.

Beispiel:

  vp-ota manifest \
    --release edge-2026.08.0 --seq 12 --commit 3bf8c03 \
    --artifact core=git.tecmaxx.de/mamotec/voltpilot-ems/edge-app-core@sha256:… \
    --artifact nodered=git.tecmaxx.de/mamotec/voltpilot-ems/edge-app-nodered@sha256:… \
    --artifact updater=git.tecmaxx.de/mamotec/voltpilot-ems/edge-app-updater@sha256:… \
    --min-from-seq 9 --state-schema 3 --key-id rel-2026-a \
    --out release.json

Ein Edge-Light-Release (Box-Art light) traegt statt Images ein Programm je
Architektur. Das Werkzeug liest die rohe Datei UND die gepackte Lieferung,
prueft, dass die Lieferung genau das Programm entpackt, und schreibt
Pruefsummen und Groessen beider ins Manifest:

  vp-ota manifest \
    --release edge-light-2026.11.1 --seq 14 --commit 3bf8c03 \
    --binary vp-edge-light:linux/mipsle=dist/vp-edge-light-linux-mipsle \
    --binary vp-edge-light:linux/arm64=dist/vp-edge-light-linux-arm64 \
    --binary vp-edge-light:linux/arm=dist/vp-edge-light-linux-arm \
    --skripte dist/edge-light-openwrt.tar.gz \
    --pakete dist/edge-light-pakete.tar.gz \
    --state-schema 3 --key-id rel-2026-a --out release.json

Mit --skripte traegt das Manifest auch den Skriptstand (edge-light/openwrt):
Die Box wendet ihn beim Update nicht an; der Werkstatt-Dienst legt ihn beim
Einrichten auf die Box und prueft ihn gegen diese signierte Pruefsumme.

Mit --pakete traegt es den Paket-Anhang (edge-light/scripts/pakete-paket.py,
Pins edge-light/openwrt/pakete.json): die OpenWrt-Pakete des Direktvermarkter-
Anschlusses. Werkstatt (install.sh) und Box (Feld-Update) installieren sie
nur aus der Datei, deren Pruefsumme hier signiert steht.

Ein Edge-Industrie-Release (WAGO PFC200, Box-Art industrie) heisst
edge-industrie-JJJJ.MM.N und traegt nur das Programm fuer linux/arm, ohne
Skriptstand; das Backend folgt dem Namen:

  vp-ota manifest \
    --release edge-industrie-2026.11.1 --seq 15 --commit 3bf8c03 \
    --binary vp-edge-industrie:linux/arm=dist/vp-edge-industrie-linux-arm \
    --state-schema 3 --key-id rel-2026-a --out release.json

`)
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return err
	}
	if *release == "" || *seq == 0 || *commit == "" || *keyID == "" || len(artifacts)+len(binaries) == 0 {
		fs.Usage()
		return errors.New("--release, --seq, --commit, --key-id und mindestens ein --artifact oder --binary sind Pflicht")
	}
	if len(artifacts) > 0 && len(binaries) > 0 {
		// Ein Manifest je Box-Art: die Gegenprobe unten lehnte das auch ab,
		// hier steht der Grund in der Sprache der Optionen.
		return errors.New("--artifact (Docker-Box) und --binary (Edge Light) gehoeren in verschiedene Releases")
	}
	if len(backends) == 0 {
		backends = stringList{otaverify.BackendCompose}
		if len(binaries) > 0 {
			backends = stringList{otaverify.BackendLight}
			if strings.HasPrefix(*release, otaverify.IndustrieReleasePrefix) {
				backends = stringList{otaverify.BackendIndustrie}
			}
		}
	}
	if *validUntil != "" {
		if _, err := time.Parse(time.RFC3339, *validUntil); err != nil {
			return fmt.Errorf("--valid-until ist kein RFC-3339-Zeitpunkt: %w", err)
		}
	}

	m := otaverify.Manifest{
		SchemaVersion:  otaverify.ManifestSchemaVersion,
		Release:        *release,
		ReleaseSeq:     *seq,
		TargetCommit:   strings.ToLower(strings.TrimSpace(*commit)),
		MinFromSeq:     *minFrom,
		AllowDowngrade: *allowDowngrade,
		ValidUntil:     *validUntil,
		StateSchema:    *stateSchema,
		Compat:         otaverify.Compat{Backends: backends},
		SigningKeyID:   *keyID,
		Notes:          *notes,
		Urgent:         *urgent,
	}
	for _, a := range artifacts {
		name, ref, ok := strings.Cut(a, "=")
		if !ok {
			return fmt.Errorf("--artifact %q: erwartet wird name=ref", a)
		}
		m.Artifacts = append(m.Artifacts, otaverify.Artifact{
			Type: otaverify.ArtifactOCIImage,
			Name: strings.TrimSpace(name),
			Ref:  strings.TrimSpace(ref),
		})
	}

	for _, b := range binaries {
		a, err := binaryArtifact(b)
		if err != nil {
			return err
		}
		m.Artifacts = append(m.Artifacts, a)
	}

	if *skripte != "" {
		if len(binaries) == 0 || otaverify.SkripteDateiFuer(*release) == "" {
			return errors.New("--skripte gehoert zu einem Edge-Light- oder Edge-Industrie-Release (--binary)")
		}
		daten, err := os.ReadFile(*skripte)
		if err != nil {
			return fmt.Errorf("--skripte: %w", err)
		}
		if _, err := gzip.NewReader(bytes.NewReader(daten)); err != nil {
			return fmt.Errorf("--skripte: %s ist kein gzip: %w", *skripte, err)
		}
		h := sha256.Sum256(daten)
		m.Skripte = &otaverify.Skripte{Name: otaverify.SkripteDateiFuer(*release), SHA256: hex.EncodeToString(h[:]), Size: int64(len(daten))}
	}
	if *pakete != "" {
		if !strings.HasPrefix(*release, otaverify.LightReleasePrefix) {
			return errors.New("--pakete gehoert zu einem Edge-Light-Release")
		}
		daten, err := os.ReadFile(*pakete)
		if err != nil {
			return fmt.Errorf("--pakete: %w", err)
		}
		if _, err := gzip.NewReader(bytes.NewReader(daten)); err != nil {
			return fmt.Errorf("--pakete: %s ist kein gzip: %w", *pakete, err)
		}
		h := sha256.Sum256(daten)
		m.Pakete = &otaverify.Pakete{Name: otaverify.PaketeDatei, SHA256: hex.EncodeToString(h[:]), Size: int64(len(daten))}
	}
	if *wartung != "" {
		daten, err := os.ReadFile(*wartung)
		if err != nil {
			return fmt.Errorf("--wartung: %w", err)
		}
		// Ein Programm fuer Linux (ELF): eine leere oder falsche Datei kaeme
		// sonst signiert ins Manifest.
		if len(daten) < 4 || string(daten[:4]) != "\x7fELF" {
			return fmt.Errorf("--wartung: %s ist kein Programm (ELF)", *wartung)
		}
		h := sha256.Sum256(daten)
		m.Wartung = &otaverify.Wartung{Name: otaverify.WartungDatei, SHA256: hex.EncodeToString(h[:]), Size: int64(len(daten))}
	}
	if *grundprogramm != "" {
		if !strings.HasPrefix(*release, otaverify.IndustrieReleasePrefix) {
			return errors.New("--grundprogramm gehoert zu einem Edge-Industrie-Release")
		}
		daten, err := os.ReadFile(*grundprogramm)
		if err != nil {
			return fmt.Errorf("--grundprogramm: %w", err)
		}
		if _, err := gzip.NewReader(bytes.NewReader(daten)); err != nil {
			return fmt.Errorf("--grundprogramm: %s ist kein gzip: %w", *grundprogramm, err)
		}
		h := sha256.Sum256(daten)
		m.Grundprogramm = &otaverify.Grundprogramm{Name: otaverify.GrundprogrammDatei, SHA256: hex.EncodeToString(h[:]), Size: int64(len(daten))}
	}

	raw, err := marshalDoc(m)
	if err != nil {
		return err
	}
	// Gegenprobe mit dem Parser des Geraets in seiner STRENGEN Form: was hier
	// rausgeht, muss dort einlesbar sein, und es darf nur Typen und Backends
	// tragen, die wir kennen - ein Manifest je Box-Art.
	if _, err := otaverify.ParseManifestStrict(raw); err != nil {
		return fmt.Errorf("erzeugtes Manifest ist ungueltig: %w", err)
	}
	if err := os.WriteFile(*out, raw, 0o644); err != nil {
		return err
	}
	fmt.Printf("Unsigniertes Manifest geschrieben: %s\n", *out)
	fmt.Printf("Jetzt out-of-band signieren:\n")
	fmt.Printf("  vp-ota sign --key <release>.key --domain %s --in %s\n", otaverify.DomainRelease, *out)
	return nil
}

// binaryArtifact liest name:GOOS/GOARCH=programm[,programm.gz] und misst beide
// Dateien. Die gepackte Lieferung muss GENAU das Programm entpacken: das Geraet
// prueft den Download gegen gz_sha256 und das entpackte Programm gegen sha256 -
// passten die beiden nicht zusammen, scheiterte jedes Update erst auf der Box.
func binaryArtifact(spec string) (otaverify.Artifact, error) {
	head, files, ok := strings.Cut(spec, "=")
	if !ok {
		return otaverify.Artifact{}, fmt.Errorf("--binary %q: erwartet wird name:GOOS/GOARCH=programm[,programm.gz]", spec)
	}
	name, arch, ok := strings.Cut(head, ":")
	if !ok {
		return otaverify.Artifact{}, fmt.Errorf("--binary %q: die Plattform fehlt (name:GOOS/GOARCH=…)", spec)
	}
	rawPath, gzPath, hasGz := strings.Cut(files, ",")
	rawPath = strings.TrimSpace(rawPath)
	if !hasGz {
		gzPath = rawPath + ".gz"
	}
	gzPath = strings.TrimSpace(gzPath)
	raw, err := os.ReadFile(rawPath)
	if err != nil {
		return otaverify.Artifact{}, fmt.Errorf("--binary %s: %w", head, err)
	}
	packed, err := os.ReadFile(gzPath)
	if err != nil {
		return otaverify.Artifact{}, fmt.Errorf("--binary %s: gepackte Lieferung: %w", head, err)
	}
	zr, err := gzip.NewReader(bytes.NewReader(packed))
	if err != nil {
		return otaverify.Artifact{}, fmt.Errorf("--binary %s: %s ist kein gzip: %w", head, gzPath, err)
	}
	unpacked, err := io.ReadAll(zr)
	if err != nil {
		return otaverify.Artifact{}, fmt.Errorf("--binary %s: %s laesst sich nicht entpacken: %w", head, gzPath, err)
	}
	if !bytes.Equal(unpacked, raw) {
		return otaverify.Artifact{}, fmt.Errorf("--binary %s: %s entpackt nicht genau %s", head, gzPath, rawPath)
	}
	sum := func(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }
	return otaverify.Artifact{
		Type:     otaverify.ArtifactBinary,
		Name:     strings.TrimSpace(name),
		Arch:     strings.TrimSpace(arch),
		SHA256:   sum(raw),
		Size:     int64(len(raw)),
		GzSHA256: sum(packed),
		GzSize:   int64(len(packed)),
	}, nil
}

func cmdVerify(args []string) error {
	fs := flag.NewFlagSet("verify", flag.ExitOnError)
	root := fs.String("root", "baked", "Wurzel: 'baked' (die eingebackene aus rootkeys.json) oder ein Pfad zu rootkeys.json / <root>.pub")
	trustSet := fs.String("trust-set", "trust-set.json", "Trust-Set (die .sig daneben wird automatisch gesucht)")
	manifest := fs.String("manifest", "release.json", "Release-Manifest (die .sig daneben wird automatisch gesucht)")
	backend := fs.String("backend", otaverify.BackendCompose, "Apply-Backend, gegen das geprueft wird")
	running := fs.String("running-version", "", "die auf dem Zielgeraet eingestempelte Build-Version")
	currentSeq := fs.Int64("current-seq", -1, "release_seq des laufenden Stands (-1 = unbekannt)")
	noClock := fs.Bool("no-clock", false, "so pruefen, als haette das Geraet keine vertrauenswuerdige Uhr")
	fs.Usage = func() {
		fmt.Fprint(os.Stderr, `vp-ota verify - die vollstaendige Kette pruefen

  gebackene Wurzel -> root-signiertes Trust-Set -> Release-Manifest

Genau diese Pruefung laeuft auch auf dem Geraet (internal/otaverify) - hier
ist sie vorgezogen, damit ein Fehler VOR der Auslieferung auffaellt.

`)
		fs.PrintDefaults()
	}
	if err := fs.Parse(args); err != nil {
		return err
	}

	roots, err := loadRoots(*root)
	if err != nil {
		return err
	}
	tsRaw, tsSig, err := readWithSig(*trustSet)
	if err != nil {
		return err
	}
	mRaw, mSig, err := readWithSig(*manifest)
	if err != nil {
		return err
	}

	in := otaverify.Input{
		Roots:          roots,
		TrustSet:       tsRaw,
		TrustSetSig:    tsSig,
		Manifest:       mRaw,
		ManifestSig:    mSig,
		Backend:        *backend,
		RunningVersion: *running,
	}
	if !*noClock {
		in.Now = time.Now()
	}
	if *currentSeq >= 0 {
		in.CurrentSeq = currentSeq
	}

	v := otaverify.Verify(in)
	fmt.Printf("Urteil:  %s\n", v.Outcome)
	fmt.Printf("Grund:   %s\n", v.Reason)
	if v.Manifest != nil {
		fmt.Printf("Release: %s (Stand %d), Commit %s\n", v.Manifest.Release, v.Manifest.ReleaseSeq, v.Manifest.TargetCommit)
		fmt.Printf("Signiert von: %s\n", v.SignedBy)
		for _, a := range v.Manifest.Artifacts {
			fmt.Printf("  %-8s %s\n", a.Name, a.Ref)
		}
	}
	for _, n := range v.Notes {
		fmt.Printf("Hinweis: %s\n", n)
	}
	if !v.OK() {
		return fmt.Errorf("Pruefung nicht bestanden (%s)", v.Outcome)
	}
	return nil
}

// loadRoots akzeptiert die eingebackene Wurzel, eine rootkeys.json oder eine
// einzelne .pub-Datei - damit laesst sich sowohl „traut das Image dem?" als
// auch „traut DIESE Wurzel dem?" pruefen.
func loadRoots(spec string) (*otaverify.KeySet, error) {
	if spec == "baked" {
		ks, err := otaverify.BakedRoots()
		if err != nil {
			return nil, err
		}
		if len(ks.Keys) == 0 {
			return nil, errors.New("in dieses Repo ist noch keine Wurzel eingebacken " +
				"(otaverify/rootkeys.json ist leer) - mit --root <root>.pub gegen eine konkrete Wurzel pruefen")
		}
		return ks, nil
	}
	raw, err := os.ReadFile(spec)
	if err != nil {
		return nil, err
	}
	if ks, err := otaverify.ParseKeySet(raw); err == nil && len(ks.Keys) > 0 {
		return ks, nil
	}
	var pf PublicKeyFile
	if err := readJSONFile(spec, &pf); err != nil {
		return nil, fmt.Errorf("%s ist weder ein Schluessel-Set noch ein Oeffentlicherschluessel: %w", spec, err)
	}
	return otaverify.ParseKeySet([]byte(fmt.Sprintf(
		`{"schema_version":%q,"keys":[{"key_id":%q,"alg":%q,"public_key":%q}]}`,
		otaverify.SignatureSchemaVersion, pf.KeyID, pf.Alg, pf.PublicKey)))
}

func readWithSig(path string) (doc, sig []byte, err error) {
	if doc, err = os.ReadFile(path); err != nil {
		return nil, nil, err
	}
	if sig, err = os.ReadFile(path + ".sig"); err != nil {
		return nil, nil, fmt.Errorf("Signaturdatei %s.sig: %w", path, err)
	}
	return doc, sig, nil
}
