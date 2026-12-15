/**
 * Das GEOMETRIE-Gegenstück zu `chartTheme.ts`.
 *
 * `chartTheme()` teilt seit jeher die FARBEN aller ECharts-Flächen; jede Zahl
 * dahinter (Strichstärke, Flächen-Alpha, Balkenbreite, Jetzt-Linie, Achsentypo)
 * war dagegen Privatsache der Komponente — gemessen sechs Werte für „Hauptlinie"
 * (1,2 · 1,5 · 1,6 · 1,8 · 2,0 · 2,4 · 2,5), drei Jetzt-Linien-Stile und vier
 * Balken-Regime. Genau daraus entstand der Eindruck „grob" (Scout
 * `vp-charts-filigran-c7` §4). Hier wird die Geometrie erstmals tokenisiert.
 *
 * Wer eine Chart-Fläche anfasst, nimmt die Werte VON HIER — ein neuer Zahlwert
 * in einer Komponente ist der Rückfall in den Zustand, den diese Datei beendet.
 *
 * Die Regeln, aus denen die Zahlen stammen, stehen als F1–F10 in
 * `vp-charts-filigran-c7` §5b und als K1–K11 in `vp-charts-verstaendlich-r2`
 * §3; wo beide kollidieren, gewinnt die VERSTÄNDLICHKEIT (r2 §4).
 */

/* ---------------------------------------------------------------------------
 * F1 · Strichstärken — HIERARCHIE, nicht Gleichmaß
 *
 * Die Revision 1 schrieb ein gleichmäßiges Trio (1,5 / 1,25 / 1) vor. Gemessen
 * wurde daraufhin (r2 §2 Befund ①), dass eine durchgehend dünne Fläche beim
 * Verkleinern überproportional verliert: bei 0,55× Darstellungsmaßstab landet
 * eine 1-px-Linie bei 0,55 px, also im Subpixel, wo sie zu blassem Grau wird.
 * Filigranität entsteht deshalb aus dem KONTRAST der Stärken, nicht daraus,
 * dass alles dünn ist — die Serie, die die Kernaussage trägt, wird kräftiger.
 * ------------------------------------------------------------------------- */
export const STROKE = {
  /** Die Serie, die die KERNAUSSAGE der Fläche trägt (r2 §4, F1-Hierarchie). */
  lead: 2.2,
  /** Kontext-Serie (Prognose, Vergleich, zweite Größe) — obere Kontext-Stufe. */
  context: 1.7,
  /** Die ruhigste Kontext-Stufe (Vergleichs-Overlay, Ladestand, Baseline). */
  contextSoft: 1.4,
  /** Referenz: Nulllinie, Ziel-/Grenzlinie, Jetzt-Linie, Raster. */
  ref: 1,
} as const;

/* ---------------------------------------------------------------------------
 * F3 · Flächen sind Hauch — mit EINER benannten Ausnahme
 *
 * Standard-Wash 0,08 unter der einen Hauptserie; Bänder (Min/Max, Spanne) 0,14.
 * Wo die FLÄCHE selbst die Aussage trägt (die Preisspanne IST der Grund fürs
 * Laden), sind 0,10–0,16 erlaubt — dann aber mit Namensschild im Bild (K10),
 * sonst ist sie eine Kodierung mit Bedienungsanleitung.
 * ------------------------------------------------------------------------- */
export const FILL = {
  /** Hauch unter der EINEN Hauptserie. */
  wash: 0.08,
  /** Min/Max- und Spannenbänder. */
  band: 0.14,
  /** Vergangenheits-Schattierung (F5) — noch zarter als ein Wash. */
  past: 0.05,
  /**
   * Eine Fläche, die die AUSSAGE trägt (F3-Ausnahme, r2 §4). Nur zusammen mit
   * einem Namensschild im Bild verwenden.
   */
  speaking: 0.16,
  /** Ereignis-Bänder (`markArea`) — die bestehende Historie-Semantik. */
  event: 0.2,
} as const;

/**
 * Eine Token-Farbe mit Alpha — für die wenigen ECharts-Felder, die KEIN
 * separates `opacity` kennen (`dataZoom.fillerColor`, `markArea`-Verläufe).
 *
 * Es ist ausdrücklich der Ersatz für hartkodierte `rgba(...)`-Literale: die
 * Farbe bleibt ein Token, nur ihre Deckkraft entsteht hier. Ein Wert, den wir
 * nicht als `#rrggbb` erkennen (z. B. schon ein `rgb()` aus `getComputedStyle`),
 * wird unverändert durchgereicht — lieber ohne Alpha als falsch geparst.
 */
