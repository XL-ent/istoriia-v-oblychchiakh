// Граф історії України — статична D3-візуалізація.
// Читає /data/*.json напряму через fetch (потрібен локальний http-сервер,
// бо file:// блокує fetch у більшості браузерів).

const DATA_DIR = "../data/";

// Кольори достовірності — лише для карток фактів, на графі не використовуються.
const COLORS = {
  green: "#3ecf6a",
  yellow: "#e0b83e",
  red: "#e05a4e",
  none: "#5b6272",
};

// Типи зв'язків, які не малюємо на графі (дані лишаються в edges.json).
// "сучасники" зайві: сучасність і так видно на хронології по лініях життя.
const HIDDEN_EDGE_TYPES = new Set(["сучасники"]);

// Типи зв'язків, підпис яких видно завжди, навіть без фокусу.
const ALWAYS_LABELED_TYPES = new Set(["родина"]);

// Колір ребер на графі: нейтральний, щоб не конкурувати з кольорами доменів.
const EDGE_COLOR = "#8a93a3";
const NO_DOMAIN_COLOR = "#5b6272";

const state = {
  persons: [],
  edges: [],
  epochs: [],
  sources: [],
  sourcesById: new Map(),
  personsById: new Map(),
  domains: [],          // data/domains.json: домени та теги, що до них ведуть
  activeDomains: new Set(),
  events: [],           // data/events.json
  showEvents: true,
  showGroups: true,
  showWorks: false, // значки творів на графі вимкнені за замовчуванням: на головному графі їх стане забагато
  activeEventId: null,  // подія-прожектор: її вплив показано стрілками
  focusId: null,      // людина, на якій зараз фокус (наведення або відкрита картка)
  pinnedFocusId: null, // фокус, закріплений кліком (поки відкрита картка)
  showEdgeLabels: false,
  showLifelines: true,
  showLinks: true,
  expandedHubs: new Set(), // вузли-«хаби», чиї листки (напр. учні) розгорнуті
  magnet: "domain",          // за чим тягнемо людей одне до одного: domain | тип зв'язку | group | off
  expandedGroups: new Set(), // об'єднання, показані повністю (за замовчуванням згорнуті в «+N»)
  sel: null,               // що відкрито в картці: {kind, id} — для запам'ятовування
  layout: "timeline", // "timeline" — вузли по десятиліттях зліва направо; "free" — вільний граф
};

function fieldDisplay(field) {
  if (!field) return null;
  if (field.display) return field.display;
  if (field.value) return field.value;
  return null;
}

function isFieldFilled(field) {
  if (!field) return false;
  return (field.value !== null && field.value !== undefined && field.value !== "") ||
         (field.display !== null && field.display !== undefined && field.display !== "");
}

