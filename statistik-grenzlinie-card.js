/*
 * Statistik-Grenzlinie-Karte für Home Assistant  –  v1.1.0
 * Zeigt die normale Statistik-Grafik von Home Assistant (statistics-graph) und zieht eine rote
 * Linie bei der eingestellten kWh-Anzeige (max_y_axis) – aber nur, wenn im gezeigten Zeitraum
 * ein Wert darüber liegt. Bleibt alles darunter, sieht die Grafik aus wie bisher.
 *
 * Alle Optionen der Statistik-Grafik gelten unverändert, dazu:
 * type: custom:statistik-grenzlinie-card
 * max_y_axis: 10            # eingestellte Anzeige – hier liegt die rote Linie
 * fit_y_data: true          # damit höhere Werte nicht abgeschnitten werden
 * grenze: 10                # optional, Linie woanders als bei max_y_axis
 * grenze_farbe: "#db4437"   # optional, sonst die Fehlerfarbe des Themes (rot)
 * grenze_text: false        # optional, Beschriftung an der Linie ausblenden (oder eigener Text)
 *
 * Die Linie wird in die Grafik von Home Assistant eingesetzt. Ändert ein Update deren Aufbau,
 * fehlt nur die Linie – die Grafik selbst bleibt (Hinweis in der Browser-Konsole).
 *
 * Bearbeiten-Dialog (seit 1.1.0): oben der Editor der Statistik-Grafik von Home Assistant,
 * darunter die Einstellungen der Grenzlinie.
 *
 * Quelle: https://github.com/bryce2071/peBs-statistik-grenzlinie-card (MIT-Lizenz)
 */