export function withAlpha(hex: string, alpha: number): string {
  const m = /^#([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  // eslint-disable-next-line no-bitwise
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

/* ---------------------------------------------------------------------------
 * F9 · Balken werden Säulenstäbe
 *
 * Bei 96 Viertelstunden-Slots ergab `barCategoryGap: '8%'` einen durchgehenden
 * Farb-Block statt ablesbarer Stäbe. Der Deckel (14 px) hält auch eine
 * 12-Balken-Monatsreihe schlank, die Fuge macht die Einzelwerte zählbar.
 *
 * AUSNAHME Fahrplan (UX-Review V-05, 24.09.2026): der Speicher im Fahrplan ist
 * eine Folge von PHASEN, keine Reihe von Einzelwerten. Er steht dort als
 * nahtloser Block (`seamlessBar`), passend zum Phasen-Band darunter; einzelne
 * Viertelstunden liest man im Tooltip. Alle anderen Balkenreihen bleiben Stäbe.
 * ------------------------------------------------------------------------- */
export const BAR = {
  /** Breiten-Deckel JEDER Balkenreihe. */
  maxWidth: 14,
  /** Fuge zwischen den Kategorien — aus dem Farb-Block werden Stäbe. */
  categoryGap: '35%',
  /** Fuge zwischen zwei Reihen DERSELBEN Kategorie (gruppierte Balken). */
  seriesGap: '18%',
  /** Kappe: eine Spur Radius, damit der Stab kein Rechteck-Klotz ist. */
  radius: 1.5,
  /** Mindest-Fuge in Pixeln, wenn eine Fläche in px statt Prozent rechnet. */
  gapPx: 2,
} as const;

/* ---------------------------------------------------------------------------
 * F5 · EINE Jetzt-Linie
 *
 * Vorher drei Stile (solid 2 px in Preis-Blau · dashed 1,5 · gar keine). Die
 * Jetzt-Linie ist eine REFERENZ, keine Datenreihe — sie ist deshalb dünn,
 * gestrichelt und in Ink, nie in einer Serienfarbe.
 *
 * ⚠ Auf einer Fläche, die AUSSCHLIESSLICH Vergangenheit zeigt (Live-Verlauf,
 * Messwerte), entfällt sie SAMT Vergangenheits-Wash: der rechte Rand IST jetzt,
 * und ein Wash über das ganze Bild ist reines Rauschen.
 * ------------------------------------------------------------------------- */
export const NOW = {
  width: STROKE.ref,
  /** Strichmuster der Jetzt-Linie. */
  dash: [3, 3] as [number, number],
  /** Deckkraft der Ink-Farbe (`chartTheme().ink`) für die Linie. */
  inkOpacity: 0.55,
} as const;

/**
 * Der `lineStyle` JEDER Jetzt-Linie. Die Fläche baut nur noch ihren
 * `markLine`-Datensatz (Index oder Zeitwert) drumherum.
 *
 * ⚠ `rotate: 0` am Label ist Pflicht: auf einer Kategorie-Achse rendert ECharts
 * ein innenliegendes markLine-Label sonst GEDREHT entlang der Linie (die
 * dokumentierte Kanten-Falle).
 */
export function nowLineStyle(t: { ink: string }) {
  return {
    color: t.ink,
    width: NOW.width,
    type: NOW.dash as unknown as number[],
    opacity: NOW.inkOpacity,
  };
}

/** Das Label der Jetzt-Linie — K9: der Zeit-Anker ist ein WORT. */
export function nowLabel(
  t: { axis: string },
  /**
   * `'start'` ist das UNTERE Ende einer senkrechten `markLine` (ECharts baut
   * sie von yAxis-min nach -max) — der Ort, an dem K9 die Fahne haben will:
   * an der Zeitachse, nicht neben einer Panel-Überschrift.
   */
  position: 'insideEndTop' | 'insideStartTop' | 'start',
) {
  return {
    formatter: 'Jetzt',
    color: t.axis,
    fontSize: AXIS.fontSize,
    position,
    rotate: 0,
  } as const;
}

/**
 * Die TAGESGRENZE — die zweite Referenzlinie des Hauses, neben
 * {@link nowLineStyle}.
 *
 * Sie stand in drei Flächen (Fahrplan, Marktpreise, Admin-Plan) Zeichen für
 * Zeichen dreimal ausgeschrieben; das ist dieselbe Doppelung, die bei der
 * Jetzt-Linie schon aufgelöst ist. Eine Referenz ist nie eine Serienfarbe, und
 * sie liegt eine Spur blasser als die Jetzt-Linie: die Tagesgrenze ordnet ein,
 * die Jetzt-Linie zeigt.
 *
 * ⚠ F6 (korrigiert): sie ist eine REFERENZ, keine Prognose-Marke — der
 * Börsenpreis für morgen steht fest. Die Linie ist deshalb gestrichelt, weil
 * sie eine GRENZE ist, nicht weil das Dahinter unsicher wäre.
 */
export const DAY_BOUNDARY_OPACITY = 0.7;

/** Der `lineStyle` JEDER Tagesgrenze. */
export function dayBoundaryStyle(t: { axis: string }) {
  return {
    color: t.axis,
    type: 'dashed' as const,
    width: STROKE.ref,
    opacity: DAY_BOUNDARY_OPACITY,
  };
}

/* ---------------------------------------------------------------------------
 * F4 · Raster sind Haarlinien, Achsen haben keine Linie
 *
 * `splitLine` bleibt (waagerecht, 1 px), `axisLine`/`axisTick` verschwinden
 * überall — sie rahmen das Bild ein, statt es zu erklären.
 * ------------------------------------------------------------------------- */
export const AXIS = {
  /**
   * Achsen- und Beschriftungsgröße.
   *
   * ⚠ **12 ist eine Untergrenze, keine Vorliebe** (Konzept
   * `vp-erloese-lesbar-konzept-u3` Befund B7, Skill-Regel „Base Font Size:
   * Don't render critical text below 12pt"): bei 11 px lasen sich Achsen auf
   * einem Telefon nicht mehr. Wer sie senkt, senkt sie in JEDEM Diagramm des
   * Portals — die Zahl ist absichtlich EINE.
   */
  fontSize: 12,
  /** Größe einer Achsen-NAMENS-Beschriftung („Leistung (kW)"). */
  nameFontSize: 12,
} as const;

/**
 * Die eine Achsen-Grundform: keine Achslinie, keine Ticks, 11-px-Text.
 * In `xAxis`/`yAxis` hineinspreizen und nur ergänzen, was die Fläche braucht.
 */
export function axisBase(t: { axis: string }) {
  return {
    axisLine: { show: false },
    axisTick: { show: false },
    axisLabel: { color: t.axis, fontSize: AXIS.fontSize, hideOverlap: true },
  } as const;
}

/* ---------------------------------------------------------------------------
 * F6 (KORRIGIERT durch r2 §4) · gepunktet heißt PROGNOSE, nicht Zukunft
 *
 * Der Börsenpreis für morgen STEHT FEST — ihn zu punkten behauptet eine
 * Unsicherheit, die es nicht gibt. Gepunktet wird also nur, was wirklich
 * vorhergesagt ist (PV-/Verbrauchsprognose, Wetter, Prognose-Kandidat); ein
 * feststehender Zukunftswert bleibt durchgezogen und die Tagesgrenze trägt ein
 * Datum.
 * ------------------------------------------------------------------------- */
export const FORECAST = {
  /** Strichmuster einer PROGNOSE-Reihe. */
  dash: [2, 3] as [number, number],
  /** Eine Prognose ist Kontext, nie die Leitserie. */
  width: STROKE.contextSoft,
} as const;

/* ---------------------------------------------------------------------------
 * M9 · Die GEISTER-EBENE — EINE Grammatik für jeden Vergleich
 *
 * Drei Flächen legen einen zweiten Zeitraum bzw. einen Gegenentwurf hinter die
 * Hauptreihen — die Messwerte-Welt (Vorperiode/Vorjahr), der Erlöse-Verlauf
 * (dieselbe Überlagerung in Geld) und die Admin-Was-wäre-wenn-Vorschau (der
 * Stand, wie er konfiguriert IST). Sie taten es in drei Dialekten: 0,38 · 0,38 ·
 * 0,55/0,6, teils mit `contextSoft`, teils mit einem eigenen Rahmen. Das ist
 * derselbe Wildwuchs, den `STROKE` und `BAR` für die Hauptreihen beendet haben
 * — nur eine Ebene tiefer und deshalb länger unbemerkt.
 *
 * Die Grammatik ist ab hier EINE: Kontext-Strichstärke, gestrichelt, EIN Alpha.
 * Die FARBE bleibt die der Größe — die Wiedererkennung ist der ganze Punkt
 * einer Überlagerung —, zurückgenommen wird ausschließlich die Deckkraft.
 *
 * ⚠ Der Wert 0,38 ist der gemessene der zwei Kundenflächen und bleibt der
 * Maßstab; die Admin-Fläche war heller (0,55/0,6) und war damit fast eine
 * zweite gleichrangige Reihe — genau das soll eine Geister-Ebene nicht sein.
 * ------------------------------------------------------------------------- */
export const GHOST = {
  /** Die ruhigste Kontext-Stufe — ein Vergleich ist nie die Leitserie. */
  width: STROKE.contextSoft,
  /** Gestrichelt: der zweite Zeitraum ist nie „auch gemessen, gerade jetzt". */
  dash: 'dashed' as const,
  /** DIE eine Deckkraft der Geister-Ebene. */
  opacity: 0.38,
} as const;

/**
 * Der `lineStyle` JEDER Vergleichs-/Baseline-LINIE. `farbe` ist der Ton der
 * Größe, die verglichen wird — nie ein eigener „Vergleichs-Farbton": zwei
 * Zeiträume derselben Größe sind dieselbe Größe.
 */
export function ghostLine(farbe: string) {
  return { color: farbe, width: GHOST.width, type: GHOST.dash, opacity: GHOST.opacity };
}

/**
 * Der `itemStyle` einer Vergleichs-Reihe (Punkte, Tooltip-Marker) — dieselbe
 * Deckkraft, damit der Marker im Tooltip nicht kräftiger ist als die Linie, die
 * er meint.
 */
export function ghostItem(farbe: string) {
  return { color: farbe, opacity: GHOST.opacity };
}

/**
 * Ein Vergleichs-BALKEN als Umriss: die Fläche bleibt leer, damit die
 * Hauptreihe davor lesbar bleibt, und der Rand trägt die Geister-Deckkraft.
 * Die Admin-Vorschau legt ihre Baseline so hinter die Regler-Balken.
 */
export function ghostBar(farbe: string) {
  return {
    color: 'transparent',
    borderColor: farbe,
    borderWidth: GHOST.width,
    borderRadius: BAR.radius,
    opacity: GHOST.opacity,
  };
}

/* ---------------------------------------------------------------------------
 * K5 · Laden und Entladen sind zwei gefüllte Speicher-Zustände
 *
 * Das frühere Entladen-Blau `#2C5282` lag gegen das Haus-Blau `#1D6FD8` bei
 * ΔE 14,8 und wurde deshalb durch einen grünen Umriss ersetzt. Der Umriss war
 * auf schmalen Balken jedoch sichtbar schwächer als die gefüllte Ladung.
 * Entladen trägt nun den gefüllten Beerenton `battDischarge` (#8B1E3F), der
 * sich von der gemeinsam gezeichneten Palette mit mindestens ΔE 23,5 trennt.
 *
 * Die Richtung bleibt zusätzlich über POSITION (über/unter Null) und WORT
 * (Legende, Tooltip, Filmzeile) codiert. Netzladen (`gridCharge`, türkis) bleibt
 * ebenfalls eigenständig, weil Solar- ↔ Netzladen compliance-tragend ist.
 * ------------------------------------------------------------------------- */
export type StorageForm = 'filled' | 'outline';

/** Die drei Zustände, in denen der Speicher gezeichnet wird. */
export type StorageState = 'laden' | 'netzladen' | 'entladen';

/** Wie ein Speicher-Zustand gezeichnet wird: Farbe + Form. */
export interface StorageMark {
  color: string;
  form: StorageForm;
}

/**
 * Die EINE Zuordnung Speicher-Zustand → Marke. Jede Fläche, die den Speicher
 * zeichnet (Fahrplan-Balken, Messwerte-Linie, Summen-Kachel, Filmzeile,
 * Phasen-Karte, Legende), geht hier durch — sonst behaupten zwei Flächen
 * verschiedene Dinge über dieselbe Handlung.
 */
export function storageMark(
  state: StorageState,
  t: { charge: string; gridCharge: string; battDischarge: string },
): StorageMark {
  if (state === 'netzladen') return { color: t.gridCharge, form: 'filled' };
  if (state === 'entladen') return { color: t.battDischarge, form: 'filled' };
  return { color: t.charge, form: 'filled' };
}

/**
 * Der ECharts-`itemStyle` einer Speicher-Marke. Ein Umriss zeichnet den Rand in
 * der Serienfarbe und lässt die Füllung leer — bei einem 14-px-Stab ist das
 * ablesbar, ohne einen zweiten Farbton zu erfinden.
 *
 * ⚠ Er gehört an das DATENELEMENT (`data: [{ value, itemStyle }]`), nicht als
 * Callback an die Serie. ECharts wertet auf `series.itemStyle` nur einen Teil
 * der Felder als Funktion aus — `color` ja, `borderWidth` NICHT: eine Funktion
 * dort ergibt eine ungültige Breite, und die Serie zeichnet dann GAR NICHTS
 * (im Browser aufgefallen: der ganze Balken-Satz des Fahrplans fehlte, nicht
 * nur der Rand). Per-Item-Stil ist der unterstützte Weg.
 */
export function storageItemStyle(mark: StorageMark, surface: string) {
  if (mark.form === 'filled') {
    return { color: mark.color, borderRadius: BAR.radius, borderWidth: 0 };
  }
  return {
    color: surface,
    borderColor: mark.color,
    borderWidth: 1.2,
    borderRadius: BAR.radius,
  };
}

/** Ein Balken-Datenelement mit seiner Speicher-Marke - `null` bleibt eine Lücke. */
export function storageBar(value: number | null, mark: StorageMark, surface: string) {
  if (value == null) return null;
  return { value, itemStyle: storageItemStyle(mark, surface) };
}

/* ---------------------------------------------------------------------------
 * Glättung — gering und monoton, nie überschwingend
 *
 * `smooth: true` ist in ECharts der Faktor 0,5. Auf 15-Minuten-Daten erzeugt
 * das sichtbare Sinus-Überschwinger zwischen zwei Punkten: eine PV-Kurve
 * schwingt nachts unter Null, eine Ladestandslinie über 100 %. Beides
 * BEHAUPTET Messwerte, die nie gemessen wurden. Ein kleiner Faktor plus
 * `smoothMonotone` hält die Kurve zwischen ihren Stützstellen.
 * ------------------------------------------------------------------------- */
export const SMOOTH = 0.2;

/** Der Glättungs-Satz einer Messreihe — nie über die Stützstellen hinaus. */
export const SMOOTH_SERIES = { smooth: SMOOTH, smoothMonotone: 'x' } as const;

/* ---------------------------------------------------------------------------
 * K2/M12 · Direktbeschriftung — Name + Wert AM Kurvenende
 *
 * Eine Legende ist eine Zuordnungsaufgabe, ein Etikett am Kurvenende ist eine
 * Antwort. Und sie kann strukturell nicht mehr lügen: in Revision 1 stand in
 * der Legende „PV 11,2 kW", während die Kurve an der Jetzt-Linie bei ~4 kW lag
 * (r2 §2 Befund ④) — steht der Wert AN der Kurve, ist das unmöglich.
 *
 * Umgesetzt mit ECharts-Bordmitteln: `endLabel` schreibt das Etikett an den
 * letzten Datenpunkt, `labelLayout.moveOverlap: 'shiftY'` schiebt zwei zu nah
 * beieinander liegende Etiketten vertikal auseinander (die geforderte
 * Kollisionsauflösung). WANN direkt beschriftet wird, entscheidet die reine
 * `useDirectLabels` in `chartKopf.ts` — nicht diese Funktion.
 * ------------------------------------------------------------------------- */

/**
 * Der `endLabel`-Satz EINER Reihe. `formatter` bekommt den Punkt und gibt den
 * fertigen Text — die Fläche formatiert ihre Zahl selbst (`format.ts`), damit
 * hier keine zweite Zahlen-Formatierung entsteht.
 *
 * ⚠ Der Text ist KUNDENCOPY und läuft durch ECharts' Label-Renderer, nicht
 * durch `innerHTML` — anders als die Tooltip-Formatter. Trotzdem gilt: nur
 * statische Reihennamen plus formatierte Zahlen, nie ein API-String.
 */
export function directLabel(
  color: string,
  formatter: (p: { value: unknown; seriesName: string }) => string,
) {
  return {
    endLabel: {
      show: true,
      distance: 6,
      color,
      fontSize: AXIS.fontSize,
      fontWeight: 600 as const,
      formatter,
    },
    labelLayout: { moveOverlap: 'shiftY' as const },
  };
}

/**
 * Wie viel Rand eine direkt beschriftete Fläche rechts braucht. Ohne das
 * schneidet ECharts das Etikett am Canvas-Rand ab — der Baufehler, den die
 * Revision-1-Mockups vorführten (r2 §2 Befund ⑥).
 */
export const DIRECT_LABEL_GUTTER_PX = 108;

/* ---------------------------------------------------------------------------
 * K3 · Detailtiefe — drei Serien im Grundzustand
 * ------------------------------------------------------------------------- */

/**
 * Wie viele Reihen eine Fläche im Grundzustand zeigt. Alles darüber (Ladestand,
 * Prognosen, Vergleiche) liegt hinter „Mehr anzeigen ▾" — das ist zugleich die
 * vom dataviz-Validator vorgeschriebene Antwort auf nicht trennbare Farbpaare
 * („cut series or facet instead").
 */
export const BASE_SERIES_LIMIT = 3;

/* ---------------------------------------------------------------------------
 * K11 · Im Maßstab der Anzeige entwerfen
 * ------------------------------------------------------------------------- */

/**
 * Unterhalb dieser Container-Breite ist eine Fläche „schmal": Achsennamen
 * kürzen, Ränder straffen, Zweitachsen fallen lassen. Die Zahl stand in jeder
 * Chart-Datei einzeln als `width < 480`; seit Stufe 6 lesen sie alle von hier.
 *
 * ⚠ Zwei Flächen weichen BEGRÜNDET ab und tun das mit einer eigenen Zahl:
 * das Wetter und die Was-wäre-wenn-Vorschau werden bei 520 px schmal, weil
 * sie mehr Achsen-Beiwerk tragen. Eine Abweichung ist erlaubt — sie muss nur
 * eine sein, keine vergessene Kopie.
 */
export const NARROW_PX = 480;

/* ---------------------------------------------------------------------------
 * F8 VERSCHÄRFT · Mehr als zwei Größen ⇒ PANELS, nicht Achsen
 *
 * Die geduldete Ausnahme „Preis-Rechtsachse im Fahrplan" ist gestrichen (r2 §4):
 * sie war die Ursache des Dual-Axis-Fehllesens UND der zwei gemessenen
 * Farb-Kollisionen (Grün×Grün: Ladebalken in kW gegen Einspeisewert in ct ·
 * Blau×Blau: Verbrauchslinie gegen Preislinie, ΔE 1,3). Zwei Panels über EINER
 * Zeitachse lösen beide STRUKTURELL auf, statt sie umzufärben.
 *
 * Die Geometrie steht hier, weil sie kein Fahrplan-Sonderfall ist: das
 * Tagesbild (Stufe 3) und der Admin-PlanChart bekommen dieselbe Aufteilung.
 *
 * ⚠ Beide Panels MÜSSEN denselben linken und rechten Rand bekommen, sonst
 * liegen ihre Zeitachsen nicht übereinander — und eine geteilte Zeitachse ist
 * der ganze Zweck. Deshalb wird `containLabel` hier NICHT benutzt (es misst je
 * Grid die eigene Beschriftungsbreite und verschiebt die Plots gegeneinander);
 * die Ränder sind feste Pixel.
 * ------------------------------------------------------------------------- */
export const PANELS = {
  /** Kopfraum über dem ersten Panel — dort steht sein Achsen-Name. */
  topPx: 26,
  /** Höhe des flachen KOPF-Panels (Preis) als Anteil der Bildhöhe. */
  headPct: 23,
  /** Wo das große Panel beginnt — die Luft dazwischen trägt seinen Namen. */
  bodyTopPct: 40,
  /**
   * Fußraum: zweizeilige Datums-Beschriftung plus die „Jetzt"-Fahne DARUNTER
   * (K9). Die Fahne braucht die zweite Zeile - im Browser gemessen lag sie
   * ohne sie auf den Achsen-Beschriftungen.
   */
  bottomPx: 66,
  /**
   * Abstand der „Jetzt"-Fahne vom unteren Ende ihrer Linie. Er muss die
   * zweizeilige Datums-Beschriftung ÜBERSPRINGEN - deshalb hängt er an
   * {@link bottomPx} und wird nicht getrennt geraten.
   */
  nowFlagDistancePx: 40,
  /** Linker Rand: Platz für drei Ziffern Achsen-Beschriftung bei 11 px. */
  leftPx: 38,
  /** Derselbe Rand am Telefon (dort trägt die Achse zwei Ziffern). */
  leftNarrowPx: 30,
  /** Rechter Rand ohne Zweitachse. */
  rightPx: 20,
  /**
   * Rechter Rand MIT der Ladestand-Miniskala (F8-Ausnahme, `offset` 44).
   * ⚠ 76 px reichten nicht: das oberste Label „100 %" wurde am Canvas-Rand um
   * ~2 px beschnitten (im Browser bei 1440 px gemessen). Der Wert gilt für
   * jede Fläche mit dieser Miniskala.
   */
  rightWithSocPx: 86,
  /**
   * UX-Runde r7 (Konzept A+C): das PHASEN-BAND als dritte Spur DIREKT unter dem
   * Leistungs-Panel. Es ist ein schmaler Balken-Streifen (`bandHeightPx`) mit
   * einer Fuge (`bandGapPx`) zum Panel darüber. Wenn es gezeichnet wird, sitzt
   * die Zeitachse (Datums-Beschriftung + „Jetzt"-Fahne) UNTER dem Band statt
   * unter dem Leistungs-Panel — deshalb wandern beide dorthin, und die
   * Leistungs-Achse verliert ihre Beschriftung.
   */
  bandHeightPx: 26,
  /** Fuge zwischen Leistungs-Panel und Band — so viel Luft wie zwischen zwei Balken. */
  bandGapPx: 10,
} as const;

/* ---------------------------------------------------------------------------
 * Zeitachse in VOLLEN STUNDEN
 *
 * Eine Kategorie-Achse mit 96 (oder 192) Viertelstunden lässt ECharts selbst
 * ausdünnen — heraus kamen Uhrzeiten wie 01:15 · 02:30 · 03:45 am Rechner und
 * 04:30 · 09:00 · 13:30 am Telefon: korrekt, aber so liest niemand eine Uhr.
 * Beschriftet wird deshalb nur eine volle Stunde, im gröbsten Takt, der bei
 * DIESER Plotbreite noch Luft zwischen zwei Beschriftungen lässt
 * (1 · 2 · 3 · 4 · 6 · 12 · 24 h). Das Datum steht an der ERSTEN gezeigten
 * Beschriftung jedes Tages (Audit F2: ein Plan von gestern darf sich nicht wie
 * heute lesen) — auch wenn der Plan nicht zur vollen Stunde beginnt.
 * ------------------------------------------------------------------------- */

/** Die erlaubten Takte der Stunden-Beschriftung, fein nach grob. */
export const HOUR_LABEL_STEPS = [1, 2, 3, 4, 6, 12, 24] as const;

/** Mindestabstand zweier Beschriftungen („00:00" bei 12 px + Luft). */
export const HOUR_LABEL_MIN_GAP_PX = 56;

/**
 * Der feinste Stunden-Takt, bei dem zwei Beschriftungen mindestens
 * {@link HOUR_LABEL_MIN_GAP_PX} auseinanderliegen.
 */
export function hourLabelStep(plotWidthPx: number, hours: number): number {
  if (!(plotWidthPx > 0) || !(hours > 0)) return 24;
  const pxPerHour = plotWidthPx / hours;
  return HOUR_LABEL_STEPS.find((s) => s * pxPerHour >= HOUR_LABEL_MIN_GAP_PX) ?? 24;
}

/**
 * Welche Kategorien einer Zeitachse beschriftet werden und welche davon das
 * Datum tragen. `times` sind die Slot-Anfänge (ISO); die Uhrzeit wird in der
 * Zeitzone des Browsers gelesen — derselben, in der die Beschriftung steht.
 */
export function hourAxisLabels(
  times: readonly string[],
  plotWidthPx: number,
  slotMinutes = 15,
): { shown: ReadonlySet<number>; dated: ReadonlySet<number>; stepHours: number } {
  const stepHours = hourLabelStep(plotWidthPx, (times.length * slotMinutes) / 60);
  const shown = new Set<number>();
  const dated = new Set<number>();
  let lastDay = '';
  times.forEach((iso, i) => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return;
    if (d.getMinutes() !== 0 || d.getHours() % stepHours !== 0) return;
    shown.add(i);
    const day = d.toDateString();
    if (day !== lastDay) {
      dated.add(i);
      lastDay = day;
    }
  });
  return { shown, dated, stepHours };
}

