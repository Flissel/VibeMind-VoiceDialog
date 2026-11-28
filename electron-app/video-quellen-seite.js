// The buttons of the Video space bar; the main process says which source is shown (video-quellen.js).
(function () {
  'use strict';
  var bridge = window.videoQuellen;
  var laura = document.getElementById('laura');
  var marketing = document.getElementById('marketing');
  var werkbank = document.getElementById('werkbank');
  var hinweis = document.getElementById('hinweis');
  if (!bridge) return;
  laura.addEventListener('click', function () { bridge.waehlen('laura'); });
  marketing.addEventListener('click', function () { bridge.waehlen('marketing'); });
  werkbank.addEventListener('click', function () { bridge.waehlen('werkbank'); });
  bridge.beiStand(function (stand) {
    laura.setAttribute('aria-pressed', String(stand.quelle === 'laura'));
    marketing.setAttribute('aria-pressed', String(stand.quelle === 'marketing'));
    werkbank.setAttribute('aria-pressed', String(stand.quelle === 'werkbank'));
    marketing.disabled = !stand.marketing;
    werkbank.disabled = !stand.marketing;
    hinweis.textContent = stand.marketing ? ({ marketing: 'Reels und Videos aus dem Marketing-Dienst', werkbank: 'Erklärvideos der Video-Werkbank' }[stand.quelle] || '')
      : 'Marketing-Dienst nicht eingerichtet';
  });
})();
