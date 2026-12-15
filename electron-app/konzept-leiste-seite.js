// Leiste ueber einem gezeichneten Konzept: Titel setzen (nur Text), Knoepfe an den Hauptprozess.
(function () {
  const api = window.konzeptLeiste;
  if (!api) return;
  document.getElementById('lesefassung').addEventListener('click', () => api.lesefassung());
  document.getElementById('graph').addEventListener('click', () => api.imGraphen());
  const notiz = document.getElementById('notiz');
  notiz.addEventListener('click', () => api.notiz());
  api.beiStand((stand) => {
    document.getElementById('titel').textContent = stand.titel;
    notiz.hidden = stand.notiz !== true;
  });
})();
