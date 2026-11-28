// Leiste ueber einem gezeichneten Konzept: Titel setzen (nur Text), Knoepfe an den Hauptprozess.
(function () {
  const api = window.konzeptLeiste;
  if (!api) return;
  document.getElementById('lesefassung').addEventListener('click', () => api.lesefassung());
  document.getElementById('graph').addEventListener('click', () => api.imGraphen());
  api.beiStand((stand) => {
    document.getElementById('titel').textContent = stand.titel;
  });
})();
