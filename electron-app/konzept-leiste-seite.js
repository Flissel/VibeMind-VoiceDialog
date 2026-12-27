// Leiste ueber einem gezeichneten Konzept: Titel setzen (nur Text), Knoepfe an den Hauptprozess.
(function () {
  const api = window.konzeptLeiste;
  if (!api) return;
  document.getElementById('lesefassung').addEventListener('click', () => api.lesefassung());
  document.getElementById('graph').addEventListener('click', () => api.imGraphen());
  const notiz = document.getElementById('notiz');
  notiz.addEventListener('click', () => api.notiz());
  const video = document.getElementById('video');
  video.addEventListener('click', () => api.video());
  api.beiStand((stand) => {
    document.getElementById('titel').textContent = stand.titel;
    notiz.hidden = stand.notiz !== true;
    video.hidden = stand.video !== true;
    // Neben Rowboats Liste stehen Titel und „Im Graphen zeigen“ schon in Rowboats Zeile darueber.
    document.getElementById('kopf').hidden = stand.eingepasst === true;
    document.getElementById('graph').hidden = stand.eingepasst === true;
  });
})();
