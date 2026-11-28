/**
 * Web Toolbox — Line Art
 * Turn any image into pure black lines: transparent PNG or white-background JPG.
 * The pixel work lives in js/lineart-core.js.
 */
(function () {
  'use strict';

  var C = window.LineArtCore;
  // ponytail: caps the working size so a 50 MP photo stays responsive; raise if prints need more.
  var MAX_SIDE = 4096;

  var drop = document.getElementById('laDrop');
  var input = document.getElementById('laInput');
  var result = document.getElementById('laResult');
  var media = document.getElementById('laMedia');
  var thr = document.getElementById('laThreshold');
  var thrValue = document.getElementById('laThresholdValue');
  var speck = document.getElementById('laSpeck');
  var speckValue = document.getElementById('laSpeckValue');
  var flat = document.getElementById('laFlatten');
  var soft = document.getElementById('laSoft');
  var edges = document.getElementById('laEdges');
  var eraser = document.getElementById('laErase');
  var brush = document.getElementById('laBrush');
  var brushValue = document.getElementById('laBrushValue');
  var undoBtn = document.getElementById('laUndo');

  var src = null;    // { w, h, L, flat, name }
  var base = null;   // ink alpha from the settings, before hand erasing
  var mask = null;   // 1 = erased by hand; kept across setting changes
  var strokes = [];  // per stroke, the mask indices it newly set (for undo)
  var stroke = null, last = null;
  var out = document.createElement('canvas');
  var ctx = out.getContext('2d');
  var ring = document.createElement('div');
  ring.className = 'la-ring';
  ring.hidden = true;
  var pending = false;

  function t(key, fallback) {
    var v = typeof window.t === 'function' ? window.t(key) : key;
    return v && v !== key ? v : fallback;
  }

  function lum() {
    if (!flat.checked) return src.L;
    return src.flat || (src.flat = C.flatten(src.L, src.w, src.h));
  }

  function autoThreshold() {
    thr.value = Math.max(60, Math.min(220, C.otsu(lum())));
  }

  function render() {
    pending = false;
    if (!src) return;
    thrValue.textContent = thr.value;
    speckValue.textContent = speck.value;
    base = C.inkAlpha(lum(), +thr.value, soft.checked);
    C.despeckle(base, src.w, src.h, +speck.value);
    if (edges.checked) C.clearEdges(base, src.w, src.h, Math.max(3, Math.round(Math.min(src.w, src.h) * 0.02)));
    paint();
  }

  function paint() {
    var px = C.toRgba(base);
    for (var i = 0; i < mask.length; i++) if (mask[i]) px[i * 4 + 3] = 0;
    out.width = src.w;
    out.height = src.h;
    ctx.putImageData(new ImageData(px, src.w, src.h), 0, 0);
    undoBtn.disabled = !strokes.length;
  }

  function schedule() {
    if (!pending) { pending = true; requestAnimationFrame(render); }
  }

  function load(file) {
    if (!file || !file.type.startsWith('image/')) return;
    createImageBitmap(file).then(function (bmp) {
      var s = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      var w = Math.max(1, Math.round(bmp.width * s)), h = Math.max(1, Math.round(bmp.height * s));
      var c = document.createElement('canvas');
      c.width = w;
      c.height = h;
      var cx = c.getContext('2d', { willReadFrequently: true });
      cx.drawImage(bmp, 0, 0, w, h);
      bmp.close();
      var name = file.name && file.name !== 'image.png' ? file.name.replace(/\.[^.]+$/, '') : 'image';
      src = { w: w, h: h, L: C.luminance(cx.getImageData(0, 0, w, h).data, w, h), flat: null, name: name + '-lineart' };
      mask = new Uint8Array(w * h);
      strokes = [];
      autoThreshold();
      render();
      media.replaceChildren(out, ring);
      result.hidden = false;
      document.body.classList.add('is-working');
    }, function () {
      var el = document.getElementById('toast');
      el.textContent = t('la_load_fail', 'Could not read this image.');
      el.classList.add('is-visible');
      setTimeout(function () { el.classList.remove('is-visible'); }, 2200);
    });
  }

  // ---------- Eraser ----------

  // Pointer -> image pixels; k = image pixels per screen pixel.
  function toImage(e) {
    var r = out.getBoundingClientRect(), k = out.width / r.width;
    return { x: (e.clientX - r.left) * k, y: (e.clientY - r.top) * k, k: k };
  }

  // Mark a disc in the mask and clear it on screen at once; a full repaint waits for undo
  // or a setting change.
  function stamp(x, y, r) {
    var w = src.w, r2 = r * r;
    var y1 = Math.min(src.h - 1, Math.floor(y + r)), x1 = Math.min(w - 1, Math.floor(x + r));
    for (var yy = Math.max(0, Math.ceil(y - r)); yy <= y1; yy++) {
      for (var xx = Math.max(0, Math.ceil(x - r)); xx <= x1; xx++) {
        var i = yy * w + xx;
        if (!mask[i] && (xx - x) * (xx - x) + (yy - y) * (yy - y) <= r2) { mask[i] = 1; stroke.push(i); }
      }
    }
    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }

  // Stamp along the segment so fast drags leave no gaps.
  function stampLine(a, b) {
    var r = Math.max(0.5, brush.value / 2 * b.k);
    var steps = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / (r / 2)));
    for (var s = 1; s <= steps; s++) stamp(a.x + (b.x - a.x) * s / steps, a.y + (b.y - a.y) * s / steps, r);
  }

  function moveRing(e) {
    var m = media.getBoundingClientRect(), d = +brush.value;
    ring.style.width = ring.style.height = d + 'px';
    ring.style.left = (e.clientX - m.left - d / 2) + 'px';
    ring.style.top = (e.clientY - m.top - d / 2) + 'px';
  }

  function endStroke() {
    if (!stroke) return;
    if (stroke.length) strokes.push(stroke);
    stroke = null;
    undoBtn.disabled = !strokes.length;
  }

  function undo() {
    var s = strokes.pop();
    if (!s) return;
    for (var i = 0; i < s.length; i++) mask[s[i]] = 0;
    paint();
  }

  out.addEventListener('pointerdown', function (e) {
    if (!eraser.checked || !src || e.button > 0) return;
    e.preventDefault();
    out.setPointerCapture(e.pointerId);
    stroke = [];
    last = toImage(e);
    stampLine(last, last);
  });
  out.addEventListener('pointermove', function (e) {
    if (eraser.checked && e.pointerType === 'mouse') { ring.hidden = false; moveRing(e); }
    if (!stroke) return;
    var p = toImage(e);
    stampLine(last, p);
    last = p;
  });
  out.addEventListener('pointerup', endStroke);
  out.addEventListener('pointercancel', endStroke);
  out.addEventListener('pointerleave', function () { ring.hidden = true; });

  eraser.addEventListener('change', function () { media.classList.toggle('is-erasing', eraser.checked); });
  brush.addEventListener('input', function () { brushValue.textContent = brush.value; });
  undoBtn.addEventListener('click', undo);
  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && src) { e.preventDefault(); undo(); }
  });

  // ---------- Input and settings ----------

  input.addEventListener('change', function (e) { load(e.target.files[0]); input.value = ''; });
  ['dragenter', 'dragover'].forEach(function (evt) {
    drop.addEventListener(evt, function (e) { e.preventDefault(); drop.classList.add('is-dragover'); });
  });
  ['dragleave', 'drop'].forEach(function (evt) {
    drop.addEventListener(evt, function (e) { e.preventDefault(); drop.classList.remove('is-dragover'); });
  });
  drop.addEventListener('drop', function (e) { load(e.dataTransfer.files[0]); });
  window.addEventListener('paste', function (e) {
    var items = (e.clipboardData && e.clipboardData.items) || [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].type.startsWith('image/')) { e.preventDefault(); load(items[i].getAsFile()); return; }
    }
  });

  thr.addEventListener('input', schedule);
  speck.addEventListener('input', schedule);
  soft.addEventListener('change', schedule);
  edges.addEventListener('change', schedule);
  // The threshold means something different on flattened paper, so pick a fresh one.
  flat.addEventListener('change', function () { if (src) { autoThreshold(); schedule(); } });
  document.getElementById('laAuto').addEventListener('click', function () { if (src) { autoThreshold(); schedule(); } });

  ImageExport.mountActions(document.getElementById('laActions'), function () { return src ? out : null; }, {
    name: function () { return src ? src.name : 'lineart'; },
    skip: ['pdf']
  });
})();
