/*
 * Dubai Heat Shift: front end.
 * Everything shown here was precomputed by the Python pipeline; this file only
 * loads the files in layers/ and draws them with Leaflet.
 */
(async function () {
  "use strict";
  const $ = (s) => document.querySelector(s);

  // ---------- 1. Load the precomputed files ----------------------------------
  // Bump DATA_VERSION whenever the files in layers/ are regenerated, so browsers
  // never mix an old cached file with new ones.
  const DATA_VERSION = 3;
  const get = (f) => fetch(`layers/${f}?v=${DATA_VERSION}`).then((r) => {
    if (!r.ok) throw new Error(f + ": " + r.status);
    return f.endsWith(".bin") ? r.arrayBuffer() : r.json();
  });
  const [bounds, legend, stats, readMeta, readBuf, clusters] = await Promise.all([
    get("bounds.json"), get("legend.json"), get("stats.json"),
    get("readout.json"), get("readout.bin"), get("clusters.geojson"),
  ]);
  const [Y0, Y1] = stats.years;
  const B = bounds.bounds;                       // [[south, west], [north, east]]
  const isNarrow = () => window.innerWidth <= 820;

  // Formatting helpers
  const sign = (v, d = 1) => (v > 0 ? "+" : v < 0 ? "−" : "±") + Math.abs(v).toFixed(d);
  const pct = (v) => (v < 0.1 ? v.toFixed(2) : (Math.round(v * 10) / 10).toFixed(1)) + "%";
  const km2 = (v) => v.toFixed(v < 1 ? 2 : 1) + " km²";
  const placeLabel = (c) => c.name ? c.name : `${c.lat.toFixed(3)}°N, ${c.lon.toFixed(3)}°E`;

  // ---------- 2. Map and basemaps -------------------------------------------
  const map = L.map("map", { zoomControl: true, minZoom: 10, maxZoom: 18 })
    .fitBounds(B, { padding: [10, 10] });
  map.setMaxBounds(L.latLngBounds(B).pad(0.6));
  for (const [name, z] of [["left", 410], ["right", 410], ["single", 410], ["outlines", 450], ["labels", 460]]) {
    map.createPane(name).style.zIndex = z;
  }
  map.getPane("labels").style.pointerEvents = "none";

  const esriAttr = 'Imagery © <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics, GIS User Community';
  const grayAttr = 'Basemap © <a href="https://www.esri.com/">Esri</a>, HERE, Garmin, © OpenStreetMap contributors, GIS User Community';
  const esri = (path, opts) => L.tileLayer(`https://server.arcgisonline.com/ArcGIS/rest/services/${path}/MapServer/tile/{z}/{y}/{x}`, opts);
  const basemaps = {
    imagery: [esri("World_Imagery", { maxZoom: 18, attribution: esriAttr }),
              esri("Reference/World_Boundaries_and_Places", { maxZoom: 18, pane: "labels", opacity: 0.9 })],
    // Esri Light Gray Canvas: no API key needed (CARTO now requires one).
    light: [esri("Canvas/World_Light_Gray_Base", { maxZoom: 18, maxNativeZoom: 16, attribution: grayAttr }),
            esri("Canvas/World_Light_Gray_Reference", { maxZoom: 18, maxNativeZoom: 16, pane: "labels" })],
    none: [],
  };
  let basemap = "imagery";
  basemaps.imagery.forEach((l) => l.addTo(map));
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  map.attributionControl.addAttribution("Landsat: USGS/NASA · JRC GSW");

  // "Reset view" button under the zoom buttons
  const Home = L.Control.extend({
    onAdd() {
      const d = L.DomUtil.create("div", "leaflet-bar home-btn");
      d.innerHTML = '<a href="#" role="button" title="Reset view" aria-label="Reset view">⌂</a>';
      L.DomEvent.on(d, "click", (e) => { L.DomEvent.preventDefault(e); L.DomEvent.stopPropagation(e); map.flyToBounds(B, { padding: [10, 10], duration: 0.8 }); });
      return d;
    },
  });
  new Home({ position: "topleft" }).addTo(map);

  // ---------- 3. Overlays (PNG images stretched over the bounds) -------------
  const img = (file, pane) => L.imageOverlay(`layers/${file}?v=${DATA_VERSION}`, B, { pane, opacity: 0.8, interactive: false });
  const CLASSES = [
    { code: 1, key: "emerging", label: "Emerging hotspot", short: "Emerging", color: "#e31a1c",
      text: `Became significantly hotter than its surroundings between ${Y0} and ${Y1}.` },
    { code: 2, key: "persistent", label: "Persistent hotspot", short: "Persistent", color: "#f08c00",
      text: `Significantly hotter than its surroundings in both ${Y0} and ${Y1}.` },
    { code: 3, key: "dissipating", label: "Dissipating hotspot", short: "Dissipating", color: "#2166ac",
      text: `Significantly hotter than its surroundings in ${Y0}, but no longer in ${Y1}.` },
  ];
  const classLayers = Object.fromEntries(CLASSES.map((c) => [c.key, img(`hotspot_${c.key}.png`, "single")]));
  const classOn = { emerging: true, persistent: true, dissipating: true };

  const views = {
    swipe:   { label: `Compare ${Y0} | ${Y1} (swipe)`, group: "Temperature", legend: "lst",
               layers: [img(`lst_${Y0}.png`, "left"), img(`lst_${Y1}.png`, "right")],
               desc: `Summer-morning ground temperature: ${Y0} left, ${Y1} right. Drag the handle to compare.` },
    lst0:    { label: `Surface temperature ${Y0}`, group: "Temperature", legend: "lst",
               layers: [img(`lst_${Y0}.png`, "single")],
               desc: `Median ground temperature, June–September ${Y0}, about 10:45 am.` },
    lst1:    { label: `Surface temperature ${Y1}`, group: "Temperature", legend: "lst",
               layers: [img(`lst_${Y1}.png`, "single")],
               desc: `Median ground temperature, June–September ${Y1}, about 10:45 am.` },
    hotspot: { label: "Hotspot change", group: `Change ${Y0} → ${Y1}`, legend: "hotspot",
               layers: () => CLASSES.filter((c) => classOn[c.key]).map((c) => classLayers[c.key]),
               desc: "Neighbourhoods significantly hotter than the city (Gi*, 95%), and how that changed." },
    dlst:    { label: "Temperature change vs city", group: `Change ${Y0} → ${Y1}`, legend: "dlst",
               layers: [img("dlst.png", "single")],
               desc: "Red warmed more than the city as a whole; blue cooled relative to it." },
    dndvi:   { label: "Vegetation change", group: `Change ${Y0} → ${Y1}`, legend: "dndvi",
               layers: [img("dndvi.png", "single")],
               desc: "Green gained plants (e.g. new parks); brown lost them (e.g. cleared land)." },
  };
  const viewLayers = (v) => (typeof views[v].layers === "function" ? views[v].layers() : views[v].layers);
  const allOverlays = [...Object.values(views).flatMap((o) => (Array.isArray(o.layers) ? o.layers : [])),
                       ...Object.values(classLayers)];
  let view = "swipe";
  let opacity = 0.8;

  // Emerging-cluster outlines (white on imagery, dark on light backgrounds)
  const clusterById = {};
  clusters.features.forEach((f) => { clusterById[f.properties.id] = f.properties; });
  const outlineHalo = L.geoJSON(clusters, { pane: "outlines", interactive: false, style: { fill: false } });
  const outlines = L.geoJSON(clusters, { pane: "outlines", interactive: false, style: { fill: false } });
  const outlineGroup = L.layerGroup([outlineHalo, outlines]);
  function styleOutlines() {
    const dark = basemap === "imagery";
    const k = map.getZoom() >= 13 ? 1 : 0.5;          // thinner when zoomed out
    outlines.setStyle({ color: dark ? "#ffffff" : "#1b2129", weight: 2.2 * k, opacity: 1 });
    outlineHalo.setStyle({ color: dark ? "#1b2129" : "#ffffff", weight: 4.5 * k, opacity: dark ? 0.6 : 0.9 });
  }
  styleOutlines();
  map.on("zoomend", styleOutlines);

  // ---------- 4. Swipe (custom: clips the two panes at the divider) ---------
  // A pane is a <div> inside the map; CSS `clip` hides everything outside a
  // rectangle. The 2019 pane shows only left of the divider, 2025 only right.
  const swipeEl = $("#swipe");
  let ratio = 0.5;
  function updateClip() {
    const Lp = map.getPane("left"), Rp = map.getPane("right");
    if (view !== "swipe") { Lp.style.clip = Rp.style.clip = ""; return; }
    const size = map.getSize();
    const nw = map.containerPointToLayerPoint([0, 0]);
    const se = map.containerPointToLayerPoint(size);
    const x = nw.x + size.x * ratio;
    Lp.style.clip = `rect(${nw.y}px, ${x}px, ${se.y}px, ${nw.x}px)`;
    Rp.style.clip = `rect(${nw.y}px, ${se.x}px, ${se.y}px, ${x}px)`;
    swipeEl.style.left = size.x * ratio + "px";
  }
  map.on("move zoom zoomend resize viewreset", updateClip);
  const handle = $("#swipe-handle");
  L.DomEvent.disableClickPropagation(swipeEl);
  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    map.dragging.disable();
    const move = (ev) => {
      const r = map.getContainer().getBoundingClientRect();
      ratio = Math.min(0.98, Math.max(0.02, (ev.clientX - r.left) / r.width));
      updateClip();
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      map.dragging.enable();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  });
  handle.addEventListener("keydown", (e) => {          // keyboard access
    if (e.key === "ArrowLeft") ratio = Math.max(0.02, ratio - 0.05);
    else if (e.key === "ArrowRight") ratio = Math.min(0.98, ratio + 0.05);
    else return;
    e.preventDefault(); updateClip();
  });

  // ---------- 5. Layers panel (dropdown, filters, switch, segmented buttons) --
  const groups = [...new Set(Object.values(views).map((o) => o.group))];
  const Ctl = L.Control.extend({
    onAdd() {
      const d = L.DomUtil.create("details", "ctl");
      d.open = !isNarrow();
      d.innerHTML = `
        <summary>
          <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5zm-9 9l9 5 9-5M3 16l9 5 9-5" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/></svg>
          Map layers
          <svg class="chev" width="12" height="12" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg>
        </summary>
        <div class="body">
          <div>
            <label class="fl" for="view-select">Map view</label>
            <div class="select-wrap"><select id="view-select">
              ${groups.map((g) => `<optgroup label="${g}">${Object.entries(views).filter(([, o]) => o.group === g)
                .map(([k, o]) => `<option value="${k}">${o.label}</option>`).join("")}</optgroup>`).join("")}
            </select></div>
            <p class="view-desc" id="view-desc"></p>
          </div>
          <div id="class-filter" hidden>
            <div class="fl"><span>Show classes</span><span>% of land</span></div>
            <div class="filters">
              ${CLASSES.map((c) => `<label class="filter" data-k="${c.key}">
                <input type="checkbox" data-class="${c.key}" checked>
                <span class="sw" style="background:${c.color}"></span>
                <span>${c.short}</span><span class="pc">${pct(stats.hot_pct[c.key])}</span></label>`).join("")}
            </div>
          </div>
          <label class="switch"><input type="checkbox" id="outl"><span class="track"></span>Outline new-hotspot clusters</label>
          <div>
            <div class="fl">Basemap</div>
            <div class="seg" role="group" aria-label="Basemap">
              <button type="button" data-bm="imagery" aria-pressed="true">Imagery</button>
              <button type="button" data-bm="light" aria-pressed="false">Light</button>
              <button type="button" data-bm="none" aria-pressed="false">None</button>
            </div>
          </div>
          <div>
            <label class="fl" for="op"><span>Layer opacity</span><span id="opv">80%</span></label>
            <input type="range" id="op" min="0" max="100" value="80">
          </div>
        </div>`;
      L.DomEvent.disableClickPropagation(d);
      L.DomEvent.disableScrollPropagation(d);
      return d;
    },
  });
  new Ctl({ position: "topright" }).addTo(map);

  const viewSelect = $("#view-select");
  viewSelect.addEventListener("change", () => setView(viewSelect.value));
  document.querySelectorAll("[data-class]").forEach((cb) => cb.addEventListener("change", () => {
    classOn[cb.dataset.class] = cb.checked;
    cb.closest(".filter").classList.toggle("off", !cb.checked);
    if (view === "hotspot") setView("hotspot");
  }));
  const outlToggle = $("#outl");
  const setOutlines = (on) => { outlToggle.checked = on; on ? outlineGroup.addTo(map) : map.removeLayer(outlineGroup); };
  outlToggle.addEventListener("change", () => setOutlines(outlToggle.checked));
  function setBasemap(b) {
    if (!basemaps[b]) return;
    Object.values(basemaps).flat().forEach((l) => map.removeLayer(l));
    basemap = b;
    basemaps[b].forEach((l) => l.addTo(map));
    document.querySelectorAll("[data-bm]").forEach((x) => x.setAttribute("aria-pressed", x.dataset.bm === b));
    styleOutlines();
  }
  document.querySelectorAll("[data-bm]").forEach((btn) => btn.addEventListener("click", () => setBasemap(btn.dataset.bm)));
  $("#op").addEventListener("input", (e) => {
    opacity = e.target.value / 100;
    $("#opv").textContent = e.target.value + "%";
    viewLayers(view).forEach((l) => l.setOpacity(opacity));
  });

  function setView(v) {
    allOverlays.forEach((l) => map.removeLayer(l));
    view = v;
    viewSelect.value = v;
    $("#view-desc").textContent = views[v].desc;
    $("#class-filter").hidden = v !== "hotspot";
    viewLayers(v).forEach((l) => l.setOpacity(opacity).addTo(map));
    swipeEl.hidden = v !== "swipe";
    updateClip();
    renderLegend();
  }

  // ---------- 6. Legend -----------------------------------------------------
  const legendEl = L.DomUtil.create("div", "legend-ctl");
  new (L.Control.extend({ onAdd: () => legendEl }))({ position: "bottomleft" }).addTo(map);
  function renderLegend() {
    const key = views[view].legend, g = legend[key];
    if (key === "hotspot") {
      legendEl.innerHTML = `<div class="t">${g.title}</div>` + CLASSES.map((c) =>
        `<div class="cls ${classOn[c.key] ? "" : "off"}"><span class="sw" style="background:${c.color}"></span>${c.label}</div>`).join("") +
        `<div class="sub">Uncoloured land: not a hotspot in either year. Filter classes in Map layers.</div>`;
      return;
    }
    const grad = `linear-gradient(to right, ${g.stops.join(",")})`;
    const mid = (g.min + g.max) / 2;
    const d = key === "dndvi" ? 2 : 1;
    const f = (v) => (key === "lst" ? v.toFixed(d) : sign(v, d));
    const ends = { lst: ["cooler", "hotter"], dlst: ["cooled vs city", "warmed vs city"], dndvi: ["less green", "greener"] }[key];
    const sub = { lst: `Same scale for ${Y0} and ${Y1}; values beyond the ends use the end colours.`,
                  dlst: "Each year compared with its own city median, so weather differences cancel out.",
                  dndvi: "NDVI: a satellite index of green vegetation." }[key];
    legendEl.innerHTML = `<div class="t">${g.title}</div>
      <div class="ramp" style="background:${grad}"></div>
      <div class="ticks"><span>${f(g.min)}</span><span>${f(mid)}</span><span>${f(g.max)}${g.units ? " " + g.units : ""}</span></div>
      <div class="ends"><span>${ends[0]}</span><span>${ends[1]}</span></div>
      <div class="sub">${sub}</div>`;
  }

  // ---------- 7. Value look-up (hover + click) ------------------------------
  // The read-out is a 90 m grid in UTM zone 40N. proj4 converts the lat/lon to
  // UTM metres; the affine transform then gives row and column.
  const data = new Int16Array(readBuf);
  const W = readMeta.width, H = readMeta.height, N = W * H;
  const T = readMeta.transform;                  // [a, b, c, d, e, f]
  const F = Object.fromEntries(readMeta.fields.map((n, i) => [n, i]));
  function cellAt(latlng) {
    const [x, y] = proj4("EPSG:4326", readMeta.proj4, [latlng.lng, latlng.lat]);
    const col = Math.floor((x - T[2]) / T[0]);
    const row = Math.floor((y - T[5]) / T[4]);
    if (col < 0 || row < 0 || col >= W || row >= H) return null;
    const k = row * W + col;
    const v = (n) => { const r = data[F[n] * N + k]; return r === readMeta.nodata ? null : r / readMeta.scales[F[n]]; };
    if (v("lst0") === null) return null;
    const cls = data[F.cls * N + k];
    return { v, hot: cls % 10, cold: Math.floor(cls / 10) };
  }
  const COLD = {
    1: ["Emerging cool spot", "#5aa0c8", `Became significantly cooler than its surroundings by ${Y1}.`],
    2: ["Persistent cool spot", "#5aa0c8", "Significantly cooler than its surroundings in both years."],
    3: ["Fading cool spot", "#9fb7c6", `Significantly cooler than its surroundings in ${Y0}, but no longer in ${Y1}.`],
  };
  function describe(c) {
    const hc = CLASSES.find((x) => x.code === c.hot);
    if (hc) return [hc.label, hc.color, hc.text];
    if (COLD[c.cold]) return COLD[c.cold];
    return ["No significant hotspot", "#9aa4ae", "Not significantly hotter or cooler than its surroundings in either year."];
  }

  // Hover read-out (desktop)
  const hoverEl = $("#hover");
  let raf = null;
  map.on("mousemove", (e) => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = null;
      const c = cellAt(e.latlng);
      if (!c) { hoverEl.innerHTML = '<span class="dim">Water or outside the study area</span>'; return; }
      const [label, color] = describe(c);
      hoverEl.innerHTML = `${Y0} <b>${c.v("lst0").toFixed(1)}°</b> → ${Y1} <b>${c.v("lst1").toFixed(1)}°C</b>
        <span class="dim">·</span> ${sign(c.v("drel"))}° vs city <span class="dim">·</span>
        <span class="dot" style="background:${color}"></span>${label}`;
    });
  });
  map.on("mouseout", () => { hoverEl.innerHTML = ""; });

  // Click pop-up
  function shareUrl(latlng) {
    const p = new URLSearchParams({ view, at: `${latlng.lat.toFixed(5)},${latlng.lng.toFixed(5)}`, z: map.getZoom() });
    if (basemap !== "imagery") p.set("bm", basemap);
    if (outlToggle.checked) p.set("outlines", "1");
    return location.origin + location.pathname + "#" + p.toString();
  }
  function popupHtml(latlng) {
    const c = cellAt(latlng);
    if (!c) return `<div class="pop-empty">No data here: water, or outside the study area.</div>`;
    const v = c.v;
    const [label, color, text] = describe(c);
    const raw = v("lst1") - v("lst0"), rel = v("drel"), dn = v("dndvi");
    const relWord = Math.abs(rel) < 0.5 ? "about the same as the city" : rel > 0 ? "warmed more than the city" : "cooled relative to the city";
    const nWord = Math.abs(dn) < 0.03 ? "little change" : dn > 0 ? "greener" : "less green";
    const clus = v("clus") && clusterById[v("clus")];
    const top = clus && clus.rank ? stats.top_emerging_clusters.find((t) => t.rank === clus.rank) : null;
    return `<div class="pop-head">
        <span class="badge"><span class="dot" style="background:${color}"></span>${label}</span>
        <p>${text}</p></div>
      <div class="pop-body">
        <div class="compare">
          <div><div class="yr">${Y0}</div><div class="big">${v("lst0").toFixed(1)}°</div></div>
          <div class="arrow">→</div>
          <div><div class="yr">${Y1}</div><div class="big">${v("lst1").toFixed(1)}°</div></div>
          <div class="raw">Surface temperature, °C · raw change ${sign(raw)} °C</div>
        </div>
        <dl class="facts">
          <dt>Change vs city</dt><dd>${sign(rel)} °C<small>${relWord}</small></dd>
          <dt>Vegetation (NDVI)</dt><dd>${sign(dn, 2)}<small>${nWord}</small></dd>
          <dt>Hotspot score (z)</dt><dd>${v("z0").toFixed(1)} → ${v("z1").toFixed(1)}<small>hot above +1.96, cool below −1.96</small></dd>
          ${clus ? `<dt>New-hotspot cluster</dt><dd>${top ? "#" + top.rank + " " + placeLabel(top) : "Cluster"}<small>${km2(clus.area_km2)}</small></dd>` : ""}
          <dt>Data</dt><dd>${v("cnt0")} / ${v("cnt1")} clear scenes<small>90 m cell average</small></dd>
        </dl>
        <div class="pop-actions">
          <span class="coords">${latlng.lat.toFixed(4)}°N, ${latlng.lng.toFixed(4)}°E</span>
          <button class="copy-link" type="button" data-url="${shareUrl(latlng)}" title="Copy a link that opens the map here">Copy link</button>
        </div>
      </div>`;
  }
  map.on("click", (e) => {
    L.popup({ maxWidth: 320, autoPanPaddingTopLeft: [20, 20] }).setLatLng(e.latlng).setContent(popupHtml(e.latlng)).openOn(map);
  });
  document.addEventListener("click", async (e) => {
    const b = e.target.closest(".copy-link");
    if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.url); b.textContent = "Copied ✓"; }
    catch { window.prompt("Copy this link:", b.dataset.url); }
  });

  // ---------- 8. Side panel -------------------------------------------------
  const h = stats.hot_pct, cp = stats.cold_pct;
  const tops = stats.top_emerging_clusters;
  const big = tops[0];
  const area = tops.reduce((s, c) => s + c.area_km2, 0);
  const ndviTop = tops.reduce((s, c) => s + c.mean_ndvi_change * c.area_km2, 0) / area;
  const findings = [
    ["#7a8794", `The two summers were similar overall: the typical land surface was <b>${stats.lst_median_c[Y0].toFixed(1)} °C</b> in ${Y0} and <b>${stats.lst_median_c[Y1].toFixed(1)} °C</b> in ${Y1} at about 10:45 am.`],
    ["#e31a1c", `<b>${pct(h.emerging)}</b> of land became a new hotspot and <b>${pct(h.dissipating)}</b> stopped being one. <b>${pct(h.persistent)}</b> was hot in both years, including open desert and industrial land.`],
    ["#f08c00", `The largest new hot zone is <b>${placeLabel(big)}</b>: ${km2(big.area_km2)}, <b>${sign(big.mean_rel_change_c)} °C</b> relative to the city.`],
    ["#1a9850", `Vegetation barely changed inside the five largest new hot zones (NDVI ${sign(ndviTop, 2)}), so lost greenery does not explain them. Finding the surfaces that do is the SAM-Heat question.`],
  ];
  $("#findings").innerHTML = findings.map(([c, t]) => `<li style="--mk:${c}">${t}</li>`).join("");

  $("#cards").innerHTML = `
    <div class="card em"><div class="v">${pct(h.emerging)}</div><div class="k">Emerging</div></div>
    <div class="card pe"><div class="v">${pct(h.persistent)}</div><div class="k">Persistent</div></div>
    <div class="card di"><div class="v">${pct(h.dissipating)}</div><div class="k">Dissipating</div></div>
    <div class="card wide">
      <div><div class="v">${stats.scenes[Y0]} → ${stats.scenes[Y1]}</div><div class="k">Landsat scenes used, ${Y0} → ${Y1}</div></div>
      <div><div class="v">${stats.lst_median_c[Y0].toFixed(1)}° → ${stats.lst_median_c[Y1].toFixed(1)}°</div><div class="k">Median land surface temp.</div></div>
    </div>`;

  const maxP = Math.max(...CLASSES.map((c) => h[c.key]));
  $("#bars").innerHTML = CLASSES.map((c) => `
    <div class="row" role="row" title="${c.label}: ${pct(h[c.key])} of land (${km2(h[c.key] / 100 * stats.land_area_km2)})">
      <span class="lab" role="cell">${c.short}</span>
      <span class="track"><span class="fill" style="width:${(h[c.key] / maxP) * 100}%;background:${c.color}"></span></span>
      <span class="val" role="cell">${pct(h[c.key])}</span></div>`).join("");
  $("#bars-note").textContent =
    `Of ${stats.land_area_km2.toFixed(0)} km² of land in the study box (90 m cells). ` +
    `Hotspots overall: ${pct(stats.hot_pct_by_year[Y0])} of land in ${Y0}, ${pct(stats.hot_pct_by_year[Y1])} in ${Y1}. ` +
    `Cool spots: ${pct(cp.emerging)} emerging, ${pct(cp.persistent)} persistent, ${pct(cp.dissipating)} fading.`;

  const jump = $("#jump");
  tops.forEach((c) => {
    const b = document.createElement("button");
    const outside = c.emirate && c.emirate !== "Dubai";
    b.innerHTML = `<span class="rank">${c.rank}</span>
      <span><span class="name">${placeLabel(c)}</span><br>
        <span class="where ${outside ? "other" : ""}">${c.emirate ? c.emirate + (outside ? " (outside Dubai)" : "") : ""}</span></span>
      <span class="meta">${km2(c.area_km2)}<br><b>${sign(c.mean_rel_change_c)} °C</b></span>`;
    b.title = `Fly to new-hotspot cluster #${c.rank}`;
    b.addEventListener("click", () => {
      setOutlines(true);
      if (view !== "hotspot") setView("hotspot");
      const ll = L.latLng(c.lat, c.lon);
      map.flyTo(ll, 15, { duration: 1.1 });
      map.once("moveend", () => L.popup({ maxWidth: 320 }).setLatLng(ll).setContent(popupHtml(ll)).openOn(map));
      if (isNarrow()) $("#map").scrollIntoView({ behavior: "smooth" });
    });
    jump.appendChild(b);
  });

  const s = stats.sensitivity_l8_only;
  const sharjah = tops.find((c) => c.emirate === "Sharjah");
  $("#method").innerHTML = `
    <p><strong>Data.</strong> All Landsat 8 (${Y0}) and Landsat 8 + 9 (${Y1}) Collection 2 Level 2
    scenes from 1 June to 30 September were cloud-masked (QA_PIXEL fill, dilated cloud, cirrus, cloud,
    shadow; ST_QA uncertainty &gt; 3 K removed), converted to surface temperature and NDVI, and combined into
    a per-pixel <strong>median</strong> for each summer. Water (JRC occurrence &gt; 50%) is masked.
    Every land cell had at least ${stats.clear_obs_per_cell_min[Y0]} clear scenes in ${Y0} and
    ${stats.clear_obs_per_cell_min[Y1]} in ${Y1}.</p>
    <p><strong>Hotspots.</strong> Temperatures were averaged to ${stats.cell_m} m cells. For each year,
    Getis-Ord Gi* compares each ${stats.window_cells}×${stats.window_cells}-cell
    (${stats.window_cells * stats.cell_m} m) neighbourhood with the average of the whole study area:
    z &gt; ${stats.z_threshold} is a hotspot (95% confidence). The implementation matches the
    reference <code>esda</code> library to within ${stats.gi_validation_max_abs_diff.toExponential(0)}.</p>
    <p><strong>Limits.</strong></p>
    <ul>
      <li>Landsat measures surface temperature at about 100 m and delivers it at 30 m; hotspots are computed at ${stats.cell_m} m.</li>
      <li>The satellite passes at about 10:45 am, so these are <strong>morning</strong> hotspots, not afternoon peaks or night-time heat.</li>
      <li>Surface temperature is not air temperature: a hot roof does not mean equally hot air in the street.</li>
      <li>USGS caveat: the emissivity used in the temperature product comes from ASTER (around 2000–2008) and can be wrong where land has since become vegetated (new parks, golf courses). This can affect "dissipating" areas.</li>
      <li>Each year is compared with its own city median, so a hotter or cooler summer overall does not create or remove hotspots. Raw changes are shown in the pop-up for reference.</li>
      <li>${Y1} uses two satellites (${stats.scenes[Y1]} scenes) and ${Y0} one (${stats.scenes[Y0]}).
        ${s ? `Rebuilding ${Y1} from Landsat 8 alone (${s.scenes_l8_only} scenes) gives the same hotspot/not-hotspot answer for ${s.cell_agreement_pct.toFixed(1)}% of cells.` : ""}</li>
      <li>The study box includes open desert in the south-east, which is hot on summer mornings and shows up as a persistent hotspot. Hotspots are relative to this box, not to the whole emirate.</li>
      ${sharjah ? `<li>The box's north-east corner extends into Sharjah: new-hotspot cluster #${sharjah.rank} (${placeLabel(sharjah)}) is in Sharjah, not Dubai.</li>` : ""}
      <li>The 95% threshold is applied cell by cell without correcting for the many tests, and neighbouring cells share data, so treat single cells as indicative and clusters as the signal.</li>
      <li>Not in this demo, and the next steps: night-time heat (ECOSTRESS, ~70 m) and object-level attribution of hotspots to roofs, roads and sand (SAM-Heat).</li>
    </ul>`;

  // ---------- 9. Shareable links: #view=hotspot&at=25.13,55.23&z=15 ---------
  const params = new URLSearchParams(location.hash.slice(1));
  setView(views[params.get("view")] ? params.get("view") : "swipe");
  if (params.get("bm")) setBasemap(params.get("bm"));
  if (params.get("outlines") === "1") setOutlines(true);
  if (params.get("at")) {
    const [la, lo] = params.get("at").split(",").map(Number);
    if (isFinite(la) && isFinite(lo)) {
      const ll = L.latLng(la, lo);
      map.setView(ll, Number(params.get("z")) || 15, { animate: false });
      L.popup({ maxWidth: 320 }).setLatLng(ll).setContent(popupHtml(ll)).openOn(map);
    }
  }
})().catch((err) => {
  console.error(err);
  document.getElementById("map").innerHTML =
    `<p style="padding:20px">Could not load map data (${err.message}). If you opened index.html directly, serve the folder instead: <code>python -m http.server</code>.</p>`;
});