/**
 * Die Breite (px) eines Balkens, der NAHTLOS an seinen Nachbarn stößt (Phasen-
 * Band, Speicher-Blöcke im Fahrplan): ein Pixel breiter als sein Slot. Zwei
 * Rechtecke mit gebrochener Pixelkante teilen sich sonst das Randpixel, die
 * Kantenglättung deckt es von keiner Seite ganz, und durch jeden Block läuft
 * je Slot eine helle Haarlinie (die „Schraffur" am Telefon). Ein Rand in der
 * Füllfarbe hilft NICHT - ECharts zieht ihn nach innen ein.
 */
export function seamlessBarWidthPx(plotWidthPx: number, slotCount: number): number {
  if (!(plotWidthPx > 0) || slotCount <= 0) return 1;
  return plotWidthPx / slotCount + 1;
}

/** Der `itemStyle` eines nahtlosen Balkens: gefüllt, ohne Rand und Kappe. */
export function seamlessBar(color: string) {
  return { color, borderWidth: 0, borderRadius: 0 };
}

/* ---------------------------------------------------------------------------
 * DREI Panels — das Tagesbild (Stufe 3, r2 §6 A · Mockup `vn-tagesbild`)
 *
 * Dieselbe Bauart wie {@link PANELS}, nur eine Fläche mehr: Preis · Leistung ·
 * Ertrag über EINER Zeitachse. Die Werte stehen HIER und nicht in der
 * Komponente, weil sie kein Tagesbild-Sonderfall sind — sie sind die
 * Drei-Panel-Stufe derselben Geometrie, und der nächste Dreiteiler nimmt sie.
 *
 * ⚠ Es gelten Wort für Wort die zwei Auflagen der Zwei-Panel-Stufe: ALLE Grids
 * tragen denselben linken/rechten Rand (sonst lägen die Zeitachsen nicht
 * übereinander, und genau das ist der Zweck), und `containLabel` bleibt aus (es
 * misst je Grid die eigene Beschriftungsbreite und verschiebt die Plots
 * gegeneinander).
 *
 * Die Prozentwerte sind aus dem abgenommenen Mockup abgeleitet (Panel 2 ist die
 * größte Fläche — dort steht die Handlung; Panel 3 die flachste — eine
 * monotone Summenkurve braucht keine Höhe) und lassen zwischen den Panels je
 * eine Zeile für die Überschrift in Aussageform frei.
 * ------------------------------------------------------------------------- */
