// Кнопка ☰: ховає / показує ліву панель.
// На телефоні (≤700px) панель за замовчуванням схована і відкривається поверх графа.
// На комп'ютері стан запам'ятовується в браузері.
(function () {
  const KEY = "sidebarCollapsed";
  const mobile = () => window.matchMedia("(max-width: 700px)").matches;
  const btn = document.getElementById("sidebar-toggle");

  function readSaved() {
    try { return localStorage.getItem(KEY); } catch (e) { return null; }
  }
  function save(v) {
    try { localStorage.setItem(KEY, v ? "1" : "0"); } catch (e) { /* без збереження */ }
  }

  function apply(collapsed, persist) {
    document.body.classList.toggle("sidebar-collapsed", collapsed);
    btn.setAttribute("aria-expanded", String(!collapsed));
    btn.title = collapsed ? "Показати панель" : "Сховати панель";
    btn.textContent = collapsed ? "☰" : "✕";
    if (persist && !mobile()) save(collapsed);
    // На комп'ютері ширина графа змінюється — перерахувати розкладку.
    if (!mobile()) window.dispatchEvent(new Event("resize"));
  }

  const saved = readSaved();
  apply(mobile() ? true : saved === "1", false);

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    apply(!document.body.classList.contains("sidebar-collapsed"), true);
  });

  // На телефоні вибір фільтра не закриває панель, але тап по графу — закриває.
  document.getElementById("graph").addEventListener("pointerdown", () => {
    if (mobile() && !document.body.classList.contains("sidebar-collapsed")) apply(true, false);
  });
})();
