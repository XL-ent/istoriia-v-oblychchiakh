// Граф історії України — статична D3-візуалізація.
// Читає /data/*.json напряму через fetch (потрібен локальний http-сервер,
// бо file:// блокує fetch у більшості браузерів).

const DATA_DIR = "../data/";

const COLORS = {
  green: "#3ecf6a",
  yellow: "#e0b83e",
  red: "#e05a4e",
  none: "#5b6272",
};

const state = {
  persons: [],
  edges: [],
  epochs: [],
  sources: [],
  sourcesById: new Map(),
  personsById: new Map(),
  activeEpochs: new Set(),
  activeTags: new Set(),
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
  const [persons, edges, epochs, sources] = await Promise.all([
    fetch(DATA_DIR + "persons.json").then(r => r.json()),
    fetch(DATA_DIR + "edges.json").then(r => r.json()),
    fetch(DATA_DIR + "epochs.json").then(r => r.json()),
    fetch(DATA_DIR + "sources.json").then(r => r.json()),
  ]);
  state.persons = persons;
  state.edges = edges;
  state.epochs = epochs;
  state.sources = sources;
  state.sourcesById = new Map(sources.map(s => [s.id, s]));
  state.personsById = new Map(persons.map(p => [p.id, p]));
}

function buildFilters() {
  const epochBox = document.getElementById("epoch-filters");
  const epochById = new Map(state.epochs.map(e => [e.id, e]));
  const usedEpochIds = new Set();
  state.persons.forEach(p => (p.epochs || []).forEach(id => usedEpochIds.add(id)));

  const epochList = state.epochs.filter(e => usedEpochIds.has(e.id));
  // якщо ще нема персон із епохами, показуємо всі відомі епохи, щоб фільтр не був порожнім
  const epochsToShow = epochList.length ? epochList : state.epochs;

  epochsToShow.forEach(ep => {
    const chip = document.createElement("button");
    chip.className = "chip";
    chip.textContent = fieldDisplay(ep.name) || ep.id;
    chip.dataset.id = ep.id;
    chip.addEventListener("click", () => {
      if (state.activeEpochs.has(ep.id)) {
        state.activeEpochs.delete(ep.id);
        chip.classList.remove("active");
      } else {
        state.activeEpochs.add(ep.id);
        chip.classList.add("active");
      }
      applyFilters();
    });
    epochBox.appendChild(chip);
  });

  const tagBox = document.getElementById("tag-filters");
  const tagSet = new Set();
  state.persons.forEach(p => (p.tags || []).forEach(t => tagSet.add(t)));
  if (tagSet.size === 0) {
    const note = document.createElement("div");
    note.className = "empty-note";
    note.textContent = "поки немає тегів у даних";
    tagBox.appendChild(note);
  }
  [...tagSet].sort().forEach(tag => {
    const chip = document.createElement("button");
    chip.className = "chip";
    chip.textContent = tag;
    chip.addEventListener("click", () => {
      if (state.activeTags.has(tag)) {
        state.activeTags.delete(tag);
        chip.classList.remove("active");
      } else {
        state.activeTags.add(tag);
        chip.classList.add("active");
      }
      applyFilters();
    });
    tagBox.appendChild(chip);
  });
}

let simulation, svg, g, linkSel, linkGroupSel, linkLabelSel, nodeSel;
const width = () => document.getElementById("graph-wrap").clientWidth;
const height = () => document.getElementById("graph-wrap").clientHeight;

function nodeColor(p) {
  return COLORS[p.confidence] || COLORS.none;
}

function edgeColor(e) {
  return COLORS[e.confidence] || COLORS.none;
}

function personMatchesFilters(p) {
  if (state.activeEpochs.size > 0) {
    const has = (p.epochs || []).some(id => state.activeEpochs.has(id));
    if (!has) return false;
  }
  if (state.activeTags.size > 0) {
    const has = (p.tags || []).some(t => state.activeTags.has(t));
    if (!has) return false;
  }
  return true;
}

function applyFilters() {
  const visibleIds = new Set(state.persons.filter(personMatchesFilters).map(p => p.id));

  nodeSel.style("display", d => visibleIds.has(d.id) ? null : "none");
  linkGroupSel.style("display", d => {
    const fromId = typeof d.source === "object" ? d.source.id : d.source;
    const toId = typeof d.target === "object" ? d.target.id : d.target;
    return visibleIds.has(fromId) && visibleIds.has(toId) ? null : "none";
  });
}