export const PANELS3 = {
  /** Panel 1 „Was Strom kostet". */
  preis: { topPct: 4, heightPct: 23 },
  /** Panel 2 „Was die Anlage macht" — die größte Fläche. */
  leistung: { topPct: 32.5, heightPct: 34 },
  /** Panel 3 „Was dabei herauskommt" — bis zum Fußraum von {@link PANELS}. */
  ertrag: { topPct: 72 },
  /**
   * Wie weit die Überschrift ÜBER ihrem Panel sitzt (Anteil der Bildhöhe).
   * Sie steht über der Fläche, nicht daneben — eine Überschrift NEBEN der
   * Fläche liest sich als Achsenname, und genau das war Befund ③ (r2 §2).
   * Weil sie am Panel hängt, wandert sie mit, wenn ein Panel entfällt.
   *
   * ⚠ Der Abstand ist so gewählt, dass die Überschrift ZWISCHEN zwei Flächen
   * steht und keine berührt - im Browser bei 420 px und 560 px Bildhöhe
   * eingestellt. Wer die Panel-Anteile ändert, misst ihn neu.
   */
  titelGapPct: 4.5,
  /**
   * Wo das Leistungs-Panel endet, wenn es KEIN Ertrags-Panel gibt (kein
   * gemessenes Geld für diesen Tag). Die Anzahl der Grids bleibt trotzdem drei,
   * damit Achsen- und Serien-INDIZES stabil sind — der Ertrag schrumpft auf
   * Höhe 0, statt einen zweiten Codepfad zu erzwingen.
   */
  ohneErtragBottomPx: PANELS.bottomPx,
} as const;

