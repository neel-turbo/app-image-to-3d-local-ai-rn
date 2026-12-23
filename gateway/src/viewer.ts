const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]!);

/**
 * Camera presets: model-viewer camera-orbit is "theta phi radius".
 * theta = turn around the model (0 = front, 90deg = its right side),
 * phi = angle from straight above (0 = top, 90deg = level, 180deg = underneath).
 */
export const VIEW_PRESETS = {
  front: '0deg 90deg auto',
  right: '90deg 90deg auto',
  back: '180deg 90deg auto',
  left: '-90deg 90deg auto',
  top: '0deg 0deg auto',
  bottom: '0deg 180deg auto',
  'three-quarter': '35deg 60deg auto',
} as const;
export type ViewPreset = keyof typeof VIEW_PRESETS | 'reset';

const DEFAULT_ORBIT = '35deg 70deg 105%';

/*
 * Lighting: scanned and photo-coloured models already carry real-world light in
 * their colours, so the scene adds soft, even studio light ("neutral" environment)
 * instead of a second set of strong highlights, and "neutral" tone mapping keeps
 * those colours true (ACES would shift and darken them). Soft contact shadow.
 */

/**
 * What the 3D page may do: run our two scripts, load this gateway's files, and
 * nothing else. No other site can be contacted, even if a model file asks for it.
 * (blob:/data: are model-viewer's own textures, workers and snapshots.)
 */
