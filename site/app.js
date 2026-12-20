/*
 * Dubai Heat Shift: front end.
 * Everything shown here was precomputed by the Python pipeline; this file only
 * loads the files in layers/ and draws them with Leaflet.
 */
(async function () {
  "use strict";

  // ---------- 1. Load the precomputed files ----------------------------------
  const get = (f) => fetch("layers/" + f).then((r) => {
    if (!r.ok) throw new Error(f + ": " + r.status);
    return f.endsWith(".bin") ? r.arrayBuffer() : r.json();
  });
  const [bounds, legend, stats, readMeta, readBuf, clusters] = await Promise.all([
    get("bounds.json"), get("legend.json"), get("stats.json"),
    get("readout.json"), get("readout.bin"), get("clusters.geojson"),
  ]);
  const [Y0, Y1] = stats.years;
  const B = bounds.bounds;                       // [[south, west], [north, east]]

  // ---------- 2. Map and basemaps -------------------------------------------
  const map = L.map("map", { zoomControl: true, minZoom: 10, maxZoom: 18 })
    .fitBounds(B, { padding: [10, 10] });
  map.setMaxBounds(L.latLngBounds(B).pad(0.6));

  // Panes control drawing order. "left"/"right" hold the swipe layers,
  // "single" holds the one-layer views, labels sit above everything.
  for (const [name, z] of [["left", 410], ["right", 410], ["single", 410], ["outlines", 450], ["labels", 460]]) {
    map.createPane(name).style.zIndex = z;
  }
  map.getPane("labels").style.pointerEvents = "none";

  const esriAttr = 'Imagery © <a href="https://www.esri.com/">Esri</a>, Maxar, Earthstar Geographics, GIS User Community';
  const grayAttr = 'Basemap © <a href="https://www.esri.com/">Esri</a>, HERE, Garmin, © OpenStreetMap contributors, GIS User Community';
  const basemaps = {
    imagery: [
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 18, attribution: esriAttr }),
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 18, pane: "labels", opacity: 0.9 }),
    ],
    light: [
      // Esri Light Gray Canvas: no API key needed (CARTO now requires one).
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 18, maxNativeZoom: 16, attribution: grayAttr }),
      L.tileLayer("https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}",
        { maxZoom: 18, maxNativeZoom: 16, pane: "labels" }),
    ],
  };
  let basemap = "imagery";
  basemaps[basemap].forEach((l) => l.addTo(map));
  map.attributionControl.setPrefix('<a href="https://leafletjs.com">Leaflet</a>');
  map.attributionControl.addAttribution("Landsat: USGS/NASA · JRC GSW");

  // ---------- 3. Overlays (PNG images stretched over the bounds) -------------
  const img = (file, pane) => L.imageOverlay("layers/" + file, B, { pane, opacity: 0.8, interactive: false });
  const views = {
    swipe:   { label: `Compare ${Y0} | ${Y1} (swipe)`, layers: [img(`lst_${Y0}.png`, "left"), img(`lst_${Y1}.png`, "right")], legend: "lst" },
    lst0:    { label: `Surface temperature ${Y0}`, layers: [img(`lst_${Y0}.png`, "single")], legend: "lst" },
    lst1:    { label: `Surface temperature ${Y1}`, layers: [img(`lst_${Y1}.png`, "single")], legend: "lst" },
    dlst:    { label: "Change in LST (vs city)", layers: [img("dlst.png", "single")], legend: "dlst" },
    hotspot: { label: "Hotspot change", layers: [img("hotspot_change.png", "single")], legend: "hotspot" },
    dndvi:   { label: "Change in vegetation", layers: [img("dndvi.png", "single")], legend: "dndvi" },
  };
  let view = "swipe";
  let opacity = 0.8;

  const clusterById = {};
  clusters.features.forEach((f) => { clusterById[f.properties.id] = f.properties; });
  const outlines = L.geoJSON(clusters, {
    pane: "outlines", interactive: false,
    style: { color: "#ffffff", weight: 2, opacity: 1, fill: false, dashArray: null },
  });
  const outlineHalo = L.geoJSON(clusters, {
    pane: "outlines", interactive: false,
    style: { color: "#1d232b", weight: 4, opacity: 0.6, fill: false },
  });
  const outlineGroup = L.layerGroup([outlineHalo, outlines]);

  // ---------- 4. Swipe (custom: clips the two panes at the divider) ---------
  // A pane is a <div> inside the map; CSS `clip` hides everything outside a
  // rectangle. The 2019 pane shows only left of the divider, 2025 only right.
  const swipeEl = document.getElementById("swipe");
  const tags = [document.getElementById("tag-left"), document.getElementById("tag-right")];
  let ratio = 0.5;
  function updateClip() {
    const L_ = map.getPane("left"), R_ = map.getPane("right");
    if (view !== "swipe") { L_.style.clip = R_.style.clip = ""; return; }
    const size = map.getSize();
    const nw = map.containerPointToLayerPoint([0, 0]);
    const se = map.containerPointToLayerPoint(size);
    const x = nw.x + size.x * ratio;
    L_.style.clip = `rect(${nw.y}px, ${x}px, ${se.y}px, ${nw.x}px)`;
    R_.style.clip = `rect(${nw.y}px, ${se.x}px, ${se.y}px, ${x}px)`;
    swipeEl.style.left = size.x * ratio + "px";
  }
  map.on("move zoom zoomend resize viewreset", updateClip);
  const handle = document.getElementById("swipe-handle");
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

  function setView(v) {
    Object.values(views).forEach((o) => o.layers.forEach((l) => map.removeLayer(l)));
    view = v;
    const radio = document.querySelector(`input[name=view][value=${v}]`);
    if (radio) radio.checked = true;
    views[v].layers.forEach((l) => l.setOpacity(opacity).addTo(map));
    const sw = v === "swipe";
    swipeEl.hidden = !sw; tags.forEach((t) => (t.hidden = !sw));
    updateClip();
    renderLegend();
  }

  // ---------- 5. Layer control ----------------------------------------------
  const Ctl = L.Control.extend({
    onAdd() {
      const d = L.DomUtil.create("details", "ctl");
      d.open = window.innerWidth > 820;
      d.innerHTML = `<summary>Layers</summary><div class="body">
        <fieldset><legend>View</legend>
          ${Object.entries(views).map(([k, o]) =>
            `<label><input type="radio" name="view" value="${k}" ${k === view ? "checked" : ""}> ${o.label}</label>`).join("")}
        </fieldset>
        <fieldset><legend>Overlay</legend>
          <label><input type="checkbox" id="outl"> Outline emerging clusters</label>
        </fieldset>
        <fieldset><legend>Basemap</legend>
          <label><input type="radio" name="bm" value="imagery" checked> Satellite imagery (Esri)</label>
          <label><input type="radio" name="bm" value="light"> Light grey streets (Esri)</label>
          <label><input type="radio" name="bm" value="none"> None</label>
        </fieldset>
        <fieldset><legend>Layer opacity <span id="opv">80%</span></legend>
          <input type="range" id="op" min="0" max="100" value="80" aria-label="Layer opacity">
        </fieldset></div>`;
      L.DomEvent.disableClickPropagation(d);
      L.DomEvent.disableScrollPropagation(d);
      d.addEventListener("change", (e) => {
        const t = e.target;
        if (t.name === "view") setView(t.value);
        if (t.name === "bm") {
          Object.values(basemaps).flat().forEach((l) => map.removeLayer(l));
          basemap = t.value;
          if (basemaps[basemap]) basemaps[basemap].forEach((l) => l.addTo(map));
          // White outline on dark imagery, dark outline on light backgrounds.
          const dark = basemap === "imagery";
          outlines.setStyle({ color: dark ? "#ffffff" : "#1d232b", weight: 2.2 });
          outlineHalo.setStyle({ color: dark ? "#1d232b" : "#ffffff", weight: 4.5, opacity: dark ? 0.6 : 0.9 });
        }
        if (t.id === "outl") t.checked ? outlineGroup.addTo(map) : map.removeLayer(outlineGroup);
      });
      d.querySelector("#op").addEventListener("input", (e) => {
        opacity = e.target.value / 100;
        d.querySelector("#opv").textContent = e.target.value + "%";
        views[view].layers.forEach((l) => l.setOpacity(opacity));
      });
      return d;
    },
  });
  const ctl = new Ctl({ position: "topright" }).addTo(map);

  // ---------- 6. Legend -----------------------------------------------------
  const legendEl = L.DomUtil.create("div", "legend-ctl");
  const Leg = L.Control.extend({ onAdd: () => legendEl });
  new Leg({ position: "bottomleft" }).addTo(map);
  const fmt = (v, d = 1) => (v > 0 ? "+" : v < 0 ? "−" : "") + Math.abs(v).toFixed(d);
  function renderLegend() {
    const key = views[view].legend, g = legend[key];
    if (key === "hotspot") {
      legendEl.innerHTML = `<div class="t">${g.title}</div>` + g.classes.map((c) =>
        `<div class="cls"><span class="sw" style="background:${c.color}"></span>${c.label}</div>`).join("") +
        `<div class="sub">Uncoloured land: not a hotspot in either year</div>`;
      return;
    }
    const grad = `linear-gradient(to right, ${g.stops.join(",")})`;
    const mid = (g.min + g.max) / 2;
    const signed = key !== "lst";
    const d = key === "dndvi" ? 2 : 1;
    const f = (v) => (signed ? fmt(v, d) : v.toFixed(d));
    let sub = "";
    if (key === "lst") sub = `Same colour scale for ${Y0} and ${Y1}. Values beyond the ends are shown in the end colours.`;
    if (key === "dlst") sub = "Red: warmed more than the city as a whole. Blue: cooled relative to the city.";
    if (key === "dndvi") sub = "Green: more vegetation in " + Y1 + ". Brown: less.";
    legendEl.innerHTML = `<div class="t">${g.title}</div>
      <div class="ramp" style="background:${grad}"></div>
      <div class="ticks"><span>${f(g.min)}</span><span>${f(mid)}</span><span>${f(g.max)}${g.units ? " " + g.units : ""}</span></div>
      <div class="sub">${sub}</div>`;
  }

  // ---------- 7. Click read-out ---------------------------------------------
  // The read-out is a 90 m grid in UTM zone 40N. proj4 converts the clicked
  // lat/lon to UTM metres; the affine transform then gives row and column.
  const data = new Int16Array(readBuf);
  const W = readMeta.width, H = readMeta.height, N = W * H;
  const T = readMeta.transform;                  // [a, b, c, d, e, f]
  const field = (name) => readMeta.fields.indexOf(name);
  function valueAt(name, k) {
    const v = data[field(name) * N + k];
    return v === readMeta.nodata ? null : v / readMeta.scales[field(name)];
  }
  const HOT_TEXT = {
    1: ["Emerging hotspot", "var(--emerging)", `This area became significantly hotter than its surroundings between ${Y0} and ${Y1}.`],
    2: ["Persistent hotspot", "var(--persistent)", `This area was significantly hotter than its surroundings in both ${Y0} and ${Y1}.`],
    3: ["Dissipating hotspot", "var(--dissipating)", `This area was significantly hotter than its surroundings in ${Y0}, but no longer in ${Y1}.`],
  };
  const COLD_TEXT = {
    1: ["Emerging cool spot", `This area became significantly cooler than its surroundings by ${Y1}.`],
    2: ["Persistent cool spot", `This area was significantly cooler than its surroundings in both years.`],
    3: ["Fading cool spot", `This area was significantly cooler than its surroundings in ${Y0}, but no longer in ${Y1}.`],
  };
  map.on("click", (e) => {
    const [x, y] = proj4("EPSG:4326", readMeta.proj4, [e.latlng.lng, e.latlng.lat]);
    const col = Math.floor((x - T[2]) / T[0]);
    const row = Math.floor((y - T[5]) / T[4]);
    let html;
    if (col < 0 || row < 0 || col >= W || row >= H || valueAt("lst0", row * W + col) === null) {
      html = `<div class="pop"><div class="expl">No data here (water, or outside the study area).</div></div>`;
    } else {
      const k = row * W + col;
      const v = (n) => valueAt(n, k);
      const cls = data[field("cls") * N + k];
      const hot = cls % 10, cold = Math.floor(cls / 10);
      let head;
      if (HOT_TEXT[hot]) {
        const [t, col_, ex] = HOT_TEXT[hot];
        head = `<div class="cls-line"><span class="dot" style="background:${col_}"></span>${t}</div><div class="expl">${ex}</div>`;
      } else if (COLD_TEXT[cold]) {
        const [t, ex] = COLD_TEXT[cold];
        head = `<div class="cls-line">${t}</div><div class="expl">${ex}</div>`;
      } else {
        head = `<div class="cls-line">No significant hotspot</div><div class="expl">Not significantly hotter or cooler than its surroundings in either year.</div>`;
      }
      const raw = v("lst1") - v("lst0"), rel = v("drel"), dn = v("dndvi");
      const relWord = Math.abs(rel) < 0.5 ? "about the same as the city" : rel > 0 ? "warmer than the city trend" : "cooler than the city trend";
      const nWord = Math.abs(dn) < 0.03 ? "little change" : dn > 0 ? "greener" : "less green";
      const clusId = v("clus");
      const clus = clusId && clusterById[clusId];
      html = `<div class="pop">${head}<table>
        <tr><td>Surface temp. ${Y0}</td><td>${v("lst0").toFixed(1)} °C</td></tr>
        <tr><td>Surface temp. ${Y1}</td><td>${v("lst1").toFixed(1)} °C</td></tr>
        <tr><td>Raw change</td><td>${fmt(raw)} °C</td></tr>
        <tr><td>Change vs city median</td><td>${fmt(rel)} °C <span class="muted">(${relWord})</span></td></tr>
        <tr><td>Vegetation (NDVI) change</td><td>${fmt(dn, 2)} <span class="muted">(${nWord})</span></td></tr>
        <tr><td>Gi* z-score ${Y0} → ${Y1}</td><td>${v("z0").toFixed(1)} → ${v("z1").toFixed(1)}</td></tr>
        </table>
        ${clus ? `<div class="muted">Part of emerging cluster${clus.rank ? " #" + clus.rank : ""}, ${clus.area_km2.toFixed(2)} km².</div>` : ""}
        <div class="muted">90 m cell average · clear scenes: ${v("cnt0")} (${Y0}), ${v("cnt1")} (${Y1}).</div></div>`;
    }
    L.popup({ maxWidth: 320 }).setLatLng(e.latlng).setContent(html).openOn(map);
  });

  // ---------- 8. Side panel -------------------------------------------------
  const pct = (v) => (v < 0.1 ? v.toFixed(2) : (Math.round(v * 10) / 10).toFixed(1)) + "%";
  const h = stats.hot_pct, cp = stats.cold_pct;
  document.getElementById("cards").innerHTML = `
    <div class="card"><div class="v">${pct(h.emerging)}</div><div class="k"><span class="dot" style="background:var(--emerging)"></span>Emerging</div></div>
    <div class="card"><div class="v">${pct(h.persistent)}</div><div class="k"><span class="dot" style="background:var(--persistent)"></span>Persistent</div></div>
    <div class="card"><div class="v">${pct(h.dissipating)}</div><div class="k"><span class="dot" style="background:var(--dissipating)"></span>Dissipating</div></div>
    <div class="card wide"><div><div class="v">${stats.scenes[Y0]} / ${stats.scenes[Y1]}</div>
      <div class="k">Landsat scenes, ${Y0} / ${Y1}</div></div>
      <div style="text-align:right"><div class="v">${stats.lst_median_c[Y0].toFixed(1)} / ${stats.lst_median_c[Y1].toFixed(1)}°</div>
      <div class="k" style="justify-content:flex-end">Median land LST, °C</div></div></div>`;

  const rows = [["Emerging", h.emerging, "var(--emerging)"], ["Persistent", h.persistent, "var(--persistent)"],
                ["Dissipating", h.dissipating, "var(--dissipating)"]];
  const maxP = Math.max(...rows.map((r) => r[1]));
  document.getElementById("bars").innerHTML = rows.map(([l, v, c]) => `
    <div class="row" role="row" title="${l} hotspot: ${pct(v)} of land cells (${Math.round(v / 100 * stats.land_area_km2 * 10) / 10} km²)">
      <span class="lab" role="cell">${l}</span>
      <span class="track"><span class="fill" style="width:${(v / maxP) * 100}%;background:${c}"></span></span>
      <span class="val" role="cell">${pct(v)}</span></div>`).join("");
  document.getElementById("cold-note").textContent =
    `Share of ${stats.land_area_km2.toFixed(0)} km² of land in the study box (90 m cells). ` +
    `Hotspot share overall: ${pct(stats.hot_pct_by_year[Y0])} in ${Y0}, ${pct(stats.hot_pct_by_year[Y1])} in ${Y1}. ` +
    `Cool spots: ${pct(cp.emerging)} emerging, ${pct(cp.persistent)} persistent, ${pct(cp.dissipating)} fading.`;

  const jump = document.getElementById("jump");
  stats.top_emerging_clusters.forEach((c) => {
    const b = document.createElement("button");
    b.innerHTML = `<span>#${c.rank} · ${c.lat.toFixed(3)}°N, ${c.lon.toFixed(3)}°E</span>
      <span class="meta">${c.area_km2.toFixed(2)} km² · ${fmt(c.mean_rel_change_c)} °C</span>`;
    b.title = `Emerging cluster #${c.rank}: ${c.area_km2} km², warmed ${fmt(c.mean_rel_change_c)} °C relative to the city`;
    b.addEventListener("click", () => {
      const outl = document.getElementById("outl");
      if (!outl.checked) { outl.checked = true; outlineGroup.addTo(map); }
      if (view === "swipe") setView("hotspot");
      map.flyTo([c.lat, c.lon], 15, { duration: 1.2 });
      if (window.innerWidth <= 820) document.getElementById("map").scrollIntoView({ behavior: "smooth" });
    });
    jump.appendChild(b);
  });

  const s = stats.sensitivity_l8_only;
  document.getElementById("method").innerHTML = `
    <p><strong>What was done.</strong> All Landsat 8 (${Y0}) and Landsat 8 + 9 (${Y1}) Collection 2 Level 2
    scenes from 1 June to 30 September were cloud-masked (QA_PIXEL fill, dilated cloud, cirrus, cloud,
    shadow; ST_QA uncertainty &gt; 3 K removed), converted to surface temperature and NDVI, and combined into
    a per-pixel <strong>median</strong> for each summer. Water (JRC occurrence &gt; 50%) is masked.
    Each pixel had at least ${stats.clear_obs_per_cell_min[Y0]} clear scenes in ${Y0} and
    ${stats.clear_obs_per_cell_min[Y1]} in ${Y1}.</p>
    <p><strong>Hotspots.</strong> Temperatures were averaged to ${stats.cell_m} m cells. For each year,
    the Getis-Ord Gi* statistic compares each ${stats.window_cells}×${stats.window_cells}-cell
    (${stats.window_cells * stats.cell_m} m) neighbourhood with the average of the whole study area:
    z &gt; ${stats.z_threshold} is a hotspot (95% confidence). Our fast implementation matches the
    reference <code>esda</code> library to within ${stats.gi_validation_max_abs_diff.toExponential(0)}.</p>
    <ul>
      <li>Landsat measures surface temperature at about 100 m and delivers it at 30 m; hotspots are computed at ${stats.cell_m} m.</li>
      <li>The satellite passes at about 10:45 am, so these are <strong>morning</strong> hotspots, not afternoon peaks.</li>
      <li>Surface temperature is not air temperature: a hot roof does not mean equally hot air in the street.</li>
      <li>Known USGS caveat: the emissivity used in the temperature product comes from ASTER (around 2000–2008) and can be wrong where land has since become vegetated (new parks, golf courses). This can affect "dissipating" areas.</li>
      <li>Each year is compared with its own city median (an anomaly), so a hotter or cooler summer overall does not create or remove hotspots. Raw changes are shown in the click pop-up for reference.</li>
      <li>${Y1} uses two satellites (${stats.scenes[Y1]} scenes) and ${Y0} one (${stats.scenes[Y0]}).
        ${s ? `Rebuilding ${Y1} from Landsat 8 alone (${s.scenes_l8_only} scenes) gives the same hotspot/not-hotspot answer for ${s.cell_agreement_pct.toFixed(1)}% of cells.` : ""}</li>
      <li>The study box includes open desert in the south-east, which is hot on summer mornings and shows up as a persistent hotspot. Hotspots are relative to this box, not to the whole emirate.</li>
      <li>The 95% threshold is applied cell by cell without correcting for the many tests, and neighbouring cells share data, so treat individual cells as indicative and clusters as the signal.</li>
      <li>Not in this demo, and the next steps: night-time heat (ECOSTRESS, ~70 m) and object-level attribution of hotspots to roofs, roads and sand (SAM-Heat).</li>
    </ul>`;

  // ---------- 9. Shareable links: #view=hotspot&at=25.13,55.23&z=15 ---------
  const params = new URLSearchParams(location.hash.slice(1));
  setView(views[params.get("view")] ? params.get("view") : "swipe");
  const bmRadio = document.querySelector(`input[name=bm][value="${params.get("bm")}"]`);
  if (bmRadio) { bmRadio.checked = true; bmRadio.dispatchEvent(new Event("change", { bubbles: true })); }
  if (params.get("outlines") === "1") { document.getElementById("outl").checked = true; outlineGroup.addTo(map); }
  if (params.get("at")) {
    const [la, lo] = params.get("at").split(",").map(Number);
    if (isFinite(la) && isFinite(lo)) {
      map.setView([la, lo], Number(params.get("z")) || 15, { animate: false });
      map.fire("click", { latlng: L.latLng(la, lo) });
    }
  }
})().catch((err) => {
  console.error(err);
  document.getElementById("map").innerHTML =
    `<p style="padding:20px">Could not load map data (${err.message}). If you opened index.html directly, serve the folder instead: <code>python -m http.server</code>.</p>`;
});