async function loadData() {
  const [persons, edges, epochs, sources, domains, events, groups, works] = await Promise.all([
    fetch(DATA_DIR + "persons.json", { cache: "no-cache" }).then(r => r.json()),
    fetch(DATA_DIR + "edges.json", { cache: "no-cache" }).then(r => r.json()),
    fetch(DATA_DIR + "epochs.json", { cache: "no-cache" }).then(r => r.json()),
    fetch(DATA_DIR + "sources.json", { cache: "no-cache" }).then(r => r.json()),
    fetch(DATA_DIR + "domains.json", { cache: "no-cache" }).then(r => r.json()),
    // події необов'язкові: якщо файлу немає, граф працює без них
    fetch(DATA_DIR + "events.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : []).catch(() => []),
    // об'єднання (братства, товариства, партії) — теж необов'язкові
    fetch(DATA_DIR + "groups.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : []).catch(() => []),
    // твори (поеми, романи, статті, журнали) — теж необов'язкові
    fetch(DATA_DIR + "works.json", { cache: "no-cache" }).then(r => r.ok ? r.json() : []).catch(() => []),
  ]);
  state.works = works;
  state.events = events;
  state.groups = groups;
  state.domains = domains;
  // домени людини виводяться з її тегів (persons.json не змінюється)
  const domainByTag = new Map();
  domains.forEach(d => d.tags.forEach(t => domainByTag.set(t, d.id)));
  persons.forEach(p => {
    const ids = new Set();
    (p.tags || []).forEach(t => { if (domainByTag.has(t)) ids.add(domainByTag.get(t)); });
    // порядок — як у domains.json, щоб сектори в кружках ішли однаково
    p.domains = domains.map(d => d.id).filter(id => ids.has(id));
    // головний домен — той, до якого веде найбільше тегів (нічия — за порядком domains.json)
    const cnt = new Map();
    (p.tags || []).forEach(t => { const d = domainByTag.get(t); if (d) cnt.set(d, (cnt.get(d) || 0) + 1); });
    p.primaryDomain = p.domains.reduce((best, id) => (cnt.get(id) > (cnt.get(best) || 0) ? id : best), p.domains[0] || null);
    const unmapped = (p.tags || []).filter(t => !domainByTag.has(t));
    if (unmapped.length) console.warn(`Теги без домену (${p.id}):`, unmapped.join(", "));
  });
  state.persons = persons;
  state.edges = edges.filter(e => !HIDDEN_EDGE_TYPES.has(e.type));
  state.epochs = epochs;
  state.sources = sources;
  state.sourcesById = new Map(sources.map(s => [s.id, s]));
  state.personsById = new Map(persons.map(p => [p.id, p]));
}

// Кнопки доменів у лівій панелі. Увімкнений домен приглушує всіх, хто до нього не належить.
// Кілька увімкнених доменів — показуємо тих, хто належить хоча б до одного.
function buildFilters() {
  const box = document.getElementById("domain-filters");
  const used = new Set([...state.persons.flatMap(p => p.domains), ...state.events.flatMap(e => e.domains || [])]);
  state.domains.forEach(dom => {
    const chip = document.createElement("button");
    chip.className = "chip domain-chip";
    chip.style.setProperty("--domain-color", dom.color);
    chip.innerHTML = `<span class="swatch"></span>${dom.name}`;
    if (!used.has(dom.id)) chip.classList.add("unused");
    chip.addEventListener("click", () => {
      if (state.activeDomains.has(dom.id)) state.activeDomains.delete(dom.id);
      else state.activeDomains.add(dom.id);
      chip.classList.toggle("active", state.activeDomains.has(dom.id));
      applyFilters();
    });
    box.appendChild(chip);
  });
}

let simulation, svg, g, linkSel, linkGroupSel, linkLabelSel, nodeSel;
let groupLayer, worksLayer, workLinkLayer;
let timelineLayer, headerLayer, impactLayer, lifelineSel, timeScale, zoomBehavior;

// Смисловий зум: колесо миші розсуває ВІДСТАНІ між людьми, а кружки й текст
// лишаються того ж розміру. Позиції в симуляції — "світові" координати,
// на екран вони переводяться через поточну трансформацію зуму.
let zt = d3.zoomIdentity;
const X = x => zt.applyX(x);
const Y = y => zt.applyY(y);
const width = () => document.getElementById("graph-wrap").clientWidth;
const height = () => document.getElementById("graph-wrap").clientHeight;

const domainById = id => state.domains.find(d => d.id === id);

function edgeColor() {
  return EDGE_COLOR;
}

function personMatchesFilters(p) {
  if (state.activeDomains.size === 0) return true;
  return p.domains.some(id => state.activeDomains.has(id));
}

// Невідповідні фільтру люди не зникають, а сіріють (як при фокусі).
function applyFilters() {
  const inIds = new Set(state.persons.filter(personMatchesFilters).map(p => p.id));
  const on = state.activeDomains.size > 0;
  nodeSel.classed("filtered-out", d => on && !inIds.has(d.id));
  lifelineSel.classed("filtered-out", d => on && !inIds.has(d.id));
  linkGroupSel.classed("filtered-out", d =>
    on && !(inIds.has(endpointId(d.source)) && inIds.has(endpointId(d.target))));
  drawTimelineAxis(); // прапорці подій теж зважають на домени
}

function eventMatchesFilters(ev) {
  if (state.activeDomains.size === 0) return true;
  return (ev.domains || []).some(id => state.activeDomains.has(id));
}

function initGraph() {
  svg = d3.select("#graph")
    .attr("width", width())
    .attr("height", height());

  // наконечник стрілки для спрямованих зв'язків (directed: true)
  const defs = svg.append("defs");
  [["edge", EDGE_COLOR]].forEach(([key, color]) => {
    defs.append("marker")
      .attr("id", "arrow-" + key)
      .attr("viewBox", "0 -4 8 8")
      .attr("refX", 22) // 8 (довжина стрілки) + 14 (радіус вузла): вістря на краю кола
      .attr("refY", 0)
      .attr("markerUnits", "userSpaceOnUse")
      .attr("markerWidth", 8)
      .attr("markerHeight", 8)
      .attr("orient", "auto")
      .append("path")
      .attr("d", "M0,-4L8,0L0,4")
      .attr("fill", color);
  });

  g = svg.append("g");
  timelineLayer = g.append("g").attr("class", "timeline-layer");

  zoomBehavior = d3.zoom().scaleExtent([0.3, 10])
    // удвічі повільніше за стандарт, щоб розсувати плавно
    .wheelDelta(e => -e.deltaY * (e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.001)).on("zoom", (event) => {
    const kChanged = Math.abs(event.transform.k - zt.k) > 1e-3;
    zt = event.transform;
    render();
    drawTimelineAxis();
    // зіткнення рахуються в пікселях екрана, тож після зміни масштабу розкладку треба підправити.
    // Робимо це один раз, коли зум зупинився, і м'яко — інакше вузли «стрибають» під час прокручування.
    if (kChanged && simulation) {
      clearTimeout(zoomSettleTimer);
      zoomSettleTimer = setTimeout(settleAfterZoom, 250);
    }
    saveViewSoon();
  });
  svg.call(zoomBehavior).on("dblclick.zoom", null);
  // клік у порожнє місце скидає вибір (після перетягування фону d3.zoom клік не генерує)
  svg.on("click", clearSelection);

  const nodes = state.persons.map(p => ({ ...p }));
  const nodeIds = new Set(nodes.map(n => n.id));
  const links = state.edges
    .filter(e => nodeIds.has(e.from) && nodeIds.has(e.to))
    .map(e => ({ ...e, source: e.from, target: e.to }));

  simulation = d3.forceSimulation(nodes)
    .force("link", d3.forceLink(links).id(d => d.id).distance(130).strength(0.4))
    .force("charge", d3.forceManyBody().strength(-220))
    .force("center", d3.forceCenter(width() / 2, height() / 2))
    .force("collide", labelCollide());

  computeCollapsible(nodes, links);
  applyLayout(nodes);

  // об'єднання: напівпрозорий контур навколо учасників — під зв'язками й вузлами
  groupLayer = g.append("g").attr("class", "groups");
  const groupSel = groupLayer.selectAll("g.group")
    .data(state.groups || [])
    .join("g")
    .attr("class", "group")
    .style("--group-color", d => groupColor(d))
    .on("click", (event, d) => { event.stopPropagation(); selectGroup(d); });
  groupSel.append("path").attr("class", "group-hull");
  groupSel.append("text").attr("class", "group-label");

  const linkGroup = g.append("g")
    .attr("class", "links")
    .selectAll("g")
    .data(links)
    .join("g")
    .attr("class", "link-group")
    .style("cursor", "pointer")
    .on("click", (event, d) => { event.stopPropagation(); selectEdge(d); });

  // тонка видима лінія
  linkGroup.append("line")
    .attr("class", "link")
    .attr("stroke", d => edgeColor(d))
    .attr("stroke-width", 1.5)
    .attr("marker-end", d => d.directed ? "url(#arrow-edge)" : null);

  // невидима широка лінія поверх - зручніша ціль для кліку мишкою
  linkGroup.append("line")
    .attr("class", "link-hitarea")
    .attr("stroke", "transparent")
    .attr("stroke-width", 14);

  // підпис типу зв'язку посередині ребра (родина, конфлікт, співпраця...)
  linkGroup.append("text")
    .attr("class", d => "link-label" + (ALWAYS_LABELED_TYPES.has(d.type) ? " always" : ""))
    .attr("text-anchor", "middle")
    .attr("dy", -4)
    .text(d => (d.type || "").replace(/_/g, " "));

  linkSel = linkGroup.selectAll("line");
  linkLabelSel = linkGroup.selectAll("text.link-label");
  linkGroupSel = linkGroup;

  // лінія життя (народження → смерть) під вузлом, видно лише в режимі хронології
  lifelineSel = g.append("g")
    .attr("class", "lifelines")
    .selectAll("line")
    .data(nodes)
    .join("line")
    .attr("class", "lifeline");

  // твори: позначки на лінії життя автора в рік твору (лише в хронології)
  workLinkLayer = g.append("g").attr("class", "work-links");
  const workMarks = [];
  (state.works || []).forEach(w => (w.authors || []).forEach((a, i) => {
    if (state.personsById.has(a.person)) workMarks.push({ work: w, person: a.person, primary: i === 0 });
  }));
  worksLayer = g.append("g").attr("class", "works");
  const wm = worksLayer.selectAll("g.work")
    .data(workMarks)
    .join("g")
    .attr("class", "work")
    .on("click", (event, d) => { event.stopPropagation(); selectWork(d.work); });
  wm.append("title").text(d => `${fieldDisplay(d.work.title)}, ${fieldDisplay(d.work.year)}`);
  wm.append("rect").attr("x", -5).attr("y", -6).attr("width", 10).attr("height", 12).attr("rx", 1.5);
  wm.append("line").attr("x1", -2).attr("x2", 3).attr("y1", -2).attr("y2", -2);
  wm.append("line").attr("x1", -2).attr("x2", 3).attr("y1", 1).attr("y2", 1);
  wm.append("text").attr("class", "work-label").attr("transform", "translate(3,-9) rotate(-55)")
    .text(d => fieldDisplay(d.work.title));

  const nodeGroup = g.append("g")
    .attr("class", "nodes")
    .selectAll("g")
    .data(nodes)
    .join("g")
    .attr("class", "node")
    .call(drag(simulation))
    .on("click", (event, d) => { event.stopPropagation(); selectPerson(d); })
    .on("mouseenter", (event, d) => setFocus(d.id))
    .on("mouseleave", () => setFocus(state.pinnedFocusId));

  nodeGroup.append("title").text(d => fieldDisplay(d.name) || d.id);

  // кружок із секторів: по сектору на кожен домен людини
  const arc = d3.arc().innerRadius(0).outerRadius(14);
  nodeGroup.append("circle")
    .attr("r", 14)
    .attr("fill", d => d.domains.length ? domainById(d.domains[0]).color : NO_DOMAIN_COLOR);
  nodeGroup.filter(d => d.domains.length > 1)
    .append("g").attr("class", "node-pie")
    .selectAll("path")
    .data(d => d3.pie().value(1).sort(null)(d.domains))
    .join("path")
    .attr("d", arc)
    .attr("fill", sl => domainById(sl.data).color);

  // ім'я в кілька рядків; уточнення в дужках (справжнє ім'я тощо) — у підказці та картці
  nodeGroup.append("text")
    .attr("text-anchor", "middle")
    .selectAll("tspan")
    .data(d => nameLines(fieldDisplay(d.name) || d.id))
    .join("tspan")
    .attr("x", 0)
    .attr("y", (line, i) => 27 + i * 11)
    .text(line => line);

  // «+N»: згорнуті листки хаба (напр. учні); клік розгортає / згортає
  const badge = nodeGroup.filter(d => d.leafIds && d.leafIds.length)
    .append("g").attr("class", "collapse-badge")
    .attr("transform", "translate(15,-15)")
    .on("click", (event, d) => { event.stopPropagation(); toggleHub(d.id); });
  badge.append("rect").attr("x", -12).attr("y", -9).attr("width", 24).attr("height", 18).attr("rx", 9);
  badge.append("text").attr("text-anchor", "middle").attr("dy", "0.35em");
  badge.append("title");

  // об'єднання, згорнуте в цю людину: пунктирне кільце + значок «+N» ліворуч угорі
  nodeGroup.filter(d => d.repGroups).each(function (d) {
    d.repGroups.forEach((gid, i) => {
      const gr = state.groups.find(x => x.id === gid);
      const sel = d3.select(this);
      sel.insert("circle", "circle").attr("class", "group-ring").attr("r", 19 + i * 4).datum(gr)
        .style("--group-color", groupColor(gr));
      const b = sel.append("g").attr("class", "group-badge").datum(gr)
        .style("--group-color", groupColor(gr))
        .attr("transform", `translate(-16,${-15 - i * 20})`)
        .on("click", (event, gr) => { event.stopPropagation(); toggleGroup(gr.id); });
      b.append("rect").attr("x", -12).attr("y", -9).attr("width", 24).attr("height", 18).attr("rx", 4);
      b.append("text").attr("text-anchor", "middle").attr("dy", "0.35em");
      b.append("title");
    });
  });

  nodeSel = nodeGroup;
  applyEdgeLabelMode();
  applyCollapse();

  // шапка хронології (роки й епохи) — поверх графа, завжди вгорі екрана
  // стрілки впливу подій — над графом, під шапкою
  impactLayer = svg.append("g").attr("class", "impacts");
  defs.append("marker")
    .attr("id", "arrow-impact")
    .attr("viewBox", "0 -4 8 8").attr("refX", 22).attr("refY", 0)
    .attr("markerUnits", "userSpaceOnUse").attr("markerWidth", 9).attr("markerHeight", 9)
    .attr("orient", "auto")
    .append("path").attr("d", "M0,-4L8,0L0,4").attr("fill", "#e6e9ef");
  headerLayer = svg.append("g").attr("class", "timeline-header");

  simulation.on("tick", render);
  drawTimelineAxis();

  window.addEventListener("resize", () => {
    svg.attr("width", width()).attr("height", height());
    simulation.force("center", d3.forceCenter(width() / 2, height() / 2));
    applyLayout(simulation.nodes());
    simulation.alpha(0.3).restart();
  });
}

// ---------------------------------------------------------------------------
// Хронологія: вузли розкладаються по десятиліттях зліва направо.
// Позиція людини = середина життя (між народженням і смертю).
// Довгі порожні проміжки (3+ десятиліття без жодної людини) стискаються
// в одну вузьку колонку "…", щоб XV і XIX століття не розділяли метри пустоти.
// ---------------------------------------------------------------------------

const DECADE_PX_MIN = 40;   // мінімальна ширина одного десятиліття, px
const GAP_PX = 36;          // ширина стиснутого порожнього проміжку
const GAP_MIN_DECADES = 3;  // з якої довжини порожнечу стискати
const TIMELINE_MARGIN = 60;
const UNDATED_PX = 70;
const TIMELINE_TOP = 150;   // нижче підписів десятиліть і смуг епох      // колонка "без дати" ліворуч

// "1873-03-31" -> 1873, "0882" -> 882, "1860s" -> 1860, "-0500" -> -500
function parseYear(field) {
  if (!field) return null;
  const raw = field.value != null ? String(field.value) : "";
  const m = raw.match(/^\s*(-?\d{1,4})/);
  return m ? parseInt(m[1], 10) : null;
}

const decadeOf = y => Math.floor(y / 10) * 10;

// Роки життя й опорний рік (куди ставимо вузол на шкалі).
function personYears(p) {
  const born = parseYear(p.born);
  const died = parseYear(p.died);
  let anchor = null;
  if (born != null && died != null) anchor = (born + died) / 2;
  else if (born != null) anchor = born + 30;
  else if (died != null) anchor = died - 25;
  else {
    // немає дат — беремо середину першої епохи персони, якщо вона відома
    const ep = state.epochs.find(e => (p.epochs || []).includes(e.id));
    const f = ep && parseYear(ep.from), t = ep && parseYear(ep.to);
    if (f != null && t != null) anchor = (f + t) / 2;
  }
  return { born, died, anchor };
}

// Будує шкалу: список колонок (десятиліття або стиснутий проміжок) + функцію year -> x.
function buildTimeScale(nodes) {
  const used = new Set();
  nodes.forEach(n => {
    const { born, died, anchor } = n.years;
    if (anchor == null) return;
    const from = decadeOf(born != null ? born : anchor);
    const to = decadeOf(died != null ? died : anchor);
    for (let d = from; d <= to; d += 10) used.add(d);
  });
  const hasUndated = nodes.some(n => n.years.anchor == null);
  if (used.size === 0) return null;

  const sorted = [...used].sort((a, b) => a - b);
  const min = sorted[0], max = sorted[sorted.length - 1];

  // колонки: підряд ідучі десятиліття; дірки 3+ -> одна колонка-проміжок
  const slots = [];
  for (let d = min; d <= max; d += 10) {
    if (used.has(d)) { slots.push({ kind: "decade", from: d, to: d + 10 }); continue; }
    let end = d;
    while (end + 10 <= max && !used.has(end + 10)) end += 10;
    const len = (end - d) / 10 + 1;
    if (len >= GAP_MIN_DECADES) slots.push({ kind: "gap", from: d, to: end + 10 });
    else for (let k = d; k <= end; k += 10) slots.push({ kind: "decade", from: k, to: k + 10 });
    d = end;
  }

  const left = TIMELINE_MARGIN + (hasUndated ? UNDATED_PX : 0);
  const decadeCount = slots.filter(s => s.kind === "decade").length;
  const gapCount = slots.length - decadeCount;
  const avail = width() - left - TIMELINE_MARGIN - gapCount * GAP_PX;
  const decadePx = Math.max(DECADE_PX_MIN, avail / Math.max(1, decadeCount));

  let x = left;
  slots.forEach(s => {
    s.x0 = x;
    x += s.kind === "gap" ? GAP_PX : decadePx;
    s.x1 = x;
  });

  function toX(year) {
    if (year <= min) return slots[0].x0;
    for (const s of slots) {
      if (year < s.to) return s.x0 + (year - s.from) / (s.to - s.from) * (s.x1 - s.x0);
    }
    return slots[slots.length - 1].x1;
  }

  return { slots, toX, left, right: x, hasUndated, undatedX: TIMELINE_MARGIN + UNDATED_PX / 2, min, max: max + 10 };
}

let zoomSettleTimer = null;
let zoomSettleRestore = null;

// Після зуму розсуваємо лише ті підписи, що наклались: решту сил (магніт, зв'язки,
// відштовхування) на хвилинку вимикаємо — інакше вся розкладка «перетікає» на сотні пікселів.
function settleAfterZoom() {
  if (!simulation) return;
  if (simulation.alpha() > 0.1) return; // розкладка й так ще рухається
  if (!zoomSettleRestore) {
    const saved = {};
    ["y", "link", "charge", "groupPull"].forEach(f => { saved[f] = simulation.force(f); simulation.force(f, null); });
    zoomSettleRestore = () => {
      Object.entries(saved).forEach(([f, v]) => simulation.force(f, v));
      zoomSettleRestore = null;
    };
    simulation.on("end.zoomSettle", () => { simulation.on("end.zoomSettle", null); if (zoomSettleRestore) zoomSettleRestore(); });
  }
  simulation.alpha(0.12).restart();
}
function restoreForces() { if (zoomSettleRestore) { simulation.on("end.zoomSettle", null); zoomSettleRestore(); } }

// М'яке тяжіння: люди з однаковим головним доменом тягнуться до «своєї» висоти.
// Це не смуги: сила слабка, зіткнення й зв'язки сильніші, тож люди лише сортуються поруч.
const DOMAIN_GAP = 70; // відстань між «висотами» сусідніх доменів, у світових px
function domainAnchorY(n) {
  const order = state.domains.map(d => d.id);
  const i = n.primaryDomain ? order.indexOf(n.primaryDomain) : -1;
  const mid = Math.max(height() / 2, TIMELINE_TOP + (order.length / 2) * DOMAIN_GAP);
  if (i < 0) return mid;
  return mid + (i - (order.length - 1) / 2) * DOMAIN_GAP;
}

function isPinned(d) {
  return state.layout === "timeline" && d.timeX != null;
}

function applyLayout(nodes) {
  if (simulation) restoreForces();
  nodes.forEach(n => { if (!n.years) n.years = personYears(n); });

  if (state.layout === "timeline") {
    timeScale = buildTimeScale(nodes);
    nodes.forEach(n => {
      n.timeX = !timeScale ? null
        : n.years.anchor != null ? timeScale.toX(n.years.anchor)
        : timeScale.undatedX;
      n.fx = n.timeX;
      if (n.timeX != null && n.x == null) n.x = n.timeX;
    });
    simulation
      .force("center", null)
      .force("collide", labelCollide())
      // не пускаємо вузли під смуги епох угорі
      .force("top", () => simulation.nodes().forEach(n => { if (n.y < TIMELINE_TOP) { n.y = TIMELINE_TOP; n.vy = 0; } }));
  } else {
    nodes.forEach(n => { n.fx = null; });
    simulation
      .force("y", null)
      .force("top", null)
      .force("collide", labelCollide())
      .force("center", d3.forceCenter(width() / 2, height() / 2));
  }
  applyMagnet();
  drawTimelineAxis();
  updateLifelines();
  simulation.alpha(0.8).restart();
}

// «Магніт»: перемикач, за чим люди тягнуться одне до одного.
//   domain — за головним доменом діяльності (м'яко, без смуг);
//   тип зв'язку (родина, вплив_ідей…) — зв'язки цього типу стягують сильно, решта ледь-ледь;
//   group — учасники одного об'єднання тягнуться до спільного центру; off — нічого зайвого.
const MAGNETS = ["domain", "родина", "вплив_ідей", "учитель_учень", "співпраця", "group", "off"];
function applyMagnet() {
  if (!simulation) return;
  restoreForces();
  const m = state.magnet;
  const timeline = state.layout === "timeline";
  simulation.force("y", !timeline ? null
    : m === "domain" ? d3.forceY(domainAnchorY).strength(0.05)
    : d3.forceY(domainAnchorY({})).strength(0.02));
  const edgeMagnet = m !== "domain" && m !== "group" && m !== "off";
  const lf = simulation.force("link");
  if (lf) {
    lf.distance(l => edgeMagnet && l.type === m ? 45 : 130)
      .strength(l => !edgeMagnet ? 0.4 : l.type === m ? 1 : 0.08);
  }
  simulation.force("groupPull", m === "group" ? groupPull() : null);
  document.querySelectorAll("#magnet-switch .chip").forEach(ch =>
    ch.classList.toggle("active", ch.dataset.magnet === m));
}

function groupPull() {
  function force(alpha) {
    const byId = new Map(simulation.nodes().map(n => [n.id, n]));
    (state.groups || []).forEach(gr => {
      const ms = groupMemberIds(gr).map(id => byId.get(id)).filter(n => n && !isHidden(n));
      if (ms.length < 2) return;
      const cx = d3.mean(ms, n => n.x), cy = d3.mean(ms, n => n.y);
      ms.forEach(n => {
        n.vy += (cy - n.y) * 0.12 * alpha;
        if (!isPinned(n)) n.vx += (cx - n.x) * 0.12 * alpha;
      });
    });
  }
  return force;
}

function setMagnet(m) {
  if (!MAGNETS.includes(m)) return;
  state.magnet = m;
  applyMagnet();
  if (simulation) simulation.alpha(0.6).restart();
  saveViewSoon();
}
document.querySelectorAll("#magnet-switch .chip").forEach(ch =>
  ch.addEventListener("click", () => setMagnet(ch.dataset.magnet)));

function updateLifelines() {
  if (!lifelineSel) return;
  const on = state.layout === "timeline" && timeScale;
  lifelineSel
    .attr("visibility", d => on && d.years.born != null && d.years.died != null ? "visible" : "hidden")
    .attr("x1", d => on && d.years.born != null ? X(timeScale.toX(d.years.born)) : 0)
    .attr("x2", d => on && d.years.died != null ? X(timeScale.toX(d.years.died)) : 0)
    .attr("y1", d => Y(d.y))
    .attr("y2", d => Y(d.y));
}

function render() {
  linkSel
    .attr("x1", d => X(d.source.x))
    .attr("y1", d => Y(d.source.y))
    .attr("x2", d => X(d.target.x))
    .attr("y2", d => Y(d.target.y));
  linkLabelSel
    .attr("x", d => X((d.source.x + d.target.x) / 2))
    .attr("y", d => Y((d.source.y + d.target.y) / 2));
  nodeSel.attr("transform", d => `translate(${X(d.x)},${Y(d.y)})`);
  updateGroupHulls();
  updateLifelines();
  updateWorkMarks();
  updateImpactArrows();
  updateLabelVisibility();
}

// ---------------------------------------------------------------------------
// Твори

function updateWorkMarks() {
  if (!worksLayer) return;
  const on = state.layout === "timeline" && timeScale && state.showWorks;
  worksLayer.attr("display", on ? null : "none");
  workLinkLayer.attr("display", on ? null : "none");
  if (!on) return;
  const nodesById = new Map(simulation.nodes().map(n => [n.id, n]));
  // твори одного автора, що падають майже в ту саму точку, розсуваємо вправо (мін. 14 px)
  const marks = [];
  worksLayer.selectAll("g.work").each(function (d) {
    const n = nodesById.get(d.person);
    const y0 = parseYear(d.work.year);
    if (!n || y0 == null) { d3.select(this).attr("display", "none"); return; }
    d.sx = X(timeScale.toX(y0)); d.sy = Y(n.y);
    marks.push([this, d]);
  });
  marks.sort((a, b) => a[1].person.localeCompare(b[1].person) || a[1].sx - b[1].sx);
  marks.forEach(([el, d], i) => {
    const prev = i > 0 ? marks[i - 1][1] : null;
    if (prev && prev.person === d.person && d.sx - prev.sx < 14) d.sx = prev.sx + 14;
    d3.select(el).attr("display", null).attr("transform", `translate(${d.sx},${d.sy})`);
  });
  updateWorkLinks();
}

function updateWorkLinks() {
  const w = state.activeWorkId && (state.works || []).find(x => x.id === state.activeWorkId);
  const nodesById = new Map(simulation.nodes().map(n => [n.id, n]));
  const markNode = w ? worksLayer.selectAll("g.work").filter(d => d.work.id === w.id && d.primary).node() : null;
  const mark = markNode ? d3.select(markNode).datum() : null;
  const targets = !w || !mark || mark.sx == null ? [] : [
    ...(w.authors || []).slice(1).map(a => ({ person: a.person, kind: a.role })),
    ...(w.mentions || []).map(m => ({ person: m.person, kind: "згадує" })),
  ].filter(t => nodesById.has(t.person));
  workLinkLayer.selectAll("path")
    .data(targets, t => t.person)
    .join("path")
    .attr("d", t => {
      const n = nodesById.get(t.person);
      const x1 = X(n.x), y1 = Y(n.y);
      const mx = (mark.sx + x1) / 2, my = Math.min(mark.sy, y1) - 40;
      return `M${mark.sx},${mark.sy} Q${mx},${my} ${x1},${y1}`;
    });
}

function workIds(w) {
  return new Set([...(w.authors || []), ...(w.mentions || [])].map(x => x.person));
}

function selectWork(w) {
  clearSelection();
  state.activeWorkId = w.id;
  const ids = workIds(w);
  document.getElementById("graph").classList.add("has-work");
  worksLayer.selectAll("g.work").classed("active", d => d.work.id === w.id);
  nodeSel.classed("in-work", d => ids.has(d.id));
  lifelineSel.classed("in-work", d => ids.has(d.id));
  updateWorkLinks();
  showWorkCard(w);
  rememberSel("work", w.id);
  const nodesById = new Map(simulation.nodes().map(n => [n.id, n]));
  focusOn([...ids].map(id => nodesById.get(id)).filter(Boolean));
}

function clearWorkSelection() {
  if (!worksLayer) return;
  state.activeWorkId = null;
  document.getElementById("graph").classList.remove("has-work");
  worksLayer.selectAll("g.work").classed("active", false);
  nodeSel.classed("in-work", false);
  lifelineSel.classed("in-work", false);
  updateWorkLinks();
}

function worksOf(personId) {
  return (state.works || [])
    .filter(w => (w.authors || []).some(a => a.person === personId))
    .sort((a, b) => String(a.year.value).localeCompare(String(b.year.value)));
}

function worksMentioning(personId) {
  return (state.works || []).filter(w => (w.mentions || []).some(m => m.person === personId));
}

function workLink(w) {
  return `<a href="#" class="card-work-link" data-work="${w.id}">${fieldDisplay(w.title)}</a>`;
}

function bindCardLinks(content) {
  content.querySelectorAll(".card-person-link").forEach(a => a.addEventListener("click", e => {
    e.preventDefault();
    const n = simulation.nodes().find(n => n.id === a.dataset.person);
    if (n) selectPerson(n);
  }));
  content.querySelectorAll(".card-work-link").forEach(a => a.addEventListener("click", e => {
    e.preventDefault();
    const w = (state.works || []).find(x => x.id === a.dataset.work);
    if (w) selectWork(w);
  }));
  content.querySelectorAll(".hub-toggle[data-hub]").forEach(a => a.addEventListener("click", e => {
    e.preventDefault(); toggleHub(a.dataset.hub);
  }));
  content.querySelectorAll(".hub-toggle[data-group]").forEach(a => {
    if (a.dataset.bound) return;
    a.dataset.bound = "1";
    a.addEventListener("click", e => { e.preventDefault(); toggleGroup(a.dataset.group); });
  });
  content.querySelectorAll(".card-event-link").forEach(a => {
    if (a.dataset.bound) return;
    a.dataset.bound = "1";
    a.addEventListener("click", e => { e.preventDefault(); clearSelection(); toggleEvent(a.dataset.event); });
  });
}

// Контекст появи твору: події на графі + обставини (поле context у works.json)
function workContext(w) {
  const evs = (w.events || []).map(id => state.events.find(e => e.id === id)).filter(Boolean);
  const evHtml = evs.map(ev =>
    `<div class="field-row plain"><a href="#" class="card-event-link" data-event="${ev.id}">◆ ${fieldDisplay(ev.name)}, ${fieldDisplay(ev.from)}</a></div>`).join("");
  const ctx = (w.context || []).map(f => renderCompactRow("", fieldDisplay(f), f.confidence, f.sources, null)).join("");
  if (!evHtml && !ctx) return "";
  return `<div class="card-section">контекст</div>${evHtml}${ctx}`;
}

// Посилання «де прочитати / подивитися» (поле links у works.json)
function workLinks(w) {
  const links = (w.links || []).filter(l => l && /^https:\/\//.test(l.url));
  if (!links.length) return "";
  const esc = t => String(t).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
  return `<div class="card-section">${w.type === "картина" ? "подивитися" : "прочитати"}</div>` +
    links.map(l => `<div class="field-row plain work-link-row"><a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ↗</a></div>`).join("");
}

function showWorkCard(w) {
  const card = document.getElementById("card");
  const content = document.getElementById("card-content");
  resetSourceRefs();
  const authors = (w.authors || []).map(a =>
    `<div class="field-row plain"><span class="field-label">${a.role || "автор"}</span> <span class="field-value"><b>${personLink(a.person)}</b></span></div>`).join("");
  const mentions = (w.mentions || []).map(m =>
    renderCompactRow("", `<b>${personLink(m.person)}</b>: ${fieldDisplay(m.note)}`, m.note.confidence, m.note.sources, null)).join("");
  content.innerHTML = `
    <h2>${fieldDisplay(w.title)}${srcSup(w.title.sources)}</h2>
    <div class="card-sub">${confBadge(w.confidence)} · твір${w.type ? " · " + w.type : ""}</div>
    ${renderCompactRow("рік", fieldDisplay(w.year), w.year.confidence, w.year.sources, null)}
    ${authors}
    ${renderField("про що", w.summary)}
    ${workContext(w)}
    ${workLinks(w)}
    ${mentions ? `<div class="card-section">пов'язані люди</div>${mentions}` : ""}
    ${renderSourcesFooter()}
  `;
  bindCardLinks(content);
  card.classList.add("visible");
}

// ---------------------------------------------------------------------------
// Об'єднання (групи людей на період)

function groupColor(gr) {
  const dom = (gr.domains || []).map(domainById).find(Boolean);
  return dom ? dom.color : NO_DOMAIN_COLOR;
}

function groupMemberIds(gr) {
  return (gr.members || []).map(m => m.person).filter(id => state.personsById.has(id));
}

const hullLine = d3.line().curve(d3.curveCatmullRomClosed.alpha(0.6));

function updateGroupHulls() {
  if (!groupLayer) return;
  const nodesById = new Map(simulation.nodes().map(n => [n.id, n]));
  groupLayer.selectAll("g.group").each(function (gr) {
    const pts = [];
    if (gr.repId && !state.expandedGroups.has(gr.id)) { d3.select(this).attr("display", "none"); return; }
    groupMemberIds(gr).forEach(id => {
      const n = nodesById.get(id);
      if (!n || isHidden(n)) return;
      const cx = X(n.x), cy = Y(n.y);
      // коло навколо вузла з підписом: трохи нижче центру, бо під кружком ім'я
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
        pts.push([cx + Math.cos(a) * 46, cy + 12 + Math.sin(a) * 46]);
      }
    });
    const sel = d3.select(this);
    const hull = pts.length >= 3 ? d3.polygonHull(pts) : null;
    if (!hull) { sel.attr("display", "none"); return; }
    sel.attr("display", null);
    sel.select("path.group-hull").attr("d", hullLine(hull));
    const top = hull.reduce((a, b) => (b[1] < a[1] ? b : a));
    const minX = d3.min(hull, p => p[0]), maxX = d3.max(hull, p => p[0]);
    sel.select("text.group-label")
      .attr("x", (minX + maxX) / 2)
      .attr("y", top[1] - 6)
      .text(`${fieldDisplay(gr.name)} · ${[fieldDisplay(gr.from), fieldDisplay(gr.to)].filter(Boolean).join("–")}`);
  });
}

function selectGroup(gr) {
  if (gr.repId && !state.expandedGroups.has(gr.id)) toggleGroup(gr.id, true);
  clearEventSpotlight();
  clearPersonFocus();
  groupLayer.selectAll("g.group").classed("active", d => d.id === gr.id);
  const ids = new Set(groupMemberIds(gr));
  document.getElementById("graph").classList.add("has-group");
  nodeSel.classed("in-group", d => ids.has(d.id));
  lifelineSel.classed("in-group", d => ids.has(d.id));
  showGroupCard(gr);
  rememberSel("group", gr.id);
  const nodesById = new Map(simulation.nodes().map(n => [n.id, n]));
  focusOn([...ids].map(id => nodesById.get(id)).filter(Boolean));
}

function clearGroupSelection() {
  if (!groupLayer) return;
  groupLayer.selectAll("g.group").classed("active", false);
  document.getElementById("graph").classList.remove("has-group");
  nodeSel.classed("in-group", false);
  lifelineSel.classed("in-group", false);
}

function personLink(id) {
  const p = state.personsById.get(id);
  return p ? `<a href="#" class="card-person-link" data-person="${id}">${fieldDisplay(p.name) || id}</a>` : id;
}

function showGroupCard(gr) {
  const card = document.getElementById("card");
  const content = document.getElementById("card-content");
  resetSourceRefs();
  const periodText = [fieldDisplay(gr.from), fieldDisplay(gr.to)].filter(Boolean).join("–");
  const members = (gr.members || []).map(m => {
    const who = state.personsById.has(m.person) ? `<b>${personLink(m.person)}</b>` : `<b>${m.person}</b>`;
    const role = isFieldFilled(m.role) ? " — " + fieldDisplay(m.role) : "";
    return renderCompactRow("", who + role, m.role && m.role.confidence, m.role && m.role.sources, null);
  }).join("");
  const others = isFieldFilled(gr.other_members) ? renderField("інші учасники", gr.other_members) : "";
  const docs = (gr.documents || []).map(d => renderCompactRow("", fieldDisplay(d), d.confidence, d.sources, null)).join("");
  const evs = (gr.events || []).map(id => state.events.find(e => e.id === id)).filter(Boolean);
  const evHtml = evs.map(ev => {
    const consequences = ev.impacts.filter(i => i.kind === "життя").map(i =>
      renderCompactRow("", `<b>${personLink(i.person)}</b>: ${fieldDisplay(i.description)}`, i.description.confidence, i.description.sources, null)).join("");
    return `<div class="field-row plain"><a href="#" class="card-event-link" data-event="${ev.id}">◆ ${fieldDisplay(ev.name)}, ${fieldDisplay(ev.from)}</a></div>${consequences}`;
  }).join("");
  content.innerHTML = `
    <h2>${fieldDisplay(gr.name)}${srcSup(gr.name.sources)}</h2>
    <div class="card-sub">${confBadge(gr.confidence)} · об'єднання</div>
    ${(gr.domains || []).length ? `<div class="card-domains">${gr.domains.map(id => {
      const dom = domainById(id);
      return dom ? `<span class="card-domain" style="--domain-color:${dom.color}"><span class="swatch"></span>${dom.name}</span>` : "";
    }).join("")}</div>` : ""}
    ${groupToggleHtml(gr)}
    ${renderCompactRow("коли", periodText, worstConfidence([gr.from.confidence, gr.to && gr.to.confidence]), unionSources([gr.from, gr.to]), null)}
    ${renderField("де", gr.place)}
    ${renderField("мета", gr.goal)}
    ${docs ? `<div class="card-section">програмні тексти</div>${docs}` : ""}
    ${members ? `<div class="card-section">учасники на дошці</div>${members}` : ""}
    ${others}
    ${(evHtml || isFieldFilled(gr.end)) ? `<div class="card-section">кінець і наслідки</div>${renderField("", gr.end)}${evHtml}` : ""}
    ${renderField("значення", gr.legacy)}
    ${renderSourcesFooter()}
  `;
  content.querySelectorAll(".card-person-link").forEach(a => a.addEventListener("click", e => {
    e.preventDefault();
    const n = simulation.nodes().find(n => n.id === a.dataset.person);
    if (n) { clearGroupSelection(); selectPerson(n); }
  }));
  content.querySelectorAll(".card-event-link").forEach(a => a.addEventListener("click", e => {
    e.preventDefault(); clearGroupSelection(); toggleEvent(a.dataset.event);
  }));
  content.querySelectorAll(".hub-toggle[data-group]").forEach(a => a.addEventListener("click", e => {
    e.preventDefault();
    const open = state.expandedGroups.has(a.dataset.group);
    if (open) { clearSelection(); toggleGroup(a.dataset.group); }
    else selectGroup(state.groups.find(x => x.id === a.dataset.group));
  }));
  card.classList.add("visible");
}

function resetZoom() {
  svg.transition().duration(400).call(zoomBehavior.transform, d3.zoomIdentity);
}

// Сітка десятиліть, підписи років і смуги епох — фон під графом.
function drawTimelineAxis() {
  if (!timelineLayer || !headerLayer) return;
  timelineLayer.selectAll("*").remove();
  headerLayer.selectAll("*").remove();
  if (state.layout !== "timeline" || !timeScale) return;
  const ts = timeScale;
  const top = 0, bottom = height();
  const sx0 = sl => X(sl.x0), sx1 = sl => X(sl.x1);
  // підложка шапки, щоб вузли при прокручуванні не змішувались із підписами
  headerLayer.append("rect").attr("class", "tl-header-bg")
    .attr("x", 0).attr("y", 0).attr("width", width()).attr("height", 0); // висоту задамо після смуг
  const AXIS_Y = 22;

  // вертикальні лінії та підписи десятиліть
  ts.slots.forEach(s => {
    if (s.kind === "gap") {
      timelineLayer.append("rect")
        .attr("class", "tl-gap")
        .attr("x", sx0(s)).attr("y", top)
        .attr("width", sx1(s) - sx0(s)).attr("height", bottom - top);
      headerLayer.append("text")
        .attr("class", "tl-gap-label")
        .attr("x", (sx0(s) + sx1(s)) / 2).attr("y", AXIS_Y)
        .attr("text-anchor", "middle")
        .text("…");
      return;
    }
    const century = s.from % 100 === 0;
    timelineLayer.append("line")
      .attr("class", century ? "tl-grid tl-grid-century" : "tl-grid")
      .attr("x1", sx0(s)).attr("x2", sx0(s))
      .attr("y1", top).attr("y2", bottom);
    // при сильному віддаленні підписуємо лише століття, щоб роки не злипались
    if (!century && sx1(s) - sx0(s) < 28) return;
    headerLayer.append("text")
      .attr("class", century ? "tl-label tl-label-century" : "tl-label")
      .attr("x", (sx0(s) + sx1(s)) / 2).attr("y", AXIS_Y)
      .attr("text-anchor", "middle")
      .text(s.from);
  });
  const last = ts.slots[ts.slots.length - 1];
  timelineLayer.append("line").attr("class", "tl-grid")
    .attr("x1", sx1(last)).attr("x2", sx1(last))
    .attr("y1", top).attr("y2", bottom);

  if (ts.hasUndated) {
    headerLayer.append("text")
      .attr("class", "tl-label")
      .attr("x", X(ts.undatedX)).attr("y", AXIS_Y)
      .attr("text-anchor", "middle")
      .text("без дати");
  }

  // смуги епох під підписами років; епохи, що перекриваються, — у різних рядах
  const BAND_Y = 34, BAND_H = 16, BAND_GAP = 3;
  const lanesEnd = [];
  state.epochs
    .map(ep => ({ ep, f: parseYear(ep.from), t: parseYear(ep.to) }))
    .filter(o => o.f != null && (o.t == null ? true : o.t > ts.min) && o.f < ts.max)
    .sort((a, b) => a.f - b.f)
    .forEach(o => {
      const x0 = X(ts.toX(Math.max(o.f, ts.min)));
      const x1 = X(ts.toX(Math.min(o.t == null ? ts.max : o.t, ts.max)));
      if (x1 - x0 < 2) return;
      let lane = lanesEnd.findIndex(end => end <= x0);
      if (lane === -1) { lane = lanesEnd.length; lanesEnd.push(0); }
      lanesEnd[lane] = x1 + 4;
      const y = BAND_Y + lane * (BAND_H + BAND_GAP);
      const band = headerLayer.append("g").attr("class", "tl-epoch");
      band.append("rect")
        .attr("x", x0).attr("y", y)
        .attr("width", x1 - x0).attr("height", BAND_H)
        .attr("rx", 3);
      const full = fieldDisplay(o.ep.name) || o.ep.id;
      // довгу назву обрізаємо під ширину смуги, повна — у підказці при наведенні
      // підпис — у видимій частині смуги, навіть якщо її початок за лівим краєм
      const lx = Math.max(x0, 0);
      const fit = Math.floor((x1 - lx - 12) / 6);
      const label = full.length <= fit ? full : full.slice(0, Math.max(0, fit - 1)) + "…";
      if (fit >= 4) band.append("text")
        .attr("x", lx + 6).attr("y", y + BAND_H / 2)
        .attr("dy", "0.35em")
        .text(label);
      band.append("title").text(
        `${fieldDisplay(o.ep.name) || o.ep.id}: ${fieldDisplay(o.ep.from) || "?"} – ${fieldDisplay(o.ep.to) || "…"}`);
    });
  let headerBottom = BAND_Y + Math.max(1, lanesEnd.length) * (BAND_H + BAND_GAP) + 6;
  headerBottom = drawEventLane(headerBottom);
  headerLayer.select(".tl-header-bg").attr("height", headerBottom);
  state.headerBottom = headerBottom;
}

// ---------------------------------------------------------------------------
// Події: прапорці в шапці хронології. Клік — подія-прожектор:
// стрілки від події до людей, на яких вона вплинула, решта приглушується.
// ---------------------------------------------------------------------------

const EVENT_LANE_H = 30;

function eventYear(ev) {
  return parseYear(ev.from);
}

function eventColor(ev) {
  const dom = (ev.domains || []).map(domainById).find(Boolean);
  return dom ? dom.color : NO_DOMAIN_COLOR;
}

function eventX(ev) {
  const y = eventYear(ev);
  return y == null || !timeScale ? null : X(timeScale.toX(y));
}

function drawEventLane(top) {
  if (!state.showEvents || !state.events.length) return top;
  const y = top + EVENT_LANE_H / 2;
  headerLayer.append("text").attr("class", "tl-event-lane-label")
    .attr("x", 6).attr("y", y).attr("dy", "0.35em").text("події");

  const placed = state.events
    .map(ev => ({ ev, x: eventX(ev) }))
    .filter(o => o.x != null)
    .sort((a, b) => a.x - b.x);

  placed.forEach(({ ev, x }, i) => {
    const active = state.activeEventId === ev.id;
    const dim = !eventMatchesFilters(ev) || (state.activeEventId && !active);
    // тонка пунктирна лінія року події через увесь графік
    timelineLayer.append("line")
      .attr("class", "tl-event-line" + (active ? " active" : "") + (dim ? " dim" : ""))
      .attr("x1", x).attr("x2", x)
      .attr("y1", top).attr("y2", height())
      .attr("stroke", eventColor(ev));

    const flag = headerLayer.append("g")
      .attr("class", "tl-event" + (active ? " active" : "") + (dim ? " dim" : ""))
      .attr("transform", `translate(${x},${y})`)
      .style("cursor", "pointer")
      .on("click", (event) => { event.stopPropagation(); toggleEvent(ev.id); });
    // ромб; у події з кількома доменами — обвідка кольором другого домену
    const doms = (ev.domains || []).map(domainById).filter(Boolean);
    flag.append("path")
      .attr("d", "M0,-7L7,0L0,7L-7,0Z")
      .attr("fill", eventColor(ev))
      .attr("stroke", doms[1] ? doms[1].color : "#0f1216")
      .attr("stroke-width", doms[1] ? 2.5 : 1.5);
    const name = fieldDisplay(ev.name) || ev.id;
    const yr = eventYear(ev);
    flag.append("title").text(`${name} (${fieldDisplay(ev.from) || yr})`);
    // підпис обрізаємо до наступного ромба, щоб не налазив; повна назва — у підказці
    const full = `${name}, ${yr}`;
    const nextX = i + 1 < placed.length ? placed[i + 1].x : width();
    const fit = Math.floor((nextX - x - 22) / 5.6);
    const label = full.length <= fit ? full : full.slice(0, Math.max(0, fit - 1)) + "…";
    if (fit >= 4) flag.append("text").attr("x", 10).attr("dy", "0.35em").text(label);
  });
  return top + EVENT_LANE_H;
}

// ---------------------------------------------------------------------------
// Вибір: одночасно вибрано щонайбільше одне — людина, зв'язок або подія.
// Клік по іншому одразу перемикає вибір і картку; клік у порожнє місце або Esc — скидає.
// ---------------------------------------------------------------------------

function clearEventSpotlight() {
  if (!state.activeEventId) return;
  state.activeEventId = null;
  drawTimelineAxis();
  applyEventSpotlight();
}

function clearPersonFocus() {
  state.pinnedFocusId = null;
  setFocus(null);
}

function clearSelection() {
  clearWorkSelection();
  clearGroupSelection();
  clearEventSpotlight();
  clearPersonFocus();
  document.getElementById("card").classList.remove("visible");
  rememberSel(null);
}

// Камера на вибране: обране — в центр видимої частини графа, усе пов'язане — в кадр.
// Видима частина = графік мінус шапка хронології зверху і картка
// (на десктопі справа, на телефоні знизу).
function visibleBox() {
  const W = width(), H = height();
  const box = { l: 16, r: W - 16, t: 16, b: H - 16 };
  if (state.layout === "timeline") box.t = (state.headerBottom || 0) + 16;
  const card = document.getElementById("card");
  if (card.classList.contains("visible")) {
    const wrap = document.getElementById("graph-wrap").getBoundingClientRect();
    const cr = card.getBoundingClientRect();
    if (cr.top - wrap.top > H * 0.3) box.b = Math.min(box.b, cr.top - wrap.top - 12); // картка знизу (телефон)
    else box.r = Math.min(box.r, cr.left - wrap.left - 12);                           // картка справа
  }
  return box;
}

// pts — світові координати {x, y}; y може бути null (напр. ромб події в шапці: важить лише x).
// center — що поставити в центр; без нього центр = середина рамки навколо всіх точок.
function focusOn(pts, center) {
  if (state.restoring) return; // відновлюємо збережений вигляд — камеру не чіпаємо
  pts = pts.filter(p => p && p.x != null && isFinite(p.x) && !isHidden(p));
  if (!pts.length) return;
  const box = visibleBox();
  const bw = box.r - box.l, bh = box.b - box.t;
  if (bw < 80 || bh < 60) return;
  const xs = pts.map(p => p.x);
  const ys = pts.filter(p => p.y != null && isFinite(p.y)).map(p => p.y);
  const c = center || {
    x: (Math.min(...xs) + Math.max(...xs)) / 2,
    y: ys.length ? (Math.min(...ys) + Math.max(...ys)) / 2 : null,
  };
  const PAD_X = 70, PAD_Y = 36; // запас під підписи імен
  const dx = Math.max(0, ...xs.map(x => Math.abs(x - c.x)));
  const dy = c.y == null ? 0 : Math.max(0, ...ys.map(y => Math.abs(y - c.y)));
  const kx = dx > 0 ? Math.max(bw / 2 - PAD_X, 20) / dx : Infinity;
  const ky = dy > 0 ? Math.max(bh / 2 - PAD_Y, 20) / dy : Infinity;
  // не наближаємо сильніше, ніж потрібно: лишаємо поточний масштаб (але не дрібніший за 1), якщо все влазить
  const [kMin, kMax] = zoomBehavior.scaleExtent();
  const k = Math.max(kMin, Math.min(kMax, Math.max(zt.k, 1), kx, ky));
  const sx = (box.l + box.r) / 2, sy = (box.t + box.b) / 2;
  const wy = c.y == null ? zt.invertY(sy) : c.y;
  const t = d3.zoomIdentity.translate(sx - k * c.x, sy - k * wy).scale(k);
  svg.transition().duration(600).call(zoomBehavior.transform, t);
}

const nodeById = id => simulation.nodes().find(n => n.id === id);

function selectPerson(d) {
  if (isHidden(d)) revealNode(d);
  clearWorkSelection();
  clearGroupSelection();
  clearEventSpotlight();
  state.pinnedFocusId = d.id;
  setFocus(d.id);
  showCard(d);
  rememberSel("person", d.id);
  const near = [];
  linkGroupSel.each(e => {
    const a = endpointId(e.source), b = endpointId(e.target);
    if (a === d.id) near.push(nodeById(b));
    if (b === d.id) near.push(nodeById(a));
  });
  focusOn([d, ...near], d);
}

function selectEdge(d) {
  clearWorkSelection();
  clearGroupSelection();
  clearEventSpotlight();
  clearPersonFocus();
  showEdgeCard(d);
  focusOn([nodeById(endpointId(d.source)), nodeById(endpointId(d.target))]);
}

function toggleEvent(id) {
  if (state.activeEventId === id) { clearSelection(); return; }
  clearWorkSelection();
  clearGroupSelection();
  clearPersonFocus();
  state.activeEventId = id;
  drawTimelineAxis();
  applyEventSpotlight();
  const ev = state.events.find(e => e.id === id);
  showEventCard(ev);
  rememberSel("event", ev.id);
  const nodesById = new Map(simulation.nodes().map(n => [n.id, n]));
  const ex = eventX(ev);
  focusOn([ex == null ? null : { x: zt.invertX(ex), y: null },
    ...ev.impacts.map(i => nodesById.get(i.person)).filter(Boolean)]);
}

// Прожектор: люди, на яких вплинула подія, яскраві; решта сіріє.
function applyEventSpotlight() {
  const ev = state.activeEventId && state.events.find(e => e.id === state.activeEventId);
  const svgEl = document.getElementById("graph");
  svgEl.classList.toggle("has-event", !!ev);
  const ids = new Set(ev ? ev.impacts.map(i => i.person) : []);
  nodeSel.classed("impacted", d => ids.has(d.id));
  lifelineSel.classed("impacted", d => ids.has(d.id));

  // стрілки: одна на людину, типи впливу через крапку
  const byPerson = new Map();
  (ev ? ev.impacts : []).forEach(i => {
    if (!byPerson.has(i.person)) byPerson.set(i.person, []);
    if (!byPerson.get(i.person).includes(i.kind)) byPerson.get(i.person).push(i.kind);
  });
  const data = [...byPerson].map(([person, kinds]) => ({ person, kinds, ev }));
  impactLayer.selectAll("g.impact")
    .data(data, d => d.ev.id + "|" + d.person)
    .join(enter => {
      const g = enter.append("g").attr("class", "impact");
      g.append("path").attr("marker-end", "url(#arrow-impact)");
      g.append("text").attr("class", "impact-label");
      return g;
    });
  impactLayer.selectAll("g.impact path").attr("stroke", d => eventColor(d.ev));
  impactLayer.selectAll("g.impact text").text(d => d.kinds.join(" · "));
  updateImpactArrows();
}

function updateImpactArrows() {
  if (!impactLayer) return;
  const nodesById = new Map(simulation.nodes().map(n => [n.id, n]));
  impactLayer.selectAll("g.impact").each(function (d) {
    const n = visNode(nodesById.get(d.person), nodesById);
    const x0 = eventX(d.ev), y0 = state.headerBottom || 0;
    const sel = d3.select(this);
    if (!n || x0 == null || state.layout !== "timeline") { sel.attr("display", "none"); return; }
    sel.attr("display", null);
    const x1 = X(n.x), y1 = Y(n.y);
    // плавна дуга від прапорця вниз до людини
    const my = (y0 + y1) / 2;
    sel.select("path").attr("d", `M${x0},${y0} Q${x0},${my} ${x1},${y1}`);
    // підпис типу впливу — поруч із людиною, праворуч угорі від кружка
    sel.select("text").attr("x", x1 + 18).attr("y", y1 - 12);
  });
}

function showEventCard(ev) {
  const card = document.getElementById("card");
  const content = document.getElementById("card-content");
  resetSourceRefs();
  const period = [fieldDisplay(ev.from), fieldDisplay(ev.to)].filter(Boolean);
  const periodText = period.length > 1 && ev.from.display.includes("–") ? period[0] : period.join(" – ");
  const impactsHtml = ev.impacts.map(i => {
    const p = state.personsById.get(i.person);
    const name = p ? (fieldDisplay(p.name) || p.id) : i.person;
    return renderCompactRow(`${i.kind}`, `<b>${name}</b>: ${fieldDisplay(i.description)}`,
      i.description.confidence, i.description.sources, null);
  }).join("");
  content.innerHTML = `
    <h2>${fieldDisplay(ev.name) || ev.id}${srcSup(ev.name.sources)}</h2>
    <div class="card-sub">${confBadge(ev.confidence)} · подія</div>
    ${(ev.domains || []).length ? `<div class="card-domains">${ev.domains.map(id => {
      const dom = domainById(id);
      return dom ? `<span class="card-domain" style="--domain-color:${dom.color}"><span class="swatch"></span>${dom.name}</span>` : "";
    }).join("")}</div>` : ""}
    ${renderCompactRow("дата", periodText, worstConfidence([isFieldFilled(ev.from) && ev.from.confidence, isFieldFilled(ev.to) && ev.to.confidence]), unionSources([isFieldFilled(ev.from) && ev.from, isFieldFilled(ev.to) && ev.to]), null)}
    ${renderField("опис", ev.summary)}
    ${impactsHtml ? `<div class="card-section">вплив на людей</div>${impactsHtml}` : ""}
    ${renderSourcesFooter()}
  `;
  card.classList.add("visible");
}

function setLayout(mode) {
  state.layout = mode;
  document.querySelectorAll("#layout-switch .chip").forEach(ch =>
    ch.classList.toggle("active", ch.dataset.layout === mode));
  applyLayout(simulation.nodes());
  saveViewSoon();
}

document.querySelectorAll("#layout-switch .chip").forEach(ch =>
  ch.addEventListener("click", () => setLayout(ch.dataset.layout)));

function drag(sim) {
  function dragstarted(event, d) {
    restoreForces();
    if (!event.active) sim.alphaTarget(0.3).restart();
    d.fx = d.x;
    d.fy = d.y;
  }
  function dragged(event, d) {
    // у хронології вузол тягається лише вгору-вниз, позиція в часі фіксована
    d.fx = isPinned(d) ? d.timeX : zt.invertX(event.x);
    d.fy = zt.invertY(event.y);
  }
  function dragended(event, d) {
    if (!event.active) sim.alphaTarget(0);
    d.fx = isPinned(d) ? d.timeX : null;
    d.fy = null;
  }
  return d3.drag()
    .subject((event, d) => ({ x: X(d.x), y: Y(d.y) }))
    .on("start", dragstarted).on("drag", dragged).on("end", dragended);
}

function confBadge(conf) {
  const label = conf || "no data";
  return `<span class="dot ${conf || 'none'}"></span> ${label}`;
}

const CONF_PRIORITY = { red: 3, yellow: 2, green: 1 };

function worstConfidence(confs) {
  let result = null;
  (confs || []).forEach(c => {
    if (!c) return;
    if (!result || CONF_PRIORITY[c] > CONF_PRIORITY[result]) result = c;
  });
  return result;
}

function unionSources(fields) {
  const out = [];
  (fields || []).forEach(f => {
    if (!f) return;
    (f.sources || []).forEach(s => { if (!out.includes(s)) out.push(s); });
  });
  return out;
}

// Виноски джерел: кожне джерело в картці отримує одну наскрізну цифру,
// щоб не повторювати повну назву джерела при кожному полі.
let sourceRefs, sourceOrder;

function resetSourceRefs() {
  sourceRefs = new Map();
  sourceOrder = [];
}

function srcSup(ids) {
  if (!ids || ids.length === 0) return "";
  const nums = ids.map(id => {
    if (!sourceRefs.has(id)) {
      sourceRefs.set(id, sourceOrder.length + 1);
      sourceOrder.push(id);
    }
    return sourceRefs.get(id);
  });
  return `<sup class="src-refs" title="джерела ${nums.join(', ')}">[${nums.join(",")}]</sup>`;
}

function renderCompactRow(label, valueText, confidence, sourceIds, precision) {
  if (!valueText) return "";
  const conf = confidence || "none";
  return `
    <div class="field-row conf-${conf}">
      <span class="field-label">${label}</span>
      <span class="field-value">${valueText}${precision ? ` <span class="precision-tag">(${precision})</span>` : ""}</span>
      ${srcSup(sourceIds)}
    </div>`;
}

function renderField(label, field) {
  if (!isFieldFilled(field)) return "";
  return renderCompactRow(label, fieldDisplay(field), field.confidence, field.sources, field.precision);
}

function renderSourcesFooter() {
  if (sourceOrder.length === 0) return "";
  const items = sourceOrder.map((id, i) => {
    const s = state.sourcesById.get(id);
    const label = s ? (s.title || s.url) : id;
    const url = s ? s.url : null;
    const text = url ? `<a href="${url}" target="_blank" rel="noopener">${label}</a>` : label;
    return `<li>[${i + 1}] ${text}</li>`;
  }).join("");
  return `<div class="sources-footer"><div class="field-label">джерела</div><ol>${items}</ol></div>`;
}

function showCard(p) {
  const card = document.getElementById("card");
  const content = document.getElementById("card-content");
  resetSourceRefs();

  // народження і смерть — по одному компактному рядку замість чотирьох
  const bornParts = [];
  if (isFieldFilled(p.born)) bornParts.push(fieldDisplay(p.born));
  if (isFieldFilled(p.birth_place)) bornParts.push(fieldDisplay(p.birth_place));
  const bornText = bornParts.length ? "нар. " + bornParts.join(", ") : "";
  const bornConf = worstConfidence([isFieldFilled(p.born) && p.born.confidence, isFieldFilled(p.birth_place) && p.birth_place.confidence]);
  const bornSources = unionSources([isFieldFilled(p.born) && p.born, isFieldFilled(p.birth_place) && p.birth_place]);

  const deathParts = [];
  if (isFieldFilled(p.died)) deathParts.push(fieldDisplay(p.died));
  if (isFieldFilled(p.death_place)) deathParts.push(fieldDisplay(p.death_place));
  const deathText = deathParts.length ? "пом. " + deathParts.join(", ") : "";
  const deathConf = worstConfidence([isFieldFilled(p.died) && p.died.confidence, isFieldFilled(p.death_place) && p.death_place.confidence]);
  const deathSources = unionSources([isFieldFilled(p.died) && p.died, isFieldFilled(p.death_place) && p.death_place]);

  let rolesHtml = "";
  (p.roles || []).forEach(r => {
    const parts = [];
    if (isFieldFilled(r.title)) parts.push(fieldDisplay(r.title));
    const period = [];
    if (isFieldFilled(r.from)) period.push(fieldDisplay(r.from));
    if (isFieldFilled(r.to)) period.push(fieldDisplay(r.to));
    const text = parts.join(" ") + (period.length ? ` (${period.join("–")})` : "");
    const conf = worstConfidence([
      isFieldFilled(r.title) && r.title.confidence,
      isFieldFilled(r.from) && r.from.confidence,
      isFieldFilled(r.to) && r.to.confidence,
    ]);
    const sources = unionSources([isFieldFilled(r.title) && r.title, isFieldFilled(r.from) && r.from, isFieldFilled(r.to) && r.to]);
    rolesHtml += renderCompactRow("роль", text, conf, sources, null);
  });

  // ключові факти — хронологічно, рік як мітка рядка
  const facts = (p.facts || [])
    .filter(f => isFieldFilled(f.when) && isFieldFilled(f.text))
    .slice()
    .sort((a, b) => String(a.when.value).localeCompare(String(b.when.value)));
  const factsHtml = facts.length
    ? `<div class="card-section-title">ключові факти</div>` + facts.map(f => renderCompactRow(
        fieldDisplay(f.when),
        fieldDisplay(f.text),
        worstConfidence([f.when.confidence, f.text.confidence]),
        unionSources([f.when, f.text]),
        null)).join("")
    : "";

  // ідеї в часі; чим надихався; яким бачили сучасники
  const ideas = (p.ideas || []).filter(f => isFieldFilled(f.when) && isFieldFilled(f.text))
    .slice().sort((a, b) => String(a.when.value).localeCompare(String(b.when.value)));
  const ideasHtml = ideas.length
    ? `<div class="card-section-title">ідеї та погляди</div>` + ideas.map(f => renderCompactRow(
        fieldDisplay(f.when), fieldDisplay(f.text),
        worstConfidence([f.when.confidence, f.text.confidence]), unionSources([f.when, f.text]), null)).join("")
    : "";
  const peopleRows = (list, title) => {
    const rows = (list || []).filter(x => isFieldFilled(x.text));
    if (!rows.length) return "";
    return `<div class="card-section-title">${title}</div>` + rows.map(x => renderCompactRow("",
      `${x.person && state.personsById.has(x.person) ? `<b>${personLink(x.person)}</b>: ` : ""}${fieldDisplay(x.text)}`,
      x.text.confidence, x.text.sources, null)).join("");
  };
  const inspHtml = peopleRows(p.inspirations, "чим надихався");
  const seenHtml = peopleRows(p.seen_by, "яким його бачили");

  // твори людини і твори, що про неї згадують
  const own = worksOf(p.id), about = worksMentioning(p.id);
  const worksHtml = (own.length || about.length) ? `<div class="card-section-title">твори</div>` +
    own.map(w => renderCompactRow(fieldDisplay(w.year), `${workLink(w)}${w.type ? ` <span class="precision-tag">${w.type}</span>` : ""}`, w.confidence, [], null)).join("") +
    (about.length ? `<div class="field-row plain"><span class="field-label">згадують</span> <span class="field-value">${about.map(w => {
      const a = (w.authors || [])[0];
      return `${workLink(w)}${a ? " — " + personLink(a.person) : ""}`;
    }).join("; ")}</span></div>` : "")
    : "";

  const epochNames = (p.epochs || []).map(id => {
    const ep = state.epochs.find(e => e.id === id);
    return ep ? fieldDisplay(ep.name) : id;
  }).join(", ");

  const nameSup = isFieldFilled(p.name) ? srcSup(p.name.sources) : "";

  content.innerHTML = `
    <h2>${fieldDisplay(p.name) || p.id}${nameSup}</h2>
    <div class="card-sub">${confBadge(p.confidence)}${epochNames ? " · " + epochNames : ""}</div>
    ${(p.domains || []).length ? `<div class="card-domains">${p.domains.map(id => {
      const dom = domainById(id);
      return `<span class="card-domain" style="--domain-color:${dom.color}"><span class="swatch"></span>${dom.name}</span>`;
    }).join("")}</div>` : ""}
    ${renderCompactRow("", bornText, bornConf, bornSources, null)}
    ${renderCompactRow("", deathText, deathConf, deathSources, null)}
    ${renderField("обставини смерті", p.death_circumstances)}
    ${renderField("опис", p.summary)}
    ${rolesHtml}
    ${hubToggleHtml(p)}
    ${(state.groups || []).filter(gr => gr.repId === p.id).map(groupToggleHtml).join("")}
    ${factsHtml}
    ${ideasHtml}
    ${inspHtml}
    ${seenHtml}
    ${worksHtml}
    ${(p.tags || []).length ? `<div class="field-row plain"><span class="field-label">теги</span> <span class="field-value">${p.tags.join(", ")}</span></div>` : ""}
    ${renderSourcesFooter()}
  `;
  bindCardLinks(content);
  card.classList.add("visible");
}

function showEdgeCard(e) {
  const card = document.getElementById("card");
  const content = document.getElementById("card-content");
  resetSourceRefs();

  const fromP = state.personsById.get(typeof e.source === "object" ? e.source.id : e.source);
  const toP = state.personsById.get(typeof e.target === "object" ? e.target.id : e.target);
  const fromName = fromP ? (fieldDisplay(fromP.name) || fromP.id) : e.from;
  const toName = toP ? (fieldDisplay(toP.name) || toP.id) : e.to;
  const arrow = e.directed ? "→" : "—";

  const periodParts = [];
  if (isFieldFilled(e.period?.from)) periodParts.push(fieldDisplay(e.period.from));
  if (isFieldFilled(e.period?.to)) periodParts.push(fieldDisplay(e.period.to));
  const periodText = periodParts.length ? periodParts.join("–") : "";
  const periodConf = worstConfidence([
    isFieldFilled(e.period?.from) && e.period.from.confidence,
    isFieldFilled(e.period?.to) && e.period.to.confidence,
  ]);
  const periodSources = unionSources([isFieldFilled(e.period?.from) && e.period.from, isFieldFilled(e.period?.to) && e.period.to]);

  content.innerHTML = `
    <h2>${fromName} ${arrow} ${toName}</h2>
    <div class="card-sub">${confBadge(e.confidence)} · ${e.type || ""}</div>
    ${renderCompactRow("період", periodText, periodConf, periodSources, null)}
    ${renderField("опис", e.description)}
    ${renderSourcesFooter()}
  `;
  card.classList.add("visible");
}

document.getElementById("card-close").addEventListener("click", clearSelection);

document.addEventListener("keydown", e => { if (e.key === "Escape") clearSelection(); });

document.getElementById("events-toggle").addEventListener("click", ev => {
  state.showEvents = !state.showEvents;
  ev.currentTarget.classList.toggle("active", state.showEvents);
  if (!state.showEvents && state.activeEventId) toggleEvent(state.activeEventId);
  drawTimelineAxis();
});

document.getElementById("works-toggle").addEventListener("click", ev => {
  state.showWorks = !state.showWorks;
  ev.currentTarget.classList.toggle("active", state.showWorks);
  if (!state.showWorks && state.activeWorkId) clearSelection();
  updateWorkMarks();
});

document.getElementById("groups-toggle").addEventListener("click", ev => {
  state.showGroups = !state.showGroups;
  ev.currentTarget.classList.toggle("active", state.showGroups);
  if (groupLayer) groupLayer.attr("display", state.showGroups ? null : "none");
  if (!state.showGroups && document.getElementById("graph").classList.contains("has-group")) clearSelection();
  // без оверлею об'єднань ніхто не згорнутий у групу
  applyCollapse();
  if (simulation) { simulation.alpha(0.3).restart(); render(); }
  if (state.focusId) setFocus(state.focusId);
});

// ---------------------------------------------------------------------------
// Читабельність
// ---------------------------------------------------------------------------

const NAME_LINE_CHARS = 14;

// "Тарас Григорович Шевченко" -> ["Тарас", "Григорович", "Шевченко"];
// "Юрій Радзивіл «Геркулес»" -> ["Юрій Радзивіл", "«Геркулес»"]. Частину в дужках відкидаємо.
function nameLines(name) {
  const main = name.replace(/\s*\(.*\)\s*/g, " ").trim() || name;
  const lines = [];
  main.split(/\s+/).forEach(word => {
    const last = lines[lines.length - 1];
    if (last && (last + " " + word).length <= NAME_LINE_CHARS) lines[lines.length - 1] = last + " " + word;
    else lines.push(word);
  });
  return lines;
}

function endpointId(end) {
  return typeof end === "object" ? end.id : end;
}

// Фокус на людині: вона, її прямі зв'язки та сусіди яскраві, решта приглушена.
function setFocus(id) {
  state.focusId = id;
  if (!nodeSel) return;
  if (worksLayer) worksLayer.selectAll("g.work").classed("author-focused", d => !!id && d.person === id);
  const svgEl = document.getElementById("graph");
  if (!id) {
    svgEl.classList.remove("has-focus");
    nodeSel.classed("focused", false);
    linkGroupSel.classed("focused", false);
    lifelineSel.classed("focused", false);
    return;
  }
  const near = new Set([id]);
  linkGroupSel.each(d => {
    const a = endpointId(d.source), b = endpointId(d.target);
    if (a === id) near.add(b);
    if (b === id) near.add(a);
  });
  svgEl.classList.add("has-focus");
  nodeSel.classed("focused", d => near.has(d.id));
  lifelineSel.classed("focused", d => near.has(d.id));
  linkGroupSel.classed("focused", d => endpointId(d.source) === id || endpointId(d.target) === id);
}

function applyEdgeLabelMode() {
  document.getElementById("graph").classList.toggle("edge-labels-always", state.showEdgeLabels);
}

document.getElementById("zoom-reset").addEventListener("click", resetZoom);

document.getElementById("edge-labels-toggle").addEventListener("click", ev => {
  state.showEdgeLabels = !state.showEdgeLabels;
  ev.currentTarget.classList.toggle("active", state.showEdgeLabels);
  applyEdgeLabelMode();
});

// ---------------------------------------------------------------------------
// Менше накладань: зіткнення з урахуванням підписів, підписи за важливістю,
// згортання «листків», перемикачі ліній, запам'ятовування вигляду.
// ---------------------------------------------------------------------------

// Розмір «коробки» вузла (кружок + підпис під ним) у пікселях екрана.
function nodeBox(n) {
  if (!n._box) {
    const lines = nameLines(fieldDisplay(n.name) || n.id);
    const w = Math.max(30, Math.max(...lines.map(l => l.length)) * 5.8);
    // top/bot — від центру кружка: кружок угорі (−16), підпис знизу
    n._box = { w, top: 16, bot: 32 + 11 * (lines.length - 1) };
  }
  return n._box;
}

// Сила, що розштовхує вузли, поки їхні коробки з підписами не перестануть перекриватись.
// Рахує в пікселях екрана (ділимо на масштаб), бо кружки й текст не ростуть при зумі.
// У хронології x закріплений часом, тож розсуваємо лише по вертикалі.
function labelCollide() {
  let nodes = [];
  function force(alpha) {
    const k = zt.k || 1;
    const vis = nodes.filter(n => !isHidden(n));
    for (let i = 0; i < vis.length; i++) {
      const a = vis[i], ba = nodeBox(a);
      for (let j = i + 1; j < vis.length; j++) {
        const b = vis[j], bb = nodeBox(b);
        const needX = ((ba.w + bb.w) / 2 + 6) / k;
        const dx = (b.x + b.vx) - (a.x + a.vx), dy = (b.y + b.vy) - (a.y + a.vy);
        // хто нижче, той має стояти під підписом верхнього
        const needY = (dy >= 0 ? ba.bot + bb.top : bb.bot + ba.top) / k;
        const ox = needX - Math.abs(dx), oy = needY - Math.abs(dy);
        if (ox <= 0 || oy <= 0) continue;
        const pinned = isPinned(a) || isPinned(b);
        if (pinned || oy < ox) {
          const sy = (dy || (i % 2 ? 1 : -1)) > 0 ? 1 : -1;
          const m = oy * 0.5;
          a.vy -= sy * m; b.vy += sy * m;
        } else {
          const sx = (dx || 1) > 0 ? 1 : -1;
          const m = ox * 0.5;
          a.vx -= sx * m; b.vx += sx * m;
        }
      }
    }
  }
  force.initialize = ns => { nodes = ns; };
  return force;
}

// Підписи за важливістю: спершу важливі (обрані, у фокусі, з багатьма зв'язками),
// а підпис, що наліз би на вже показаний, ховаємо. Наблизиш — місця більше, підписів теж.
function updateLabelVisibility() {
  if (!nodeSel) return;
  const placed = [];
  const items = [];
  nodeSel.each(function (d) {
    if (isHidden(d)) return;
    const el = this;
    const important = el.classList.contains("focused") || el.classList.contains("in-group") ||
      el.classList.contains("in-work") || el.classList.contains("impacted");
    items.push({ el, d, pri: (important ? 1000 : 0) + (d.degree || 0) });
  });
  items.sort((a, b) => b.pri - a.pri);
  // кружки теж займають місце: підпис, який заліз би під чужий кружок, ховаємо
  const circles = items.map(it => ({ id: it.d.id, x0: X(it.d.x) - 15, x1: X(it.d.x) + 15, y0: Y(it.d.y) - 15, y1: Y(it.d.y) + 15 }));
  items.forEach(it => {
    const b = nodeBox(it.d), x = X(it.d.x), y = Y(it.d.y);
    const r = { x0: x - b.w / 2, x1: x + b.w / 2, y0: y + 16, y1: y + b.bot };
    const hit = p => r.x0 < p.x1 && r.x1 > p.x0 && r.y0 < p.y1 && r.y1 > p.y0;
    const clash = placed.some(hit) || circles.some(c => c.id !== it.d.id && hit(c));
    const show = it.pri >= 1000 || !clash;
    it.el.classList.toggle("label-hidden", !show);
    if (show) placed.push(r);
  });
}

// Листки: люди з одним-єдиним зв'язком. Якщо в хаба таких 3+, вони за замовчуванням
// згорнуті в значок «+N» біля хаба (напр. учні Куїнджі).
const GROUP_COLLAPSE_MAX_DEGREE = 3; // учасник із більшою кількістю зв'язків не ховається в «+N»
function computeCollapsible(nodes, links) {
  const deg = new Map(), nb = new Map();
  links.forEach(l => {
    const a = endpointId(l.source), b = endpointId(l.target);
    deg.set(a, (deg.get(a) || 0) + 1); deg.set(b, (deg.get(b) || 0) + 1);
    nb.set(a, b); nb.set(b, a);
  });
  const leaves = new Map();
  nodes.forEach(n => {
    n.degree = deg.get(n.id) || 0;
    if (n.degree === 1) {
      const hub = nb.get(n.id);
      if (!leaves.has(hub)) leaves.set(hub, []);
      leaves.get(hub).push(n.id);
    }
  });
  const byId = new Map(nodes.map(n => [n.id, n]));
  leaves.forEach((ids, hubId) => {
    const hub = byId.get(hubId);
    if (!hub || ids.length < 3 || hub.degree <= 1) return;
    hub.leafIds = ids;
    ids.forEach(id => { byId.get(id).collapseHub = hubId; });
  });
  // об'єднання: згортаються в учасника з найбільшою кількістю зв'язків («представника»)
  (state.groups || []).forEach(gr => {
    const members = groupMemberIds(gr).map(id => byId.get(id)).filter(Boolean);
    if (members.length < 2) return;
    const rep = members.reduce((a, b) => (b.degree > a.degree ? b : a));
    // згортаємо лише «другорядних» учасників; добре пов'язані (Шевченко, Куліш…) лишаються на графі
    const minor = members.filter(m => m !== rep && m.degree <= GROUP_COLLAPSE_MAX_DEGREE);
    if (!minor.length) return;
    gr.repId = rep.id;
    gr.otherIds = minor.map(m => m.id);
    (rep.repGroups = rep.repGroups || []).push(gr.id);
    minor.forEach(m => { (m.collapseGroups = m.collapseGroups || []).push(gr.id); });
  });
}

// Прихований, якщо його згорнуто кудись (у хаб чи об'єднання) і жодне з них не розгорнуте.
function isHidden(n) {
  if (!n) return false;
  const open = [];
  if (n.collapseHub) open.push(state.expandedHubs.has(n.collapseHub));
  if (state.showGroups && n.collapseGroups) n.collapseGroups.forEach(id => open.push(state.expandedGroups.has(id)));
  return open.length > 0 && !open.some(Boolean);
}

// Хто «представляє» прихованого на графі: учасник-представник об'єднання або хаб.
function visNode(n, byId) {
  if (!n || !isHidden(n)) return n;
  byId = byId || new Map(simulation.nodes().map(x => [x.id, x]));
  const gid = state.showGroups && (n.collapseGroups || [])[0];
  const gr = gid && state.groups.find(x => x.id === gid);
  return (gr && byId.get(gr.repId)) || byId.get(n.collapseHub) || n;
}

// Показати прихованого: розгорнути його об'єднання (або хаб).
function revealNode(n) {
  const gid = state.showGroups && (n.collapseGroups || [])[0];
  if (gid) toggleGroup(gid, true); else expandHub(n.collapseHub);
}

function toggleGroup(id, quiet) {
  restoreForces();
  const gr = state.groups.find(x => x.id === id);
  if (!gr || !gr.repId) return;
  const byId = new Map(simulation.nodes().map(n => [n.id, n]));
  const rep = byId.get(gr.repId);
  const opening = !state.expandedGroups.has(id);
  if (opening) {
    // ті, хто зараз прихований, з'являються біля представника
    const appearing = gr.otherIds.map(x => byId.get(x)).filter(n => n && isHidden(n));
    state.expandedGroups.add(id);
    appearing.forEach((n, i) => { n.y = rep.y + (i + 1) * 34 / (zt.k || 1) * (i % 2 ? -1 : 1); });
  } else {
    state.expandedGroups.delete(id);
    if (state.sel && state.sel.kind === "group" && state.sel.id === id) clearGroupSelection();
  }
  applyCollapse();
  simulation.alpha(0.4).restart();
  if (state.focusId) setFocus(state.focusId);
  if (!quiet && opening) {
    setTimeout(() => focusOn([rep, ...gr.otherIds.map(x => byId.get(x))], rep), 350);
  }
  if (state.sel && state.sel.kind === "group" && state.sel.id === id) showGroupCard(gr);
  if (state.sel && state.sel.kind === "person" && state.sel.id === gr.repId) showCard(rep);
  saveViewSoon();
}

// Кнопка в картці об'єднання та в картці представника
function groupToggleHtml(gr) {
  if (!gr.repId || !state.showGroups) return "";
  const open = state.expandedGroups.has(gr.id);
  const names = gr.otherIds.map(id => fieldDisplay(state.personsById.get(id).name)).join(", ");
  return `<div class="field-row plain"><a href="#" class="hub-toggle" data-group="${gr.id}">${open ? "▾ Згорнути об'єднання на графі" : "▸ Показати учасників на графі"} (${gr.otherIds.length}): ${names}</a></div>`;
}

function applyCollapse() {
  if (!nodeSel) return;
  nodeSel.classed("collapsed", d => isHidden(d));
  lifelineSel.classed("collapsed", d => isHidden(d));
  linkGroupSel.classed("collapsed", d => isHidden(d.source) || isHidden(d.target));
  if (worksLayer) {
    const byId = new Map(simulation.nodes().map(n => [n.id, n]));
    worksLayer.selectAll("g.work").classed("collapsed", d => isHidden(byId.get(d.person)));
  }
  nodeSel.select(".collapse-badge text").text(d => state.expandedHubs.has(d.id) ? "−" : "+" + d.leafIds.length);
  nodeSel.select(".collapse-badge title").text(d => state.expandedHubs.has(d.id)
    ? "Згорнути пов'язаних" : `Показати ще ${d.leafIds.length}: ` + d.leafIds.map(id => fieldDisplay(state.personsById.get(id).name)).join(", "));
  nodeSel.classed("hub-expanded", d => state.expandedHubs.has(d.id));
  nodeSel.selectAll(".group-badge")
    .attr("display", state.showGroups ? null : "none")
    .classed("open", gr => state.expandedGroups.has(gr.id));
  nodeSel.selectAll(".group-badge text").text(gr => state.expandedGroups.has(gr.id) ? "−" : "+" + gr.otherIds.length);
  nodeSel.selectAll(".group-badge title").text(gr => state.expandedGroups.has(gr.id)
    ? `Згорнути: ${fieldDisplay(gr.name)}`
    : `${fieldDisplay(gr.name)}: показати ще ${gr.otherIds.length} — ` + gr.otherIds.map(id => fieldDisplay(state.personsById.get(id).name)).join(", "));
  nodeSel.selectAll(".group-ring")
    .attr("display", gr => state.showGroups && !state.expandedGroups.has(gr.id) ? null : "none");
}

function expandHub(id) {
  if (!id || state.expandedHubs.has(id)) return;
  toggleHub(id, true);
}

function toggleHub(id, quiet) {
  restoreForces();
  const hub = simulation.nodes().find(n => n.id === id);
  if (!hub) return;
  const opening = !state.expandedHubs.has(id);
  if (opening) {
    state.expandedHubs.add(id);
    // листки з'являються біля хаба, а не з кута екрана
    hub.leafIds.forEach((lid, i) => {
      const n = simulation.nodes().find(x => x.id === lid);
      if (n && (n.y == null || !isFinite(n.y))) n.y = hub.y;
      if (n) n.y = hub.y + (i - (hub.leafIds.length - 1) / 2) * 30 / (zt.k || 1);
    });
  } else state.expandedHubs.delete(id);
  applyCollapse();
  simulation.alpha(0.5).restart();
  if (state.focusId) setFocus(state.focusId);
  if (!quiet && opening) {
    const pts = [hub, ...hub.leafIds.map(lid => simulation.nodes().find(x => x.id === lid))];
    setTimeout(() => focusOn(pts, hub), 350); // після того, як симуляція розсуне листки
  }
  if (state.sel && state.sel.kind === "person" && state.sel.id === id) {
    showCard(hub); // оновити кнопку в картці
  }
  saveViewSoon();
}

// Кнопка в картці хаба: «Показати / сховати пов'язаних (N)»
function hubToggleHtml(p) {
  const hub = simulation && simulation.nodes().find(n => n.id === p.id);
  if (!hub || !hub.leafIds) return "";
  const open = state.expandedHubs.has(p.id);
  const names = hub.leafIds.map(id => fieldDisplay(state.personsById.get(id).name)).join(", ");
  return `<div class="field-row plain"><a href="#" class="hub-toggle" data-hub="${p.id}">${open ? "▾ Згорнути на графі" : "▸ Показати на графі"} (${hub.leafIds.length}): ${names}</a></div>`;
}

// Перемикачі «Лінії життя» і «Зв'язки»
function applyLineToggles() {
  const g = document.getElementById("graph");
  g.classList.toggle("no-lifelines", !state.showLifelines);
  g.classList.toggle("no-links", !state.showLinks);
  document.getElementById("lifelines-toggle").classList.toggle("active", state.showLifelines);
  document.getElementById("links-toggle").classList.toggle("active", state.showLinks);
}
document.getElementById("lifelines-toggle").addEventListener("click", () => {
  state.showLifelines = !state.showLifelines; applyLineToggles(); saveViewSoon();
});
document.getElementById("links-toggle").addEventListener("click", () => {
  state.showLinks = !state.showLinks; applyLineToggles(); saveViewSoon();
});

// Запам'ятовування: камера, розкладка, вибір, розгорнуті групи, перемикачі.
// Лише в цьому браузері (localStorage); якщо сховище недоступне — просто не запам'ятовуємо.
const VIEW_KEY = "graphView-v1";
let saveTimer = null;
function rememberSel(kind, id) {
  state.sel = kind ? { kind, id } : null;
  saveViewSoon();
}
function saveViewSoon() {
  if (state.restoring) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(VIEW_KEY, JSON.stringify({
        t: { x: zt.x, y: zt.y, k: zt.k },
        layout: state.layout,
        sel: state.sel,
        expanded: [...state.expandedHubs],
        groups: [...state.expandedGroups],
        magnet: state.magnet,
        lifelines: state.showLifelines,
        links: state.showLinks,
      }));
    } catch (e) { /* без збереження */ }
  }, 400);
}
function restoreView() {
  let v = null;
  try { v = JSON.parse(localStorage.getItem(VIEW_KEY) || "null"); } catch (e) { v = null; }
  if (!v || typeof v !== "object") { applyLineToggles(); return; }
  state.restoring = true;
  try {
    if (typeof v.lifelines === "boolean") state.showLifelines = v.lifelines;
    if (typeof v.links === "boolean") state.showLinks = v.links;
    applyLineToggles();
    (v.expanded || []).forEach(id => { if (simulation.nodes().some(n => n.id === id && n.leafIds)) state.expandedHubs.add(id); });
    if (MAGNETS.includes(v.magnet) && v.magnet !== state.magnet) { state.magnet = v.magnet; applyMagnet(); }
    (v.groups || []).forEach(id => { if ((state.groups || []).some(g => g.id === id && g.repId)) state.expandedGroups.add(id); });
    applyCollapse();
    if (v.layout === "free" || v.layout === "timeline") { if (v.layout !== state.layout) setLayout(v.layout); }
    if (v.t && [v.t.x, v.t.y, v.t.k].every(Number.isFinite)) {
      svg.call(zoomBehavior.transform, d3.zoomIdentity.translate(v.t.x, v.t.y).scale(v.t.k));
    }
    const s = v.sel;
    if (s && s.id) {
      if (s.kind === "person") { const n = simulation.nodes().find(x => x.id === s.id); if (n) selectPerson(n); }
      else if (s.kind === "event" && state.events.some(e => e.id === s.id)) toggleEvent(s.id);
      else if (s.kind === "group") { const gr = (state.groups || []).find(x => x.id === s.id); if (gr) selectGroup(gr); }
      else if (s.kind === "work") { const w = (state.works || []).find(x => x.id === s.id); if (w) selectWork(w); }
    }
  } catch (e) { console.warn("restoreView", e); }
  state.restoring = false;
  saveViewSoon();
}

async function main() {
  const status = document.getElementById("status");
  try {
    await loadData();
    buildFilters();
    initGraph();
    restoreView();
    status.textContent = `${state.persons.length} осіб · ${state.edges.length} зв'язків`;
  } catch (err) {
    status.textContent = "Помилка завантаження даних: " + err.message +
      " (запустіть локальний http-сервер у корені проєкту)";
    console.error(err);
  }
}

main();