export const viewerCsp = (nonce: string) =>
  [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'wasm-unsafe-eval'`,
    "style-src 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "connect-src 'self' data: blob:",
    'worker-src blob:',
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');

/**
 * Page rendered inside the Gallery mini app's WebView (and in any browser via a
 * shared link): Google <model-viewer> served locally from the gateway (works with
 * no internet), free orbit over the full sphere (top and underneath included),
 * zoom and pan, view presets, auto-rotate and AR (Scene Viewer on Android,
 * Quick Look on iOS via USDZ).
 *
 * `embed` hides the on-page toolbar: the app draws native buttons and calls
 * `window.threedViewer.view('top')` etc. through the WebView. The page reports
 * back with `ReactNativeWebView.postMessage` (ready / progress / error /
 * interaction / autorotate).
 */
export function viewerHtml(opts: {title: string; glbUrl: string; usdzUrl?: string | null; embed?: boolean; nonce?: string}): string {
  const buttons = (Object.keys(VIEW_PRESETS) as ViewPreset[])
    .concat('reset')
    .map(v => `<button type="button" data-view="${v}">${v === 'three-quarter' ? '3/4' : v[0]!.toUpperCase() + v.slice(1)}</button>`)
    .join('');
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no">
<title>${escapeHtml(opts.title)}</title>
<script type="module" src="/static/model-viewer.min.js"></script>
<style>
  html,body{margin:0;height:100%;background:#141A2A;color:#F2F5FF;font-family:-apple-system,system-ui,sans-serif;overscroll-behavior:none}
  model-viewer{width:100%;height:100%;--poster-color:transparent;touch-action:none}
  .bar{position:fixed;left:0;right:0;bottom:30px;display:flex;flex-wrap:wrap;justify-content:center;gap:6px;padding:0 8px}
  .bar button{font:inherit;font-size:13px;color:#F2F5FF;background:#232B40;border:1px solid #3A4562;border-radius:999px;padding:6px 12px}
  .bar button[aria-pressed="true"]{background:#5B7CFA;border-color:#5B7CFA}
  .bar .dl{font-size:13px;color:#F2F5FF;border:1px solid #5B7CFA;border-radius:999px;padding:6px 12px;text-decoration:none}
  .hint{position:fixed;bottom:8px;width:100%;text-align:center;font-size:12px;color:#A3ADC8}
  .error{position:fixed;top:40%;width:100%;text-align:center;color:#FF8A8A}
  ${opts.embed ? '.bar,.hint{display:none}' : ''}
</style></head>
<body>
<model-viewer id="mv" src="${escapeHtml(opts.glbUrl)}" ${opts.usdzUrl ? `ios-src="${escapeHtml(opts.usdzUrl)}"` : ''}
  alt="${escapeHtml(opts.title)}" camera-controls auto-rotate auto-rotate-delay="0" touch-action="none"
  camera-orbit="${DEFAULT_ORBIT}" min-camera-orbit="auto 0deg auto" max-camera-orbit="auto 180deg auto"
  min-field-of-view="10deg" interpolation-decay="120"
  environment-image="neutral" tone-mapping="neutral" exposure="1" shadow-intensity="0.8" shadow-softness="0.9"
  interaction-prompt="none"
  ar ar-modes="scene-viewer quick-look"></model-viewer>
<div class="bar" role="toolbar" aria-label="Camera views">${buttons}<button type="button" id="spin" aria-pressed="true">Auto-rotate</button><a class="dl" href="${escapeHtml(opts.glbUrl)}" download>Download .glb</a></div>
<div class="hint">Drag to orbit in any direction · pinch to zoom · two fingers to move</div>
<script nonce="${opts.nonce ?? ''}">
(function () {
  var PRESETS = ${JSON.stringify(VIEW_PRESETS)};
  var DEFAULT_ORBIT = ${JSON.stringify(DEFAULT_ORBIT)};
  var mv = document.getElementById('mv');
  var spin = document.getElementById('spin');
  function post(msg) {
    if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(msg));
  }
  function setAutoRotate(on) {
    mv.autoRotate = !!on;
    spin.setAttribute('aria-pressed', on ? 'true' : 'false');
    post({type: 'autorotate', on: !!on});
  }
  function view(name) {
    if (name === 'reset') {
      mv.cameraTarget = 'auto auto auto';
      mv.fieldOfView = 'auto';
      mv.cameraOrbit = DEFAULT_ORBIT;
      return true;
    }
    if (!PRESETS[name]) return false;
    setAutoRotate(false); // a chosen view should stay put
    mv.cameraTarget = 'auto auto auto';
    mv.cameraOrbit = PRESETS[name];
    return true;
  }
  // PNG of what is on screen now, for sharing a picture (sent back as base64).
  function snapshot() {
    mv.toBlob({mimeType: 'image/png', idealAspect: false})
      .then(function (blob) {
        var reader = new FileReader();
        reader.onload = function () { post({type: 'snapshot', data: String(reader.result).split(',')[1] || ''}); };
        reader.onerror = function () { post({type: 'snapshot', error: 'Could not read the picture'}); };
        reader.readAsDataURL(blob);
      })
      .catch(function (e) { post({type: 'snapshot', error: String((e && e.message) || e)}); });
    return true;
  }
  window.threedViewer = {view: view, setAutoRotate: setAutoRotate, snapshot: snapshot};

  document.querySelectorAll('[data-view]').forEach(function (b) {
    b.addEventListener('click', function () { view(b.getAttribute('data-view')); });
  });
  spin.addEventListener('click', function () { setAutoRotate(!mv.autoRotate); });

  // Exploring by hand stops the spin, so the angle you found stays.
  mv.addEventListener('camera-change', function (e) {
    if (e.detail && e.detail.source === 'user-interaction' && mv.autoRotate) setAutoRotate(false);
    // The ground shadow would hide the underside: drop it when looking from below.
    var orbit = mv.getCameraOrbit && mv.getCameraOrbit();
    if (orbit) mv.shadowIntensity = orbit.phi > 1.75 ? 0 : 0.8;
  });
  mv.addEventListener('load', function () { post({type: 'ready'}); });
  mv.addEventListener('progress', function (e) { post({type: 'progress', value: e.detail ? e.detail.totalProgress : null}); });
  mv.addEventListener('error', function () {
    document.body.insertAdjacentHTML('beforeend', '<div class="error">Could not load this model</div>');
    post({type: 'error', message: 'Could not load this model'});
  });
  // Lets the app stop scrolling the screen while a finger is on the model.
  mv.addEventListener('pointerdown', function () { post({type: 'interaction', active: true}); });
  ['pointerup', 'pointercancel'].forEach(function (t) {
    mv.addEventListener(t, function () { post({type: 'interaction', active: false}); });
  });
})();
</script>
</body></html>`;
}
