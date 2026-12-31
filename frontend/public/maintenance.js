// Temporary public UI closure. Set false and redeploy to reopen TikTok HD.
// This is not an API authorization mechanism. No URL or storage override.
const TIKTOK_MAINTENANCE_MODE = true;
function tiktokMaintenanceActive() {
  return TIKTOK_MAINTENANCE_MODE && page === 'tt';
}
function updateTikTokTapeGeometry() {
  const overlay = document.getElementById('tt-maintenance-notice');
  if (!overlay) return;
  const { width, height } = overlay.getBoundingClientRect();
  // Both tapes run corner-to-corner, regardless of viewport aspect ratio.
  overlay.style.setProperty('--tt-tape-length', Math.hypot(width, height) + 'px');
  overlay.style.setProperty('--tt-tape-angle', Math.atan2(height, width) * 180 / Math.PI + 'deg');
}
window.addEventListener('resize', updateTikTokTapeGeometry);
window.visualViewport?.addEventListener('resize', updateTikTokTapeGeometry);
function applyTikTokMaintenance() {
  document.getElementById('tt-maintenance-notice')?.remove();
  if (!tiktokMaintenanceActive()) return;
  const overlay = document.createElement('div');
  overlay.id = 'tt-maintenance-notice';
  overlay.className = 'tt-maintenance-overlay';
  overlay.setAttribute('role', 'status');
  const labels = [
    ['tt-tape-back', tr('MAINTENANCE MODE', 'MOD PENYELENGGARAAN')],
    ['tt-tape-front', tr('NOT AVAILABLE YET', 'BELUM BOLEH DIGUNAKAN')]
  ];
  for (const [name, label] of labels) {
    const tape = document.createElement('div');
    tape.className = 'tt-maintenance-tape ' + name;
    const text = document.createElement('strong');
    text.textContent = label;
    tape.append(text);
    overlay.append(tape);
  }
  const checker = app.querySelector('.checker-entry');
  for (const child of app.children) {
    if (child.matches('.premium-brand, .checker-entry, .smart-browser-notice')) continue;
    child.classList.add('tt-maintenance-locked');
    child.inert = true;
    for (const control of child.querySelectorAll('button, input, select, textarea')) {
      control.disabled = true;
    }
  }
  // Keep the checker readily accessible without scrolling through the closed page.
  if (checker) (app.querySelector('.smart-browser-notice') || app.querySelector('.premium-brand')).after(checker);
  document.body.append(overlay);
  updateTikTokTapeGeometry();
}