(() => {
  const TAG = "statistik-grenzlinie-card";
  const EDITOR_TAG = `${TAG}-editor`;
  const VERSION = "1.3.1";
  if (customElements.get(TAG)) return;

  const LINE_ID = "statistik-grenzlinie";
  const HOOK = "__statistikGrenzlinie";
  const EPS = 1e-9;

  const ensureArray = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
  const toMs = (v) =>
    v instanceof Date ? v.getTime() : typeof v === "number" ? v : typeof v === "string" && v ? Date.parse(v) : NaN;
  const pointOf = (p) =>
    Array.isArray(p) ? p : p && typeof p === "object" && Array.isArray(p.value) ? p.value : null;

  // Höchster Wert je Zeitpunkt; Reihen im selben Stapel werden zusammengezählt
  const peakOf = (series) => {
    const sums = new Map();
    const xs = new Set();
    let peak = -Infinity;
    series.forEach((s, i) => {
      if (!s || (s.type !== "bar" && s.type !== "line") || !Array.isArray(s.data)) return;
      const group = s.stack ? `stapel:${s.stack}` : `reihe:${i}`;
      s.data.forEach((p) => {
        const v = pointOf(p);
        if (!v || v[1] === null || v[1] === undefined || v[1] === "") return;
        const x = toMs(v[0]);
        const y = Number(v[1]);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return;
        xs.add(x);
        const key = `${group}|${x}`;
        const total = (sums.get(key) || 0) + y;
        sums.set(key, total);
        if (total > peak) peak = total;
      });
    });
    return { peak, xs: [...xs].sort((a, b) => a - b) };
  };

  // Eigene Reihe für die Linie: zeichnet quer über die ganze Diagrammfläche, ohne Tooltip
  const lineSeries = (xs, limit, look) => ({
    id: LINE_ID,
    name: look.name,
    type: "custom",
    data: xs.map((x) => [x, limit]),
    encode: { x: 0, y: 1 },
    silent: true,
    tooltip: { show: false },
    animation: false,
    z: 10,
    renderItem: (params, api) => {
      // Ein Datenpunkt je Balken, damit beim Zoomen immer einer sichtbar ist – gezeichnet wird einmal
      if (params.dataIndexInside !== 0) return null;
      const area = params.coordSys;
      const y = Math.round(api.coord([api.value(0), api.value(1)])[1]);
      const children = [
        {
          type: "line",
          silent: true,
          shape: { x1: area.x, y1: y, x2: area.x + area.width, y2: y },
          style: { stroke: look.color, lineWidth: 2 },
        },
      ];
      if (look.label) {
        children.push({
          type: "text",
          silent: true,
          x: area.x + area.width - 4,
          y: y - 3,
          style: {
            text: look.label,
            fill: look.color,
            font: look.font,
            align: "right",
            verticalAlign: "bottom",
            stroke: look.background,
            lineWidth: 3,
            strokeFirst: true,
          },
        });
      }
      return { type: "group", silent: true, children };
    },
  });

  // Getter/Setter einer Lit-Eigenschaft in der Prototyp-Kette finden
  const findAccessor = (obj, name) => {
    for (let o = Object.getPrototypeOf(obj); o; o = Object.getPrototypeOf(o)) {
      const d = Object.getOwnPropertyDescriptor(o, name);
      if (d) return typeof d.get === "function" && typeof d.set === "function" ? d : null;
    }
    return null;
  };

  // Diagramme (ha-chart-base) in den Shadow-Roots der inneren Karte suchen
  const findCharts = (root, out = []) => {
    if (!root || typeof root.querySelectorAll !== "function") return out;
    root.querySelectorAll("*").forEach((el) => {
      if (el.localName === "ha-chart-base") out.push(el);
      else if (el.shadowRoot) findCharts(el.shadowRoot, out);
    });
    return out;
  };

  // Daten des Diagramms abfangen: was Home Assistant hineinreicht, bekommt bei Bedarf die Linie dazu
  const hookChart = (chart, owner) => {
    const known = chart[HOOK];
    if (known) {
      if (known.owner !== owner) {
        known.owner = owner;
        known.apply();
      }
      return true;
    }
    const acc = findAccessor(chart, "data");
    if (!acc) return false;
    const state = {
      owner,
      raw: acc.get.call(chart),
      apply() {
        const next = state.owner._withLine(state.raw);
        if (next !== acc.get.call(chart)) acc.set.call(chart, next);
      },
    };
    Object.defineProperty(chart, "data", {
      configurable: true,
      enumerable: true,
      get() {
        return acc.get.call(this);
      },
      set(value) {
        state.raw = value;
        acc.set.call(this, state.owner._withLine(value));
      },
    });
    chart[HOOK] = state;
    state.apply();
    return true;
  };

  // ------------------------------------------------------------------ Position halten (gleich in allen peBs-Karten)
  // Was man antippt, bleibt beim Neuzeichnen der Karte genau an seiner Stelle auf dem Bildschirm – auch wenn sie kurz
  // nachlädt (solange hält die Karte ihre Höhe). Verschwindet es (z. B. ein erledigter Eintrag), rückt das Nächste an
  // seine Stelle. Zeichnet die Karte ohne Tippen neu (neue Daten), bleibt stehen, was oben im Bild ist. Rollt man selbst
  // (Wischen, Mausrad, Tasten), tippt man außerhalb der Karte oder ändert sich die Größe des Bildes (Tastatur auf dem
  // Handy), hält der Baustein nichts mehr fest; Elemente in einem Fenster über der Seite hält er nie. Von selbst rollt
  // eine Karte nie mehr ganz nach oben: PebsPosition.zeigen(el) bringt Aufgeklapptes nur so weit ins Bild, dass sein
  // Anfang zu sehen ist ({ ganz: true }: das ganze Element, wenn es passt); nur Sprünge aus einer anderen Karte dürfen
  // mit { oben: true } an den oberen Rand. Erkannt werden Elemente am Merkmal (data-…, id, name, for, href; sonst Tag und
  // Klassen) und ihrer Nummer darunter – so übersteht der Halt das Neuzeichnen (innerHTML).
  // Einbinden: PebsPosition.anbinden(this.shadowRoot) direkt nach attachShadow; mehrfaches Anbinden schadet nicht.
  class PebsPosition {
    static anbinden(wurzel) {
      if (!wurzel || typeof MutationObserver === "undefined" || typeof wurzel.addEventListener !== "function") return null;
      let p = PebsPosition.gebunden.get(wurzel);
      if (!p) {
        try {
          p = new PebsPosition(wurzel);
        } catch (_e) {
          return null; // Tests ohne echtes DOM: ohne Halt
        }
        PebsPosition.gebunden.set(wurzel, p);
      }
      return p;
    }

    // Element ins Bild bringen, ohne zu springen: nur wenn sein Anfang nicht zu sehen ist, und nur so weit wie nötig.
    static zeigen(el, { oben = false, ganz = false, glatt = true } = {}) {
      if (!el?.isConnected || typeof el.getBoundingClientRect !== "function") return;
      for (const w of [el.shadowRoot, el.getRootNode?.()]) {
        const p = w && PebsPosition.gebunden.get(w);
        if (!p) continue;
        p.loslassen(); // die Karte will selbst dorthin – nichts mehr festhalten …
        p.frei = Date.now() + 1200; // … auch nicht beim gleich folgenden Neuzeichnen
      }
      const r = el.getBoundingClientRect();
      if (!r.height && !r.width) return;
      const kopf = PebsPosition.kopf(el);
      const hoehe = window.innerHeight || document.documentElement.clientHeight || 0;
      let dy = 0;
      if (oben || r.top < kopf) dy = r.top - kopf - 8;
      else {
        // so viel vom Anfang soll zu sehen sein: ein Drittel des Bildes – mit ganz das ganze Element, wenn es passt
        const passt = ganz && r.height <= hoehe - kopf - 16;
        const anfang = passt ? r.height : Math.min(r.height, Math.max(80, (hoehe - kopf) * 0.33));
        if (r.top + anfang > hoehe) dy = Math.min(r.top + anfang - hoehe + 8, r.top - kopf - 8);
      }
      if (Math.abs(dy) >= 1) PebsPosition.rollen(el, dy, glatt);
    }

    // Unterkante der Kopfleiste von Home Assistant (Titel und Tabs) – darunter beginnt das Sichtbare
    static kopf(start) {
      let n = start;
      for (let i = 0; i < 40 && n; i += 1) {
        const host = n.getRootNode?.()?.host;
        if (!host) break;
        if (host.localName === "hui-root") {
          const r = host.shadowRoot?.querySelector(".header")?.getBoundingClientRect();
          if (r) return r.height > 0 ? Math.max(0, r.bottom) : 0;
          break;
        }
        n = host;
      }
      try {
        const h = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height"));
        return Number.isFinite(h) && h > 0 ? h : 56;
      } catch (_e) {
        return 56;
      }
    }

    // Der Bereich, in dem die Karte rollt (in Home Assistant meist die ganze Seite)
    static rollbar(start) {
      for (let n = start; n;) {
        n = n.assignedSlot || n.parentElement || n.parentNode?.host || null;
        if (!n || n === document.body || n === document.documentElement) break;
        let oy = "";
        try {
          oy = getComputedStyle(n).overflowY;
        } catch (_e) {
          oy = "";
        }
        if (["auto", "scroll", "overlay"].includes(oy) && n.scrollHeight > n.clientHeight + 1) return n;
      }
      return document.scrollingElement || document.documentElement;
    }

    // Rollen; gibt den Bereich zurück und wie weit er sich (sofort) bewegt hat
    static rollen(start, dy, glatt = false) {
      const s = PebsPosition.rollbar(start);
      const vorher = s.scrollTop;
      let ruhig = false;
      try {
        ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches;
      } catch (_e) {
        ruhig = false;
      }
      try {
        s.scrollBy({ top: dy, behavior: glatt && !ruhig ? "smooth" : "instant" });
      } catch (_e) {
        s.scrollTop += dy;
      }
      return { s, bewegt: s.scrollTop - vorher };
    }

    // Merkmal eines Elements, das das Neuzeichnen übersteht (leer: keins)
    static merkmal(el) {
      if (!el || el.nodeType !== 1 || !el.attributes) return "";
      const teile = [];
      for (const a of el.attributes) {
        const stark = (a.name.startsWith("data-") && !a.name.startsWith("data-pebs")) ||
          ["id", "name", "for", "href"].includes(a.name);
        if (stark && a.value.length <= 300) teile.push(`[${a.name}="${window.CSS.escape(a.value)}"]`);
      }
      if (teile.length) return el.localName + teile.join("");
      const klassen = [...(el.classList || [])].filter((k) => !/^(auf|zu|offen|aktiv|an|aus|busy|laeuft|neu|gewaehlt|markiert)$/.test(k));
      return klassen.length ? el.localName + klassen.map((k) => `.${window.CSS.escape(k)}`).join("") : "";
    }

    static global() {
      if (PebsPosition.angemeldet) return;
      PebsPosition.angemeldet = true;
      const nutzer = () => {
        const t = Date.now();
        for (const p of PebsPosition.alle) {
          if (!p.wurzel.host?.isConnected) PebsPosition.alle.delete(p); // kommt beim nächsten Tippen wieder dazu
          p.bewegt = t;
          p.loslassen();
        }
      };
      let startY = null;
      window.addEventListener("wheel", nutzer, { passive: true, capture: true });
      window.addEventListener("touchstart", (ev) => { startY = ev.touches?.[0]?.clientY ?? null; }, { passive: true, capture: true });
      window.addEventListener("touchmove", (ev) => {
        const y = ev.touches?.[0]?.clientY;
        if (startY === null || y === undefined || Math.abs(y - startY) > 10) nutzer(); // kleines Zittern beim Tippen zählt nicht
      }, { passive: true, capture: true });
      window.addEventListener("keydown", (ev) => {
        const t = ev.composedPath?.()[0];
        if (t && (t.isContentEditable || ["input", "textarea", "select"].includes(t.localName))) return;
        if (["PageDown", "PageUp", "ArrowDown", "ArrowUp", "Home", "End", " "].includes(ev.key)) nutzer();
      }, true);
      // Ein Tipp außerhalb einer Karte (auch auf die Bildlaufleiste) beendet ihren Halt
      window.addEventListener("pointerdown", (ev) => {
        const pfad = ev.composedPath?.() || [];
        for (const p of PebsPosition.alle) if (!pfad.includes(p.wurzel)) p.loslassen();
      }, { passive: true, capture: true });
      // Tastatur auf dem Handy, Drehen, anderes Fenster: das Bild ändert sich – der Browser rollt dann selbst
      window.addEventListener("resize", nutzer, { passive: true });
      window.visualViewport?.addEventListener("resize", nutzer, { passive: true });
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      this.halt = null; // nach dem Tippen: { kette, seit, ende, max, hoehe }
      this.oben = null; // ohne Tippen: was oben im Bild ist
      this.bewegt = 0;
      this.gerollt = 0;
      this.min = null;
      this.box = null;
      this.uhr = null;
      this.bild = 0;
      this.frei = 0; // bis dahin hält der Baustein nichts fest (die Karte rollt selbst, zeigen)
      const merken = (ev) => this.tippen(ev);
      wurzel.addEventListener("pointerdown", merken, true);
      wurzel.addEventListener("click", merken, true);
      wurzel.addEventListener("change", merken, true);
      wurzel.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") merken(ev); }, true);
      PebsPosition.global();
      this.zeichnenAbfangen();
      this.beob = new MutationObserver(() => this.neu());
      this.beob.observe(wurzel, { childList: true, subtree: true });
    }

    // Zeichnet die Karte alles neu (wurzel.innerHTML = …), ist die neue ha-card einen Moment lang leer. Der Browser
    // rollte dann ganz nach oben. Deshalb vorher die Höhe festhalten; neu() gibt sie wieder frei.
    zeichnenAbfangen() {
      const art = typeof ShadowRoot === "undefined" ? null : Object.getOwnPropertyDescriptor(ShadowRoot.prototype, "innerHTML")
        || Object.getOwnPropertyDescriptor(window.Element?.prototype || {}, "innerHTML");
      if (!art?.set || !(this.wurzel instanceof ShadowRoot)) return;
      const p = this;
      Object.defineProperty(this.wurzel, "innerHTML", {
        configurable: true,
        get() { return art.get.call(this); },
        set(html) {
          const host = this.host;
          if (!p.min && host?.isConnected && host.style) {
            const h = host.getBoundingClientRect().height;
            if (h && PebsPosition.rollbar(host).scrollTop >= 1) {
              p.min = { alt: host.style.minHeight };
              host.style.minHeight = `${Math.round(h)}px`;
            }
          }
          art.set.call(this, html);
        },
      });
    }

    // Die neue ha-card, solange sie ihren Inhalt noch nicht zeigt (Lit zeichnet erst im nächsten Schritt)
    unfertig() {
      const k = this.wurzel.querySelector("ha-card");
      return k?.shadowRoot && !k.shadowRoot.querySelector("slot") ? k : null;
    }

    tippen(ev) {
      const jetzt = Date.now();
      if (ev.type !== "pointerdown" && this.halt && jetzt - this.halt.seit < 800) return; // schon gemerkt
      const host = this.wurzel.host;
      if (!host?.isConnected) return;
      const pfad = ev.composedPath?.() || [];
      const ziel = pfad.find((n) => n?.nodeType === 1 && n.getRootNode?.() === this.wurzel);
      const kette = [];
      for (let el = ziel; el && kette.length < 8; el = el.parentElement) {
        const k = this.eintrag(el);
        if (k) kette.push(k);
      }
      // Eindeutige Merkmale (data-…, id) zuerst: Klassen allein treffen nach dem Aufklappen leicht die nächste Zeile
      kette.sort((a, b) => b.sel.includes("[") - a.sel.includes("["));
      const oben = this.obenFinden();
      if (oben) kette.push(oben); // zur Not: was oben im Bild ist
      if (!kette.length) return;
      PebsPosition.alle.add(this);
      this.anschliessen();
      this.mindestEnde();
      this.halt = { kette, seit: jetzt, ende: jetzt + PebsPosition.FENSTER, max: jetzt + PebsPosition.MAX,
        hoehe: host.getBoundingClientRect().height || 0 };
      this.wecker();
    }

    eintrag(el) {
      const sel = PebsPosition.merkmal(el);
      if (!sel) return null;
      const r = el.getBoundingClientRect();
      if (!r.height && !r.width) return null;
      return { sel, nr: this.nummer(el, sel), top: r.top, danach: this.nachbar(el, "nextElementSibling"),
        davor: this.nachbar(el, "previousElementSibling") };
    }

    nachbar(el, richtung) {
      let n = el[richtung];
      for (let i = 0; n && i < 6; i += 1, n = n[richtung]) {
        const sel = PebsPosition.merkmal(n);
        const r = n.getBoundingClientRect();
        if (sel && (r.height || r.width)) return { sel, nr: this.nummer(n, sel), top: r.top };
      }
      return null;
    }

    nummer(el, sel) {
      try {
        return Math.max(0, [...this.wurzel.querySelectorAll(sel)].indexOf(el));
      } catch (_e) {
        return 0;
      }
    }

    finden(sel, nr) {
      try {
        return this.wurzel.querySelectorAll(sel)[nr] || null;
      } catch (_e) {
        return null;
      }
    }

    // Nach dem Neuzeichnen (MutationObserver – noch vor dem nächsten Bild)
    neu(versuch = 0) {
      const jetzt = Date.now();
      if (this.halt && jetzt > this.halt.ende) this.loslassen(false);
      const host = this.wurzel.host;
      if (!host?.isConnected) {
        this.mindestEnde();
        return;
      }
      const karte = versuch < 5 ? this.unfertig() : null;
      if (karte) { // erst messen, wenn die ha-card fertig ist – noch vor dem nächsten Bild, notfalls im nächsten
        const weiter = () => this.neu(versuch + 1);
        if (versuch < 4) Promise.resolve(karte.updateComplete).then(weiter, weiter);
        else requestAnimationFrame(weiter);
        return;
      }
      PebsPosition.alle.add(this);
      this.anschliessen(); // ab jetzt merkt sich der Baustein beim Rollen, was oben im Bild ist
      if (jetzt < this.frei) {
        // die Karte rollt gerade selbst (zeigen) – nichts festhalten
      } else if (this.halt) {
        this.halt.ende = Math.min(this.halt.max, Math.max(this.halt.ende, jetzt + PebsPosition.NACHLAUF));
        this.mindestHalten(); // erst die Höhe halten, dann messen – sonst rollt der Browser schon nach oben
        if (this.halten(this.halt.kette, true)) this.mindestEnde();
        this.wecker();
      } else if (this.oben && jetzt - this.bewegt > 400 && jetzt - this.gerollt > 200) {
        this.halten([this.oben], false); // nicht, während die Seite noch rollt (Schwung nach dem Wischen)
      }
      if (!this.halt) this.mindestEnde();
      this.oben = this.obenFinden();
    }

    halten(kette, tipp) {
      for (const k of kette) {
        let el = this.finden(k.sel, k.nr);
        let soll = k.top;
        if (!el && k.danach) el = this.finden(k.danach.sel, k.danach.nr); // das Nächste rückt an die Stelle
        if (!el && k.davor) {
          el = this.finden(k.davor.sel, k.davor.nr);
          soll = k.davor.top;
        }
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (!r.height && !r.width) continue;
        const dy = r.top - soll;
        if (Math.abs(dy) < 1) return true;
        const { s, bewegt } = PebsPosition.rollen(this.wurzel.host, dy, false);
        if (Math.abs(bewegt) >= 1 && Math.abs(el.getBoundingClientRect().top - r.top) < 0.5) {
          // bleibt beim Rollen stehen (z. B. in einem Fenster über der Seite): zurück, das Nächste versuchen
          try {
            s.scrollBy({ top: -bewegt, behavior: "instant" });
          } catch (_e) {
            s.scrollTop -= bewegt;
          }
          continue;
        }
        return true;
      }
      return !tipp;
    }

    // Was oben im Bild ist (nur wenn die Karte oben aus dem Bild ragt)
    obenFinden() {
      const host = this.wurzel.host;
      if (!host?.isConnected || typeof this.wurzel.elementFromPoint !== "function") return null;
      const kopf = PebsPosition.kopf(host);
      const h = host.getBoundingClientRect();
      if (h.top >= kopf || h.bottom <= kopf + 20) return null;
      const x = Math.min(Math.max(h.left + h.width / 2, 1), (window.innerWidth || 1) - 1);
      let el = this.wurzel.elementFromPoint(x, kopf + 12);
      for (; el && el.getRootNode?.() === this.wurzel; el = el.parentElement) {
        const k = this.eintrag(el);
        if (k) return k;
      }
      return null;
    }

    anschliessen() {
      const s = PebsPosition.rollbar(this.wurzel.host);
      if (s === this.box) return;
      const auf = s === document.scrollingElement || s === document.documentElement ? window : s;
      if (this.box) (this.box === document.scrollingElement || this.box === document.documentElement ? window : this.box)
        .removeEventListener("scroll", this.beimRollen);
      this.beimRollen = this.beimRollen || (() => {
        this.gerollt = Date.now();
        if (this.bild) return;
        this.bild = requestAnimationFrame(() => {
          this.bild = 0;
          if (!this.halt) this.oben = this.obenFinden();
        });
      });
      auf.addEventListener("scroll", this.beimRollen, { passive: true });
      this.box = s;
    }

    mindestHalten() {
      const host = this.wurzel.host;
      if (this.min || !host?.style || !this.halt?.hoehe) return;
      this.min = { alt: host.style.minHeight };
      host.style.minHeight = `${Math.round(this.halt.hoehe)}px`;
    }

    mindestEnde() {
      const host = this.wurzel.host;
      if (!this.min) return;
      if (host?.style) host.style.minHeight = this.min.alt;
      this.min = null;
    }

    wecker() {
      clearTimeout(this.uhr);
      const h = this.halt;
      if (!h) return;
      this.uhr = setTimeout(() => {
        if (this.halt === h && Date.now() >= h.ende) this.loslassen();
        else if (this.halt === h) this.wecker();
      }, Math.max(50, h.ende - Date.now() + 20));
    }

    loslassen(freigeben = true) {
      this.halt = null;
      clearTimeout(this.uhr);
      if (freigeben) this.mindestEnde();
    }
  }
  PebsPosition.gebunden = new WeakMap();
  PebsPosition.alle = new Set();
  PebsPosition.angemeldet = false;
  PebsPosition.FENSTER = 2500; // so lange nach dem Tippen hält der Baustein fest …
  PebsPosition.NACHLAUF = 1500; // … und nach jedem Neuzeichnen noch so lange (die Antwort des Diensts kommt später) …
  PebsPosition.MAX = 10000; // … höchstens aber so lange

  // ------------------------------------------------------------------ Markieren und kopieren (gleich in allen peBs-Karten)
  // Home Assistant sperrt im Dashboard das Markieren (hui-root: user-select:none). Der Baustein macht Texte und Zahlen der
  // Karte wieder markierbar (am Handy lange drücken, am Rechner ziehen oder doppelklicken); Knöpfe, Reiter und Schalter
  // bleiben ausgenommen. Solange etwas markiert oder ein Zettel offen ist, hält halten() das Neuzeichnen an und holt es
  // danach nach. Der Klick am Ende einer Markierung löst nichts aus. In Diagrammen öffnet ein Tipp auf einen Teil mit
  // data-tip (HTML) oder SVG-<title> einen Zettel mit den Werten: Er bleibt stehen, bis woanders getippt wird, lässt sich
  // markieren und kopiert mit „Kopieren“ alles. zeigen(html|{text}, ereignis, element[, behaelter]) öffnet ihn auch für eigene Tooltips.
  // Optionen: nurIn = nur diese Teile markierbar, tips = eigene Tooltips der Karte (bei offenem Zettel ausgeblendet),
  // aktionen = weitere Teile, die selbst etwas tun (dort kein Zettel), titel = auch der Hinweistext (title) von HTML-Teilen.
  class PebsMarkieren {
    constructor(wurzel, optionen = {}) {
      this.wurzel = wurzel;
      this.opt = optionen;
      this.wartet = new Map(); // aufgeschobenes Neuzeichnen, je Aufruf nur das letzte
      this.zettelEl = null;
      this.tippsBlatt = null;
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsMarkieren.stil(optionen));
        const neu = [blatt];
        if (optionen.tips) {
          this.tippsBlatt = new CSSStyleSheet();
          this.tippsBlatt.replaceSync(`${optionen.tips} { visibility:hidden !important; }`);
          this.tippsBlatt.disabled = true;
          neu.push(this.tippsBlatt);
        }
        wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), ...neu];
      } catch (e) {
        /* ältere Browser: ohne eigenen Stil */
      }
      if (!wurzel || typeof wurzel.addEventListener !== "function") return; // ohne echtes DOM (Tests)
      wurzel.addEventListener("pointerdown", (e) => this._runter(e), true);
      wurzel.addEventListener("click", (e) => this._klickVorher(e), true);
      wurzel.addEventListener("click", (e) => this._klickNachher(e));
      PebsMarkieren.global();
    }

    static stil(o) {
      return `${o.nurIn || ":host"} { -webkit-user-select:text; user-select:text; -webkit-touch-callout:default; }
      ${PebsMarkieren.NICHT_MARKIERBAR} { -webkit-user-select:none; user-select:none; }
      input, textarea, [contenteditable]:not([contenteditable="false"]) { -webkit-user-select:text; user-select:text; }
      .pebs-mk-zettel { position:absolute; z-index:30; box-sizing:border-box; min-width:130px; max-width:min(300px, calc(100% - 8px));
        padding:8px 10px 6px; border-radius:10px; border:1px solid var(--divider-color, #ddd); text-align:left; white-space:normal;
        background:var(--card-background-color, var(--ha-card-background, #fff)); color:var(--primary-text-color, #212121);
        box-shadow:0 4px 14px rgba(0,0,0,.22); font-size:.82rem; line-height:1.4; font-weight:normal; letter-spacing:normal;
        -webkit-user-select:text; user-select:text; pointer-events:auto; cursor:auto; }
      .pebs-mk-inhalt { overflow-wrap:anywhere; }
      .pebs-mk-inhalt.pebs-mk-text { white-space:pre-line; }
      .pebs-mk-leiste { display:flex; justify-content:flex-end; gap:6px; margin-top:6px; }
      .pebs-mk-zettel button { all:unset; display:inline-flex; align-items:center; box-sizing:border-box; padding:3px 10px; min-height:26px;
        border-radius:13px; border:1px solid var(--divider-color, #ddd); font:inherit; font-size:.78rem; line-height:1.2;
        color:var(--primary-color, #03a9f4); background:transparent; cursor:pointer; -webkit-user-select:none; user-select:none; }
      .pebs-mk-zettel button:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
      .pebs-mk-zettel button.pebs-mk-zu { color:var(--secondary-text-color, #727272); }`;
    }

    // Markierter Text in dieser Karte?
    markiert() {
      let s = null;
      try {
        s = this.wurzel.getSelection ? this.wurzel.getSelection() : document.getSelection();
      } catch (e) {
        s = null;
      }
      if (!s || s.isCollapsed || !s.rangeCount || !String(s).trim()) return false;
      const drin = (n) => !!n && (n === this.wurzel.host || this.wurzel.contains(n));
      if (drin(s.anchorNode) || drin(s.focusNode)) return true;
      try {
        const r = s.getComposedRanges ? s.getComposedRanges({ shadowRoots: [this.wurzel] })[0] : null;
        return !!r && (drin(r.startContainer) || drin(r.endContainer));
      } catch (e) {
        return false;
      }
    }

    belegt() {
      if (this.zettelEl && !this.zettelEl.isConnected) this.zettelZu(false);
      return !!this.zettelEl || this.markiert();
    }

    // Am Anfang des Neuzeichnens: if (this._mk.halten(() => this._render())) return; – später kommt jeder Aufruf einmal dran
    halten(weiter) {
      if (!this.belegt()) return false;
      const k = String(weiter);
      this.wartet.delete(k);
      this.wartet.set(k, weiter);
      PebsMarkieren.wartende.add(this);
      return true;
    }

    nachholen() {
      if (PebsMarkieren.unten || this.belegt()) return;
      PebsMarkieren.wartende.delete(this);
      const alle = [...this.wartet.values()];
      this.wartet.clear();
      alle.forEach((f) => {
        try {
          f();
        } catch (e) {
          console.error(e);
        }
      });
    }

    // Knopf antippen beendet die Markierung, damit er wirkt; in Text tippen erledigt der Browser selbst
    _runter(e) {
      if (e.button || !this.markiert()) return;
      let weg = !!this.opt.nurIn;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.matches(PebsMarkieren.STEUERUNG)) {
          weg = true;
          break;
        }
        const st = getComputedStyle(el);
        const us = st.userSelect || st.webkitUserSelect;
        if (us && us !== "auto") {
          weg = us === "none";
          break;
        }
      }
      if (weg) {
        try {
          document.getSelection().removeAllRanges();
        } catch (e2) {
          /* nichts */
        }
      }
    }

    // Ende einer Markierung (ziehen, doppelt oder dreifach klicken): nicht auf- und zuklappen oder auswählen
    _klickVorher(e) {
      if (e.button || !this.markiert()) return;
      let zusammenfassung = false;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.matches(PebsMarkieren.STEUERUNG)) return;
        if (el.localName === "summary") zusammenfassung = true;
      }
      e.stopImmediatePropagation();
      e.stopPropagation();
      if (zusammenfassung) e.preventDefault();
    }

    _klickNachher(e) {
      if (e.button || this.markiert()) return;
      let quelle = null;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.classList.contains("pebs-mk-zettel") || el.matches(PebsMarkieren.AKTION)) return;
        if (this.opt.aktionen && el.matches(this.opt.aktionen)) return;
        if (!quelle) quelle = PebsMarkieren.quelle(el, this.opt.titel);
      }
      if (!quelle) return;
      // erst nach den Klick-Handlern der Karte: zeichnet sie dabei neu, war es eine Aktion – dann kein Zettel
      const pfad = e.composedPath();
      const ort = { clientX: e.clientX, clientY: e.clientY, composedPath: () => pfad };
      setTimeout(() => {
        if (quelle.el.isConnected && !this.markiert()) {
          this.zeigen(quelle.html != null ? quelle.html : { text: quelle.text }, ort, quelle.el);
        }
      }, 0);
    }

    static quelle(el, mitTitel) {
      const tip = el.getAttribute("data-tip");
      if (tip && tip.trim()) return { el, html: tip };
      if (typeof SVGElement !== "undefined" && el instanceof SVGElement) {
        const t = [...el.children].find((k) => k.localName === "title");
        const text = t ? t.textContent.trim() : "";
        if (text) return { el, text };
      }
      const titel = mitTitel ? (el.getAttribute("title") || "").trim() : "";
      return titel ? { el, text: titel } : null;
    }

    // Zettel mit den Werten (html: Text mit HTML der Karte, sonst { text }); behaelter: wohin (auch die Wurzel selbst)
    zeigen(inhaltWert, ereignis, el, behaelter) {
      this.zettelZu(false);
      const pfad = ereignis && ereignis.composedPath ? ereignis.composedPath() : [];
      // Kind ohne eigenes Schatten-DOM (dort würde der Zettel nicht gezeigt), sonst die Wurzel selbst
      const ohne = (x) => x && x.nodeType === 1 && !x.shadowRoot && !/^(style|link|script|template)$/.test(x.localName);
      behaelter = behaelter
        || pfad.find((x) => x && x.localName === "ha-card" && this.wurzel.contains(x))
        || (el && el.closest && el.closest("ha-card"))
        || this.wurzel.querySelector("ha-card")
        || [...this.wurzel.children].find(ohne)
        || this.wurzel;
      const mass = behaelter.host || behaelter; // an der Wurzel selbst: an der Karte messen
      const z = document.createElement("div");
      z.className = "pebs-mk-zettel";
      z.setAttribute("role", "dialog");
      z.setAttribute("aria-label", "Werte");
      z.innerHTML = '<div class="pebs-mk-inhalt"></div><div class="pebs-mk-leiste">'
        + '<button type="button" class="pebs-mk-kopieren">Kopieren</button>'
        + '<button type="button" class="pebs-mk-zu" title="Schließen" aria-label="Schließen">✕</button></div>';
      const inhalt = z.firstElementChild;
      if (typeof inhaltWert === "string") inhalt.innerHTML = inhaltWert;
      else {
        inhalt.textContent = (inhaltWert && inhaltWert.text) || "";
        inhalt.classList.add("pebs-mk-text");
      }
      z.querySelector(".pebs-mk-kopieren").addEventListener("click", async (ev) => {
        ev.stopPropagation();
        const k = ev.currentTarget;
        const ok = await PebsMarkieren.kopieren(inhalt.innerText.trim());
        k.textContent = ok ? "✓ Kopiert" : "✗ Nicht kopiert";
        clearTimeout(k._uhr);
        k._uhr = setTimeout(() => { k.textContent = "Kopieren"; }, 1800);
      });
      z.querySelector(".pebs-mk-zu").addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.zettelZu();
      });
      if (getComputedStyle(mass).position === "static") mass.style.position = "relative";
      behaelter.appendChild(z);
      this.zettelEl = z;
      PebsMarkieren.offen.add(this);
      if (this.tippsBlatt) this.tippsBlatt.disabled = false;
      this._legen(z, mass, ereignis, el);
    }

    _legen(z, b, e, el) {
      const er = el && el.getBoundingClientRect ? el.getBoundingClientRect() : b.getBoundingClientRect();
      const x = e && e.clientX ? e.clientX : er.left + er.width / 2;
      const y = e && e.clientY ? e.clientY : er.top + er.height / 2;
      const br = b.getBoundingClientRect();
      const ox = br.left + b.clientLeft;
      const oy = br.top + b.clientTop;
      const zb = z.offsetWidth;
      const zh = z.offsetHeight;
      const bb = b.clientWidth;
      const bh = b.clientHeight;
      const links = Math.max(4, Math.min(x - ox - zb / 2, bb - zb - 4));
      let oben = y - oy + 16;
      if (oben + zh > bh - 4 && y - oy - zh - 16 >= 4) oben = y - oy - zh - 16;
      const st = getComputedStyle(b);
      const schneidet = st.overflowX !== "visible" || st.overflowY !== "visible";
      if (schneidet && (oben + zh > bh - 2 || oben < 2 || zb > bb - 8)) {
        // Karte zu klein und schneidet ab: über allem am Bildschirm festmachen
        z.style.position = "fixed";
        const fl = Math.max(4, Math.min(x - zb / 2, window.innerWidth - zb - 4));
        const fo = y + 16 + zh > window.innerHeight - 4 ? Math.max(4, y - zh - 16) : y + 16;
        z.style.left = `${fl}px`;
        z.style.top = `${fo}px`;
        const ist = z.getBoundingClientRect(); // ein Vorfahr mit transform verschiebt „fixed“ – ausgleichen
        z.style.left = `${2 * fl - ist.left}px`;
        z.style.top = `${2 * fo - ist.top}px`;
        return;
      }
      z.style.left = `${links}px`;
      z.style.top = `${oben}px`;
    }

    zettelZu(nachholen = true) {
      if (this.zettelEl) this.zettelEl.remove();
      this.zettelEl = null;
      PebsMarkieren.offen.delete(this);
      if (this.tippsBlatt) this.tippsBlatt.disabled = true;
      if (nachholen) PebsMarkieren.spaeter();
    }

    static async kopieren(text) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (e) {
        /* weiter mit dem alten Weg */
      }
      const feld = document.createElement("textarea");
      feld.value = text;
      feld.setAttribute("readonly", "");
      feld.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
      document.body.appendChild(feld);
      feld.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (e) {
        ok = false;
      }
      feld.remove();
      return ok;
    }

    static spaeter(ms = 150) {
      clearTimeout(PebsMarkieren.uhr);
      PebsMarkieren.uhr = setTimeout(() => [...PebsMarkieren.wartende].forEach((m) => m.nachholen()), ms);
    }

    static global() {
      if (PebsMarkieren.bereit || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
      PebsMarkieren.bereit = true;
      document.addEventListener("selectionchange", () => PebsMarkieren.spaeter());
      window.addEventListener("pointerdown", (e) => {
        PebsMarkieren.unten = true;
        const pfad = e.composedPath();
        [...PebsMarkieren.offen].forEach((m) => {
          if (!pfad.includes(m.zettelEl)) m.zettelZu();
        });
        // Tipp außerhalb einer wartenden Karte beendet deren Markierung – wo nichts markierbar ist, hebt der Browser
        // sie sonst nicht auf und die Karte bliebe angehalten
        if (!e.button) {
          [...PebsMarkieren.wartende].forEach((m) => {
            if (!pfad.includes(m.wurzel.host) && m.markiert()) {
              try {
                document.getSelection().removeAllRanges();
              } catch (e2) {
                /* nichts */
              }
            }
          });
        }
      }, true);
      const hoch = () => {
        PebsMarkieren.unten = false;
        PebsMarkieren.spaeter(300);
      };
      window.addEventListener("pointerup", hoch, true);
      window.addEventListener("pointercancel", hoch, true);
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") [...PebsMarkieren.offen].forEach((m) => m.zettelZu());
      }, true);
    }
  }
  PebsMarkieren.wartende = new Set();
  PebsMarkieren.offen = new Set();
  PebsMarkieren.unten = false;
  PebsMarkieren.LEER = { halten: () => false, zeigen() {}, zettelZu() {}, markiert: () => false };
  PebsMarkieren.STEUERUNG = "button, a[href], input, select, textarea, label, option, [role=tab], [role=link], [role=menuitem], "
    + "[role=option], [role=checkbox], [role=switch], [role=slider], [contenteditable]:not([contenteditable=false]), ha-icon-button, "
    + "ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-select, ha-textfield, ha-slider, ha-formfield";
  PebsMarkieren.AKTION = `${PebsMarkieren.STEUERUNG}, summary, [role=button], [data-aktion], [data-action], [data-a], [data-tab], [data-pick], [onclick]`;
  PebsMarkieren.NICHT_MARKIERBAR = "button, label, select, option, [role=tab], [role=switch], [role=checkbox], [draggable=true], "
    + "ha-icon, ha-svg-icon, ha-state-icon, ha-icon-button, ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-slider, ha-select";
  // ------------------------------------------------------------------ Ende „Markieren und kopieren“

  class StatistikGrenzlinieCard extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      PebsPosition.anbinden(this.shadowRoot);
      // Markieren und kopieren; Antippen der Grafik: Werte ihres Tooltips als Zettel, der stehen bleibt
      this._mk = new PebsMarkieren(this.shadowRoot);
      this.shadowRoot.addEventListener("click", (ev) => {
        if (ev.composedPath().some((x) => x && x.classList && x.classList.contains("pebs-mk-zettel"))) return;
        const ort = { clientX: ev.clientX, clientY: ev.clientY, composedPath: () => [] };
        clearTimeout(this._tipUhr);
        this._tipUhr = setTimeout(() => {
          const tip = this._sichtbarerTooltip();
          const text = tip ? tip.innerText.trim() : "";
          if (!text || this._mk.markiert()) return;
          this._mk.zeigen({ text }, ort, this._card, this.shadowRoot);
          tip.style.visibility = "hidden"; // der Zettel zeigt dasselbe – die Grafik zeigt ihren Tooltip beim nächsten Tipp wieder
        }, 200);
      });
      this._charts = new Set();
      this._memo = new WeakMap();
      this._lastScan = 0;
    }

    setConfig(config) {
      if (!config || !Array.isArray(config.entities) || !config.entities.length) {
        throw new Error("Bitte 'entities' angeben, wie bei der Statistik-Grafik.");
      }
      const { type, grenze, grenze_farbe, grenze_text, ...rest } = config;
      let limit = NaN;
      if (grenze !== undefined && grenze !== null && grenze !== "") {
        limit = Number(grenze);
        if (!Number.isFinite(limit)) throw new Error("'grenze' muss eine Zahl sein.");
      } else if (config.max_y_axis !== undefined && config.max_y_axis !== null && config.max_y_axis !== "") {
        limit = Number(config.max_y_axis);
      }
      this._config = config;
      this._limit = limit;
      this._color = typeof grenze_farbe === "string" && grenze_farbe.trim() ? grenze_farbe.trim() : null;
      this._text = grenze_text === false ? false : typeof grenze_text === "string" ? grenze_text : true;
      this._look = null;
      this._memo = new WeakMap();

      const inner = { ...rest, type: "statistics-graph" };
      const key = JSON.stringify(inner);
      if (this._card && key === this._innerKey) {
        this._refreshLines();
        return;
      }
      this._innerKey = key;
      this._innerConfig = inner;
      this._build();
    }

    set hass(hass) {
      this._hass = hass;
      if (this._card) this._card.hass = hass;
      const themes = hass && hass.themes;
      const themeKey = themes ? `${themes.theme}|${themes.darkMode}` : "";
      if (this._themeKey !== undefined && themeKey !== this._themeKey) {
        // Farben des neuen Themes erst nach dem Umschalten lesen
        requestAnimationFrame(() => requestAnimationFrame(() => this._refreshLines()));
      }
      this._themeKey = themeKey;
      if (Date.now() - this._lastScan > 2000) this._scan();
    }

    get hass() {
      return this._hass;
    }

    set preview(value) {
      this._preview = value;
      if (this._card) this._card.preview = value;
    }

    get preview() {
      return this._preview;
    }

    set layout(value) {
      this._layout = value;
      if (this._card) this._card.layout = value;
    }

    get layout() {
      return this._layout;
    }

    connectedCallback() {
      if (this._card) this._scanSoon(true);
    }

    disconnectedCallback() {
      clearTimeout(this._scanTimer);
      this._scanTimer = null;
    }

    getCardSize() {
      return this._card && typeof this._card.getCardSize === "function" ? this._card.getCardSize() : 5;
    }

    getGridOptions() {
      return this._card && typeof this._card.getGridOptions === "function"
        ? this._card.getGridOptions()
        : { columns: 12, min_columns: 6, min_rows: 3 };
    }

    static getConfigElement() {
      return document.createElement(EDITOR_TAG);
    }

    static getStubConfig(hass) {
      const states = (hass && hass.states) || {};
      const id = Object.keys(states).find(
        (e) =>
          e.startsWith("sensor.") &&
          states[e].attributes &&
          states[e].attributes.state_class === "total_increasing" &&
          states[e].attributes.unit_of_measurement === "kWh",
      );
      return {
        entities: id ? [id] : [],
        chart_type: "bar",
        period: "day",
        days_to_show: 14,
        stat_types: ["change"],
        max_y_axis: 10,
        fit_y_data: true,
      };
    }

    // Sichtbarer Tooltip der Statistik-Grafik – ECharts legt ihn in die Grafik (Handy) oder an <body>
    _sichtbarerTooltip() {
      const treffer = [];
      const sehen = (el) => {
        const s = el.style;
        if (s && s.zIndex === "9999999" && s.display !== "none" && s.visibility !== "hidden" && s.opacity !== "0" && (el.innerText || "").trim()) {
          treffer.push(el);
        }
      };
      const gehen = (wurzel, tiefe) => {
        if (!wurzel || tiefe > 12) return;
        for (const el of wurzel.querySelectorAll("*")) {
          sehen(el);
          if (el.shadowRoot) gehen(el.shadowRoot, tiefe + 1);
        }
      };
      if (this._card) gehen(this._card.shadowRoot, 0);
      if (!treffer.length && document.body) [...document.body.children].forEach(sehen);
      return treffer[0] || null;
    }

    // ---------- innere Statistik-Grafik ----------

    async _build() {
      const token = (this._buildToken = {});
      let helpers;
      try {
        helpers = await window.loadCardHelpers();
      } catch (err) {
        console.warn(`${TAG}: Kartenhilfen von Home Assistant nicht verfügbar`, err);
        return;
      }
      if (token !== this._buildToken) return;
      const card = helpers.createCardElement(this._innerConfig);
      card.addEventListener(
        "ll-upgrade",
        (ev) => {
          ev.stopPropagation();
          if (this._hass) card.hass = this._hass;
          this._scanSoon(true);
        },
        { once: true },
      );
      card.addEventListener(
        "ll-rebuild",
        (ev) => {
          ev.stopPropagation();
          if (this._card === card) this._build();
        },
        { once: true },
      );
      if (this._hass) card.hass = this._hass;
      if (this._preview !== undefined) card.preview = this._preview;
      if (this._layout !== undefined) card.layout = this._layout;
      card.classList.add("innen");
      if (!this._style) {
        this._style = document.createElement("style");
        this._style.textContent = ":host{display:block;height:100%;position:relative}.innen{display:block;height:100%}";
      }
      this._charts.clear();
      this._card = card;
      this.shadowRoot.replaceChildren(this._style, card);
      this._scanSoon(true);
    }

    // ---------- Linie ----------

    _scan() {
      this._lastScan = Date.now();
      if (!this._card || !this.isConnected) return 0;
      for (const chart of this._charts) if (!chart.isConnected) this._charts.delete(chart);
      let found = 0;
      findCharts(this._card.shadowRoot).forEach((chart) => {
        if (hookChart(chart, this)) {
          this._charts.add(chart);
          found += 1;
        } else if (!this._warned) {
          this._warned = true;
          console.warn(`${TAG}: Die Grafik hat einen neuen Aufbau – die Grenzlinie kann nicht eingesetzt werden.`);
        }
      });
      return found;
    }

    // nach dem Aufbau eine Weile nachsehen, bis das Diagramm da ist (Statistiken laden asynchron)
    _scanSoon(burst) {
      if (burst) this._burstUntil = Date.now() + 30000;
      if (this._scanTimer) return;
      this._scanTimer = setTimeout(() => {
        this._scanTimer = null;
        const found = this._scan();
        if (!found && this.isConnected && Date.now() < (this._burstUntil || 0)) this._scanSoon(false);
      }, 400);
    }

    _refreshLines() {
      this._look = null;
      this._memo = new WeakMap();
      for (const chart of this._charts) {
        const state = chart[HOOK];
        if (state && state.owner === this) state.apply();
      }
    }

    _withLine(raw) {
      if (!Array.isArray(raw)) return raw;
      const series = raw.some((s) => s && s.id === LINE_ID) ? raw.filter((s) => !(s && s.id === LINE_ID)) : raw;
      const limit = this._limit;
      if (!Number.isFinite(limit)) return series;
      const { peak, xs } = peakOf(series);
      if (!(peak > limit + EPS) || !xs.length) return series;
      const look = this._lineLook();
      const key = `${limit}|${look.color}|${look.label}|${look.background}|${look.font}`;
      const memo = this._memo.get(raw);
      if (memo && memo.key === key) return memo.out;
      const out = [...series, lineSeries(xs, limit, look)];
      this._memo.set(raw, { key, out });
      return out;
    }

    _lineLook() {
      if (this._look) return this._look;
      const cs = getComputedStyle(this);
      const cssVar = (name) => cs.getPropertyValue(name).trim();
      const resolve = (value, depth = 0) => {
        const m = /^var\(\s*(--[\w-]+)\s*(?:,\s*(.+))?\)$/.exec(value || "");
        if (!m || depth > 3) return value || "";
        return cssVar(m[1]) || (m[2] ? resolve(m[2].trim(), depth + 1) : "");
      };
      const color = resolve(this._color || "var(--error-color)") || "#db4437";
      const background = cssVar("--ha-card-background") || cssVar("--card-background-color") || "#ffffff";
      const family = cssVar("--ha-font-family-body") || cs.fontFamily || "sans-serif";
      const value = `${this._fmt(this._limit)}${this._unit() ? ` ${this._unit()}` : ""}`;
      const label = this._text === false ? "" : this._text === true ? value : this._text;
      this._look = { color, background, font: `500 11px ${family}`, label, name: `Grenze ${value}` };
      return this._look;
    }

    _unit() {
      if (this._config && this._config.unit) return this._config.unit;
      const first = this._config && this._config.entities && this._config.entities[0];
      const id = typeof first === "string" ? first : first && first.entity;
      const st = id && this._hass && this._hass.states && this._hass.states[id];
      return (st && st.attributes && st.attributes.unit_of_measurement) || "";
    }

    _fmt(value) {
      const hass = this._hass || {};
      const loc = hass.locale || {};
      let lang = loc.language || hass.language || "de";
      if (loc.number_format === "comma_decimal") lang = "en-US";
      else if (loc.number_format === "decimal_comma") lang = "de";
      else if (loc.number_format === "space_comma") lang = "fr";
      try {
        return new Intl.NumberFormat(lang, { maximumFractionDigits: 2 }).format(value);
      } catch (e) {
        return String(value);
      }
    }
  }

  // ---------- Bearbeiten-Dialog ----------
  // Oben der Editor der Statistik-Grafik von Home Assistant (bekommt die Einstellungen ohne die eigenen
  // Felder), darunter ein Formular für die Grenzlinie.

  const EIGENE = ["grenze", "grenze_farbe", "grenze_text"];
  const ROT = "#db4437";

  const mitFrist = (versprechen, ms) =>
    Promise.race([versprechen, new Promise((_, nein) => setTimeout(() => nein(new Error("Zeit abgelaufen")), ms))]);

  let statistikVersprechen = null;
  const statistikKlasse = () => {
    if (!statistikVersprechen) {
      statistikVersprechen = (async () => {
        if (!customElements.get("hui-statistics-graph-card") && window.loadCardHelpers) {
          const helpers = await window.loadCardHelpers();
          helpers.createCardElement({ type: "statistics-graph", entities: [] });
        }
        await customElements.whenDefined("hui-statistics-graph-card");
        return customElements.get("hui-statistics-graph-card");
      })();
    }
    return statistikVersprechen;
  };

  const hexZuRgb = (s) => {
    const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(s || "").trim());
    if (!m) return undefined;
    const h = m[1].length === 3 ? m[1].split("").map((c) => c + c).join("") : m[1];
    return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
  };
  const rgbZuHex = (rgb) =>
    Array.isArray(rgb) && rgb.length === 3
      ? "#" + rgb.map((n) => Math.max(0, Math.min(255, Math.round(Number(n) || 0))).toString(16).padStart(2, "0")).join("")
      : undefined;

  const ED_STYLE = `
    :host { display: block; }
    [hidden] { display: none !important; }
    h3 { margin: 20px 0 4px; font-size: 1em; font-weight: 500; color: var(--primary-color); }
    .hinweis { font-size: .85em; color: var(--secondary-text-color); margin: 0 2px 8px; line-height: 1.4; }
    .fehlt { font-size: .9em; color: var(--secondary-text-color); padding: 8px 2px; }
  `;
  const ED_LABEL = {
    grenze: "Linie bei (optional)",
    grenze_farbe: "Farbe der Linie",
    beschriftung: "Beschriftung an der Linie",
    grenze_text: "Eigener Text (optional)",
  };
  const ED_HILFE = {
    grenze: "Leer = bei der eingestellten Obergrenze der Y-Achse.",
    grenze_text: "Leer = der Wert der Grenze, z. B. „3 kWh“.",
  };
  const ED_SCHEMA = [
    { name: "grenze", selector: { number: { mode: "box", step: "any" } } },
    {
      name: "",
      type: "grid",
      schema: [
        { name: "grenze_farbe", selector: { color_rgb: {} } },
        { name: "beschriftung", selector: { boolean: {} } },
      ],
    },
    { name: "grenze_text", selector: { text: {} } },
  ];

  class StatistikGrenzlinieCardEditor extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      this._cfg = {};
    }

    set hass(hass) {
      this._hass = hass;
      if (this._innen) this._innen.hass = hass;
      if (this._form) this._form.hass = hass;
    }

    set lovelace(l) {
      this._lovelace = l;
      if (this._innen) this._innen.lovelace = l;
    }

    setConfig(config) {
      this._cfg = { ...(config || {}) };
      this._zeichnen();
    }

    connectedCallback() {
      if (this._gestartet) return;
      this._gestartet = true;
      this._aufbauen();
    }

    // Einstellungen für die eingebaute Statistik-Grafik: alles außer den eigenen Feldern
    _innenConfig() {
      const rest = {};
      Object.keys(this._cfg).forEach((k) => {
        if (k !== "type" && !EIGENE.includes(k)) rest[k] = this._cfg[k];
      });
      const c = { type: "statistics-graph", ...rest };
      if (!Array.isArray(c.entities)) c.entities = [];
      return c;
    }

    async _aufbauen() {
      const root = this.shadowRoot;
      root.innerHTML = `<style>${ED_STYLE}</style>
        <div class="innen"></div>
        <h3>Grenzlinie</h3>
        <div class="hinweis">Die Linie erscheint nur, wenn im gezeigten Zeitraum ein Wert darüber liegt. Damit höhere Säulen nicht
        abgeschnitten werden, oben die Y-Achse an die Daten anpassen lassen (fit_y_data).</div>
        <div class="eigene"></div>`;
      let Klasse = null;
      try {
        Klasse = await mitFrist(statistikKlasse(), 15000);
      } catch (e) {
        Klasse = null;
      }
      const innen = root.querySelector(".innen");
      if (Klasse && typeof Klasse.getConfigElement === "function") {
        try {
          const ed = await Klasse.getConfigElement();
          ed.hass = this._hass;
          if (this._lovelace) ed.lovelace = this._lovelace;
          ed.addEventListener("config-changed", (ev) => {
            ev.stopPropagation();
            this._innenGeaendert((ev.detail && ev.detail.config) || {});
          });
          ed.addEventListener("GUImode-changed", (ev) => ev.stopPropagation());
          innen.appendChild(ed);
          this._innen = ed;
        } catch (e) {
          this._innen = null;
        }
      }
      if (!this._innen) {
        innen.innerHTML = `<div class="fehlt">Der Editor der Statistik-Grafik ließ sich nicht laden – Entitäten, Zeitraum und Achse bitte im Code-Editor einstellen.</div>`;
      }
      try {
        await mitFrist(customElements.whenDefined("ha-form"), 15000);
        const f = document.createElement("ha-form");
        f.computeLabel = (s) => ED_LABEL[s.name] || s.name;
        f.computeHelper = (s) => ED_HILFE[s.name] || "";
        f.hass = this._hass;
        f.schema = ED_SCHEMA;
        f.addEventListener("value-changed", (ev) => {
          ev.stopPropagation();
          this._eigeneGeaendert({ ...((ev.detail && ev.detail.value) || {}) });
        });
        root.querySelector(".eigene").appendChild(f);
        this._form = f;
      } catch (e) {
        this._form = null;
      }
      this._innenJson = null;
      this._zeichnen();
    }

    _zeichnen() {
      if (this._innen) {
        const ic = this._innenConfig();
        const j = JSON.stringify(ic);
        if (j !== this._innenJson) {
          this._innenJson = j;
          let fehler = "";
          try {
            this._innen.setConfig(ic);
          } catch (e) {
            fehler = (e && e.message) || String(e);
          }
          // Kann der eingebaute Editor die Einstellungen nicht darstellen, ihn ausblenden statt mit altem Stand weiterzuarbeiten
          this._innen.hidden = !!fehler;
          const box = this.shadowRoot.querySelector(".innen");
          let hinweis = box && box.querySelector(".fehlt");
          if (fehler && box && !hinweis) {
            hinweis = document.createElement("div");
            hinweis.className = "fehlt";
            box.appendChild(hinweis);
          }
          if (hinweis) {
            hinweis.hidden = !fehler;
            hinweis.textContent = fehler
              ? `Diese Einstellungen kann der Editor der Statistik-Grafik nicht darstellen (${fehler}) – bitte im Code-Editor bearbeiten.`
              : "";
          }
        }
      }
      if (this._form) {
        const c = this._cfg;
        const d = {
          grenze_farbe: hexZuRgb(c.grenze_farbe || ROT),
          beschriftung: c.grenze_text !== false,
          grenze_text: typeof c.grenze_text === "string" ? c.grenze_text : "",
        };
        if (c.grenze !== undefined && c.grenze !== null && c.grenze !== "") d.grenze = Number(c.grenze);
        if (JSON.stringify(this._form.data) !== JSON.stringify(d)) this._form.data = d;
      }
    }

    _innenGeaendert(neu) {
      this._innenJson = JSON.stringify(neu);
      const aus = { type: this._cfg.type };
      Object.keys(neu).forEach((k) => {
        if (k !== "type" && !EIGENE.includes(k)) aus[k] = neu[k];
      });
      EIGENE.forEach((k) => {
        if (this._cfg[k] !== undefined) aus[k] = this._cfg[k];
      });
      this._senden(aus);
    }

    _eigeneGeaendert(v) {
      const c = { ...this._cfg };
      const g = v.grenze === undefined || v.grenze === null || v.grenze === "" ? NaN : Number(v.grenze);
      if (Number.isFinite(g)) c.grenze = g;
      else delete c.grenze;
      const hex = rgbZuHex(v.grenze_farbe);
      if (hex && (c.grenze_farbe || hex !== ROT)) c.grenze_farbe = hex;
      else if (!hex && !(c.grenze_farbe && !hexZuRgb(c.grenze_farbe))) delete c.grenze_farbe;
      if (v.beschriftung === false) c.grenze_text = false;
      else if (v.grenze_text) c.grenze_text = v.grenze_text;
      else delete c.grenze_text;
      // die eigenen Felder stehen am Ende
      const aus = {};
      Object.keys(c).forEach((k) => {
        if (!EIGENE.includes(k)) aus[k] = c[k];
      });
      EIGENE.forEach((k) => {
        if (c[k] !== undefined) aus[k] = c[k];
      });
      this._senden(aus);
    }

    _senden(c) {
      this._cfg = c;
      this._zeichnen();
      this.dispatchEvent(new CustomEvent("config-changed", { detail: { config: c }, bubbles: true, composed: true }));
    }
  }

  if (!customElements.get(EDITOR_TAG)) customElements.define(EDITOR_TAG, StatistikGrenzlinieCardEditor);
  customElements.define(TAG, StatistikGrenzlinieCard);
  window.customCards = window.customCards || [];
  window.customCards.push({
    type: TAG,
    name: "peBs Statistik-Grafik mit Grenzlinie",
    description: "Statistik-Grafik mit roter Linie bei der eingestellten Obergrenze, sobald ein Wert darüber liegt.",
  });
  console.info(`%c STATISTIK-GRENZLINIE-CARD %c ${VERSION} `, "color:#fff;background:#db4437;font-weight:600", "color:#db4437");
})();