function initGraph() {
  svg = d3.select("#graph")
    .attr("width", width())
    .attr("height", height());

  // наконечники стрілок для спрямованих зв'язків (directed: true), по одному на колір достовірності
  const defs = svg.append("defs");
  Object.entries({ ...COLORS }).forEach(([key, color]) => {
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

  const zoomLayer = svg.append("g");
  svg.call(d3.zoom().scaleExtent([0.2, 4]).on("zoom", (event) => {
    zoomLayer.attr("transform", event.transform);
  }));

  g = zoomLayer;

  const nodes = state.persons.map(p => ({ ...p }));
  const nodeIds = new Set(nodes.map(n => n.id));
  const links = state.edges
    .filter(e => nodeIds.has(e.from) && nodeIds.has(e.to))
    .map(e => ({ ...e, source: e.from, target: e.to }));

  simulation = d3.forceSimulation(nodes)
    .force("link", d3.forceLink(links).id(d => d.id).distance(130).strength(0.4))
    .force("charge", d3.forceManyBody().strength(-220))
    .force("center", d3.forceCenter(width() / 2, height() / 2))
    .force("collide", d3.forceCollide(26));

  const linkGroup = g.append("g")
    .attr("class", "links")
    .selectAll("g")
    .data(links)
    .join("g")
    .attr("class", "link-group")
    .style("cursor", "pointer")
    .on("click", (event, d) => showEdgeCard(d));

  // тонка видима лінія
  linkGroup.append("line")
    .attr("class", d => "link" + (d.confidence === "red" ? " confidence-red" : ""))
    .attr("stroke", d => edgeColor(d))
    .attr("stroke-width", 1.5)
    .attr("marker-end", d => d.directed ? `url(#arrow-${COLORS[d.confidence] ? d.confidence : "none"})` : null);

  // невидима широка лінія поверх - зручніша ціль для кліку мишкою
  linkGroup.append("line")
    .attr("class", "link-hitarea")
    .attr("stroke", "transparent")
    .attr("stroke-width", 14);

  // підпис типу зв'язку посередині ребра (родина, конфлікт, співпраця...)
  linkGroup.append("text")
    .attr("class", "link-label")
    .attr("text-anchor", "middle")
    .attr("dy", -4)
    .text(d => (d.type || "").replace(/_/g, " "));

  linkSel = linkGroup.selectAll("line");
  linkLabelSel = linkGroup.selectAll("text.link-label");
  linkGroupSel = linkGroup;

  const nodeGroup = g.append("g")
    .attr("class", "nodes")
    .selectAll("g")
    .data(nodes)
    .join("g")
    .attr("class", "node")
    .call(drag(simulation))
    .on("click", (event, d) => showCard(d));

  nodeGroup.append("circle")
    .attr("r", 14)
    .attr("fill", d => nodeColor(d));

  nodeGroup.append("text")
    .attr("text-anchor", "middle")
    .attr("dy", 26)
    .text(d => fieldDisplay(d.name) || d.id);

  nodeSel = nodeGroup;

  simulation.on("tick", () => {
    linkSel
      .attr("x1", d => d.source.x)
      .attr("y1", d => d.source.y)
      .attr("x2", d => d.target.x)
      .attr("y2", d => d.target.y);
    linkLabelSel
      .attr("x", d => (d.source.x + d.target.x) / 2)
      .attr("y", d => (d.source.y + d.target.y) / 2);
    nodeSel.attr("transform", d => `translate(${d.x},${d.y})`);
  });

  window.addEventListener("resize", () => {
    svg.attr("width", width()).attr("height", height());
    simulation.force("center", d3.forceCenter(width() / 2, height() / 2));
    simulation.alpha(0.3).restart();
  });
}

function drag(sim) {
  function dragstarted(event, d) {
    if (!event.active) sim.alphaTarget(0.3).restart();
    d.fx = d.x;
    d.fy = d.y;
  }
  function dragged(event, d) {
    d.fx = event.x;
    d.fy = event.y;
  }
  function dragended(event, d) {
    if (!event.active) sim.alphaTarget(0);
    d.fx = null;
    d.fy = null;
  }
  return d3.drag().on("start", dragstarted).on("drag", dragged).on("end", dragended);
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

  const epochNames = (p.epochs || []).map(id => {
    const ep = state.epochs.find(e => e.id === id);
    return ep ? fieldDisplay(ep.name) : id;
  }).join(", ");

  const nameSup = isFieldFilled(p.name) ? srcSup(p.name.sources) : "";

  content.innerHTML = `
    <h2>${fieldDisplay(p.name) || p.id}${nameSup}</h2>
    <div class="card-sub">${confBadge(p.confidence)}${epochNames ? " · " + epochNames : ""}</div>
    ${renderCompactRow("", bornText, bornConf, bornSources, null)}
    ${renderCompactRow("", deathText, deathConf, deathSources, null)}
    ${renderField("обставини смерті", p.death_circumstances)}
    ${renderField("опис", p.summary)}
    ${rolesHtml}
    ${(p.tags || []).length ? `<div class="field-row plain"><span class="field-label">теги</span> <span class="field-value">${p.tags.join(", ")}</span></div>` : ""}
    ${renderSourcesFooter()}
  `;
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

document.getElementById("card-close").addEventListener("click", () => {
  document.getElementById("card").classList.remove("visible");
});

async function main() {
  const status = document.getElementById("status");
  try {
    await loadData();
    buildFilters();
    initGraph();
    status.textContent = `${state.persons.length} осіб · ${state.edges.length} зв'язків`;
  } catch (err) {
    status.textContent = "Помилка завантаження даних: " + err.message +
      " (запустіть локальний http-сервер у корені проєкту)";
    console.error(err);
  }
}

main();
