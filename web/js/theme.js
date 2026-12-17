// Runs before the first paint: a theme chosen with the button wins, else the system setting.
(function () {
  var pick = null;
  try { pick = localStorage.getItem("vero-theme"); } catch (e) {}
  if (pick === "light" || pick === "dark") document.documentElement.setAttribute("data-theme", pick);
})();
