/**
 * Line art extraction for js/lineart.js: any image -> pure black lines on transparency.
 * Same idea as the manual Photoshop route (brightness to minimum, delete the background),
 * done by threshold. No DOM; checked by .verify/lineart-core.test.js.
 */
(function (root) {
  'use strict';

  // Brightness 0-255 per pixel, transparent areas count as white paper.
  function luminance(px, w, h) {
    var n = w * h, out = new Uint8Array(n);
    for (var i = 0; i < n; i++) {
      var j = i * 4, l = 0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2];
      out[i] = Math.round(255 - (px[j + 3] / 255) * (255 - l));
    }
    return out;
  }

  // Otsu: the cut that best splits the histogram into ink and paper.
  function otsu(L) {
    var hist = new Float64Array(256), n = L.length, sum = 0, i;
    for (i = 0; i < n; i++) hist[L[i]]++;
    for (i = 0; i < 256; i++) sum += i * hist[i];
    var wB = 0, sumB = 0, best = 0, cut = 128;
    for (i = 0; i < 256; i++) {
      wB += hist[i];
      if (!wB) continue;
      var wF = n - wB;
      if (!wF) break;
      sumB += i * hist[i];
      var d = sumB / wB - (sum - sumB) / wF, v = wB * wF * d * d;
      if (v > best) { best = v; cut = i + 1; }
    }
    return cut;
  }

  // One pass of a box blur along rows (step 1) or columns (step w), edges clamped.
  function boxPass(src, dst, w, h, r, alongRows) {
    var lines = alongRows ? h : w, len = alongRows ? w : h, step = alongRows ? 1 : w;
    for (var a = 0; a < lines; a++) {
      var base = alongRows ? a * w : a, s = 0, k;
      for (k = 0; k <= Math.min(r, len - 1); k++) s += src[base + k * step];
      for (k = 0; k < len; k++) {
        var lo = k - r - 1, hi = k + r;
        if (hi < len && k > 0) s += src[base + hi * step];
        if (lo >= 0) s -= src[base + lo * step];
        dst[base + k * step] = s / (Math.min(len - 1, hi) - Math.max(0, lo + 1) + 1);
      }
    }
  }

  // Uneven paper (photos, scans, shadows): divide by the local average so the
  // background becomes white everywhere. Large solid black areas fade with it.
  function flatten(L, w, h) {
    var r = Math.max(8, Math.round(Math.max(w, h) / 20));
    var tmp = new Float32Array(L.length), mean = new Float32Array(L.length), out = new Uint8Array(L.length);
    boxPass(L, tmp, w, h, r, true);
    boxPass(tmp, mean, w, h, r, false);
    for (var i = 0; i < L.length; i++) out[i] = Math.min(255, Math.round(L[i] * 255 / Math.max(mean[i], 1)));
    return out;
  }

  // Ink alpha 0-255: darker than the threshold = black. `soft` keeps a 24-level ramp
  // so edges stay smooth instead of jagged.
  function inkAlpha(L, threshold, soft) {
    var a = new Uint8Array(L.length);
    for (var i = 0; i < L.length; i++) {
      a[i] = soft ? Math.max(0, Math.min(255, Math.round((threshold + 12 - L[i]) * 255 / 24)))
        : (L[i] < threshold ? 255 : 0);
    }
    return a;
  }

  function clear(a, blob) {
    for (var b = 0; b < blob.length; b++) a[blob[b]] = 0;
  }

  // Drop ink blobs smaller than minArea pixels (8-connected, so thin diagonals survive).
  function despeckle(a, w, h, minArea) {
    if (minArea <= 1) return a;
    eachBlob(a, w, h, function (blob) { if (blob.length < minArea) clear(a, blob); });
    return a;
  }

  // Drop blobs that lie entirely within `margin` px of the edges: screenshot borders, frames,
  // cut-off rules. A drawing that merely runs off the edge has pixels further in and stays.
  function clearEdges(a, w, h, margin) {
    eachBlob(a, w, h, function (blob) {
      for (var b = 0; b < blob.length; b++) {
        var x = blob[b] % w, y = (blob[b] - x) / w;
        if (x >= margin && y >= margin && x < w - margin && y < h - margin) return;
      }
      clear(a, blob);
    });
    return a;
  }

  // Call cb(pixelIndices) for each 8-connected ink blob. The array is reused between calls.
  function eachBlob(a, w, h, cb) {
    var n = w * h, seen = new Uint8Array(n), stack = new Int32Array(n), blob = [];
    for (var s = 0; s < n; s++) {
      if (!a[s] || seen[s]) continue;
      var top = 0;
      blob.length = 0;
      stack[top++] = s;
      seen[s] = 1;
      while (top) {
        var p = stack[--top], x = p % w, y = (p - x) / w;
        blob.push(p);
        for (var dy = -1; dy <= 1; dy++) {
          var yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (var dx = -1; dx <= 1; dx++) {
            var xx = x + dx, q = yy * w + xx;
            if (xx < 0 || xx >= w || seen[q] || !a[q]) continue;
            seen[q] = 1;
            stack[top++] = q;
          }
        }
      }
      cb(blob);
    }
  }

  // Alpha -> RGBA: black everywhere, opacity = ink.
  function toRgba(a) {
    var px = new Uint8ClampedArray(a.length * 4);
    for (var i = 0; i < a.length; i++) px[i * 4 + 3] = a[i];
    return px;
  }

  var api = { luminance: luminance, otsu: otsu, flatten: flatten, inkAlpha: inkAlpha, despeckle: despeckle, clearEdges: clearEdges, toRgba: toRgba };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LineArtCore = api;
})(this);