let folgtMuster: { grund: string; strich: string; farbe: { image: HTMLCanvasElement; repeat: 'repeat' } } | null = null;

/**
 * Die Fläche „wird nachgeliefert“ (blau schraffiert, wie auf der Tagesleiste des Cockpits): diese Zeit ist gemessen,
 * ihre Werte sind noch unterwegs. Die graue Fläche „keine Messwerte“ bleibt echten Lücken vorbehalten.
 */
export function folgtFlaeche(t: { nachlieferung: string; nachlieferungStrich: string }): unknown {
  if (folgtMuster && folgtMuster.grund === t.nachlieferung && folgtMuster.strich === t.nachlieferungStrich) return folgtMuster.farbe;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 8;
  const g = canvas.getContext?.('2d');
  if (!g) return t.nachlieferung;
  g.fillStyle = t.nachlieferung;
  g.fillRect(0, 0, 8, 8);
  g.strokeStyle = t.nachlieferungStrich;
  g.lineWidth = 1.5;
  g.beginPath();
  for (const x of [-8, 0, 8]) {
    g.moveTo(x, 8);
    g.lineTo(x + 8, 0);
  }
  g.stroke();
  folgtMuster = { grund: t.nachlieferung, strich: t.nachlieferungStrich, farbe: { image: canvas, repeat: 'repeat' } };
  return folgtMuster.farbe;
}

/** Das Wort in dieser Fläche: lesbar auf der Schraffur. */
export function folgtWort(t: { nachlieferungTinte: string; surface: string }): Record<string, unknown> {
  return {
    color: t.nachlieferungTinte,
    fontWeight: 600,
    lineHeight: 14,
    align: 'center',
    backgroundColor: withAlpha(t.surface, 0.86),
    padding: [3, 5],
    borderRadius: 6,
  };
}
