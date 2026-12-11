/**
 * Client-side inline script (Part 1): utilities, tab switching, Plankarta/Illustrationsplan/3D
 * map rendering, comparison slider, pan/zoom, and "Vad gäller här?" inspection.
 */

export const SAMRADSVY_CLIENT_MAP_SCRIPT = `    var rawEl = document.getElementById('samradsvy-data');
    if (!rawEl) return;
    var DATA = JSON.parse(rawEl.textContent || '{}');

    function esc(s) {
      return String(s == null ? '' : s)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function svgEl(tag, attrs) {
      var el = document.createElementNS('http://www.w3.org/2000/svg', tag);
      if (attrs) {
        for (var k in attrs) {
          if (Object.prototype.hasOwnProperty.call(attrs, k)) {
            el.setAttribute(k, String(attrs[k]));
          }
        }
      }
      return el;
    }

    // Flip Y for SVG (SWEREF N increases upward, SVG Y increases downward)
    function polyToPath(poly) {
      var d = '';
      for (var r = 0; r < poly.length; r++) {
        var ring = poly[r];
        if (!ring || ring.length < 2) continue;
        for (var i = 0; i < ring.length; i++) {
          d += (i === 0 ? 'M' : 'L') + ring[i][0] + ' ' + (-ring[i][1]) + ' ';
        }
        d += 'Z ';
      }
      return d;
    }

    function lineToPath(line) {
      var d = '';
      for (var i = 0; i < line.length; i++) {
        d += (i === 0 ? 'M' : 'L') + line[i][0] + ' ' + (-line[i][1]) + ' ';
      }
      return d;
    }

    function ptInRing(px, py, ring) {
      var inside = false;
      for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        var xi = ring[i][0], yi = ring[i][1];
        var xj = ring[j][0], yj = ring[j][1];
        if ((yi > py) !== (yj > py)) {
          var xInt = ((xj - xi) * (py - yi)) / (yj - yi) + xi;
          if (px < xInt) inside = !inside;
        }
      }
      return inside;
    }

    function ptInPoly(px, py, poly) {
      if (!poly || !poly.length || !ptInRing(px, py, poly[0])) return false;
      for (var i = 1; i < poly.length; i++) {
        if (ptInRing(px, py, poly[i])) return false;
      }
      return true;
    }

    function ptSegDist(px, py, ax, ay, bx, by) {
      var dx = bx - ax, dy = by - ay;
      var lenSq = dx * dx + dy * dy;
      var t = lenSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
      return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
    }

    // Tab switching
    var tabBtns = document.querySelectorAll('.sv-tab');
    var panels = document.querySelectorAll('.sv-panel');
    for (var ti = 0; ti < tabBtns.length; ti++) {
      (function(btn) {
        btn.addEventListener('click', function() {
          var target = btn.getAttribute('data-tab');
          for (var a = 0; a < tabBtns.length; a++) {
            tabBtns[a].classList.toggle('active', tabBtns[a] === btn);
          }
          for (var p = 0; p < panels.length; p++) {
            var isMatch = panels[p].getAttribute('data-panel') === target;
            if (isMatch) panels[p].removeAttribute('hidden');
            else panels[p].setAttribute('hidden', '');
          }
          if (target === 'karta' && typeof syncCompareClip === 'function') {
            syncCompareClip();
          }
        });
      })(tabBtns[ti]);
    }

    // Main map rendering + pan/zoom
    var b = DATA.bounds;
    var baseVB = { x: b[0], y: -b[3], w: Math.max(10, b[2] - b[0]), h: Math.max(10, b[3] - b[1]) };
    var vb = { x: baseVB.x, y: baseVB.y, w: baseVB.w, h: baseVB.h };
    var mapSvg = document.getElementById('samrad-map-svg');
    var cmpClipRect = document.getElementById('cmp-clip-rect');
    var currentComparePct = 0;

    function syncCompareClip() {
      if (!gIllu) return;
      var v = Math.max(0, Math.min(100, Number(currentComparePct) || 0));
      if (v <= 0) {
        gIllu.style.display = 'none';
        gIllu.removeAttribute('clip-path');
        return;
      }
      gIllu.style.display = '';
      if (v >= 100) {
        gIllu.removeAttribute('clip-path');
        return;
      }
      if (cmpClipRect && mapSvg) {
        var frac = v / 100;
        var rect = mapSvg.getBoundingClientRect ? mapSvg.getBoundingClientRect() : null;
        var clipRightX;
        if (rect && rect.width > 0 && rect.height > 0 && vb.w > 0 && vb.h > 0) {
          var scale = Math.min(rect.width / vb.w, rect.height / vb.h);
          var offsetX = (rect.width - vb.w * scale) * 0.5;
          clipRightX = vb.x + (frac * rect.width - offsetX) / scale;
        } else {
          clipRightX = vb.x + frac * vb.w;
        }
        var clipLeftX = Math.min(baseVB.x - 1000, vb.x - vb.w);
        var clipTopY = Math.min(baseVB.y - 1000, vb.y - vb.h);
        var clipBottomY = Math.max(baseVB.y + baseVB.h + 1000, vb.y + vb.h * 2);
        cmpClipRect.setAttribute('x', String(clipLeftX));
        cmpClipRect.setAttribute('y', String(clipTopY));
        cmpClipRect.setAttribute('width', String(Math.max(0, clipRightX - clipLeftX)));
        cmpClipRect.setAttribute('height', String(Math.max(0, clipBottomY - clipTopY)));
      }
      gIllu.setAttribute('clip-path', 'url(#cmp-clip)');
    }

    function applyViewBox() {
      if (mapSvg) mapSvg.setAttribute('viewBox', vb.x + ' ' + vb.y + ' ' + vb.w + ' ' + vb.h);
      syncCompareClip();
    }

    var defs = document.getElementById('samrad-map-defs') || svgEl('defs', { id: 'samrad-map-defs' });
    var prickPat = svgEl('pattern', { id: 'pat-prick', width: 2.2, height: 2.2, patternUnits: 'userSpaceOnUse' });
    prickPat.appendChild(svgEl('circle', { cx: 1.1, cy: 1.1, r: 0.35, fill: '#181A1C' }));
    defs.appendChild(prickPat);
    var korsPat = svgEl('pattern', { id: 'pat-kors', width: 3.2, height: 3.2, patternUnits: 'userSpaceOnUse' });
    korsPat.appendChild(svgEl('path', { d: 'M0.6 1.6 L2.6 1.6 M1.6 0.6 L1.6 2.6', stroke: '#181A1C', 'stroke-width': 0.25 }));
    defs.appendChild(korsPat);
    if (mapSvg && !defs.parentNode) mapSvg.insertBefore(defs, mapSvg.firstChild);

    // 1. Render Plankarta layer
    var gPlan = document.getElementById('layer-plankarta');
    if (gPlan) {
      gPlan.appendChild(svgEl('rect', { x: baseVB.x - 500, y: baseVB.y - 500, width: baseVB.w + 1000, height: baseVB.h + 1000, fill: '#F8F9FA' }));
      for (var ai = 0; ai < DATA.anvItems.length; ai++) {
        var anv = DATA.anvItems[ai];
        for (var pi = 0; pi < anv.polys.length; pi++) {
          gPlan.appendChild(svgEl('path', {
            d: polyToPath(anv.polys[pi]),
            fill: anv.fillHex,
            'fill-opacity': anv.fillOpacity,
            'fill-rule': 'evenodd',
            stroke: '#181A1C',
            'stroke-width': Math.max(0.18, baseVB.w * 0.002)
          }));
        }
        var lbl = svgEl('text', {
          x: anv.labelPt[0],
          y: -anv.labelPt[1],
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
          fill: '#181A1C',
          'font-size': Math.max(2.6, Math.min(7, baseVB.w * 0.032)),
          'font-weight': '700',
          'font-family': 'IBM Plex Mono, monospace'
        });
        lbl.textContent = anv.beteckning;
        gPlan.appendChild(lbl);
      }

      for (var ei = 0; ei < DATA.egYtaItems.length; ei++) {
        var eg = DATA.egYtaItems[ei];
        var sym = (eg.symbolTyp || '').toLowerCase();
        var egFill = sym === 'prickmark' ? 'url(#pat-prick)' : (sym === 'korsmark' ? 'url(#pat-kors)' : 'none');
        for (var epi = 0; epi < eg.polys.length; epi++) {
          gPlan.appendChild(svgEl('path', {
            d: polyToPath(eg.polys[epi]),
            fill: egFill,
            'fill-rule': 'evenodd',
            stroke: sym === 'under_mark' || sym === 'ringmark' ? '#525C65' : '#181A1C',
            'stroke-width': Math.max(0.15, baseVB.w * 0.0016),
            'stroke-dasharray': sym === 'under_mark' || sym === 'ringmark' ? '1.6,1.0' : '0.9,0.7'
          }));
        }
      }

      for (var li = 0; li < DATA.egLinjeItems.length; li++) {
        var egl = DATA.egLinjeItems[li];
        for (var lpi = 0; lpi < egl.lines.length; lpi++) {
          gPlan.appendChild(svgEl('path', {
            d: lineToPath(egl.lines[lpi]),
            fill: 'none',
            stroke: '#1F2933',
            'stroke-width': Math.max(0.28, baseVB.w * 0.003)
          }));
        }
      }

      for (var pti = 0; pti < DATA.egPunktItems.length; pti++) {
        var egp = DATA.egPunktItems[pti];
        gPlan.appendChild(svgEl('circle', {
          cx: egp.pt[0],
          cy: -egp.pt[1],
          r: Math.max(0.9, baseVB.w * 0.009),
          fill: '#2E6B55',
          stroke: '#181A1C',
          'stroke-width': Math.max(0.2, baseVB.w * 0.002)
        }));
      }

      for (var pli = 0; pli < DATA.planPolys.length; pli++) {
        gPlan.appendChild(svgEl('path', {
          d: polyToPath(DATA.planPolys[pli]),
          fill: 'none',
          stroke: '#181A1C',
          'stroke-width': Math.max(0.45, baseVB.w * 0.0055),
          'stroke-dasharray': '3.5,1.2'
        }));
      }
    }

    // 2. Render Illustrationsplan layer
    var gIllu = document.getElementById('layer-illustration');
    if (gIllu && DATA.illuData) {
      var ic = DATA.illuData.colors;
      gIllu.appendChild(svgEl('rect', { x: baseVB.x - 500, y: baseVB.y - 500, width: baseVB.w + 1000, height: baseVB.h + 1000, fill: DATA.illuData.paper }));
      for (var yi = 0; yi < DATA.illuData.ytor.length; yi++) {
        var yta = DATA.illuData.ytor[yi];
        var rawPair = Object.prototype.hasOwnProperty.call(ic, yta.typ) ? ic[yta.typ] : null;
        var fallbackPair = Array.isArray(ic.other) && ic.other.length >= 2 ? ic.other : ['#f6f4ee', '#c9c4b9'];
        var pair = Array.isArray(rawPair) && rawPair.length >= 2 ? rawPair : fallbackPair;
        var isBuildingRoof = yta.typ === 'byggnad_illustration' || yta.typ.indexOf('tak') === 0;
        var fillCol = (!Array.isArray(rawPair) || (DATA.illuData.usePlanColors && isBuildingRoof)) && yta.fargHex
          ? yta.fargHex
          : pair[0];
        for (var ypi = 0; ypi < yta.polys.length; ypi++) {
          gIllu.appendChild(svgEl('path', {
            d: polyToPath(yta.polys[ypi]),
            fill: fillCol,
            'fill-rule': 'evenodd',
            stroke: pair[1],
            'stroke-width': Math.max(0.12, baseVB.w * 0.0014)
          }));
        }
      }
      for (var vi = 0; vi < DATA.volumes3d.length; vi++) {
        var vol = DATA.volumes3d[vi];
        if (vol.partType !== 'facade' && vol.partType !== 'korsmark_accessory') continue;
        for (var vpi = 0; vpi < vol.polys.length; vpi++) {
          gIllu.appendChild(svgEl('path', {
            d: polyToPath(vol.polys[vpi]),
            fill: vol.partType === 'korsmark_accessory' ? '#CBD2D9' : (vol.roofHex || ic.building),
            'fill-rule': 'evenodd',
            stroke: '#181A1C',
            'stroke-width': Math.max(0.2, baseVB.w * 0.002)
          }));
        }
      }
      for (var ili = 0; ili < DATA.illuData.linjer.length; ili++) {
        var il = DATA.illuData.linjer[ili];
        for (var ilp = 0; ilp < il.lines.length; ilp++) {
          gIllu.appendChild(svgEl('path', {
            d: lineToPath(il.lines[ilp]),
            fill: 'none',
            stroke: ic.gangvag,
            'stroke-width': Math.max(0.2, baseVB.w * 0.002),
            'stroke-dasharray': '1.2,0.8'
          }));
        }
      }
      for (var ipi = 0; ipi < DATA.illuData.punkter.length; ipi++) {
        var ip = DATA.illuData.punkter[ipi];
        gIllu.appendChild(svgEl('circle', {
          cx: ip.pt[0],
          cy: -ip.pt[1],
          r: Math.max(1.2, ip.radie || 2.8),
          fill: ic.treeCanopy,
          'fill-opacity': ic.treeOpacity,
          stroke: ic.treeTrunk,
          'stroke-width': Math.max(0.15, baseVB.w * 0.0015)
        }));
      }
      for (var pl2 = 0; pl2 < DATA.planPolys.length; pl2++) {
        gIllu.appendChild(svgEl('path', {
          d: polyToPath(DATA.planPolys[pl2]),
          fill: 'none',
          stroke: '#181A1C',
          'stroke-width': Math.max(0.35, baseVB.w * 0.004),
          'stroke-dasharray': '3,1.2'
        }));
      }
    }

    // 3. Isometric 3D Byggrätt overlay
    var gIso = document.getElementById('layer-3d-iso');
    if (gIso) {
      var isoLift = 0.65;
      var isoSkewX = 0.38;
      var sortedVols = DATA.volumes3d.slice().sort(function(a, c) { return (a.baseZ || 0) - (c.baseZ || 0); });
      for (var si = 0; si < sortedVols.length; si++) {
        var sv = sortedVols[si];
        if (sv.partType !== 'facade' && sv.partType !== 'korsmark_accessory' && sv.partType !== 'under_mark') continue;
        var bz = sv.baseZ || 0;
        var tz = sv.topZ || (bz + (sv.extrusion || 0));
        for (var spi = 0; spi < sv.polys.length; spi++) {
          var ring = sv.polys[spi][0];
          if (!ring || ring.length < 4) continue;
          if (sv.partType === 'under_mark') {
            gIso.appendChild(svgEl('path', {
              d: polyToPath(sv.polys[spi]),
              fill: '#7a8c99',
              'fill-opacity': 0.3,
              stroke: '#181A1C',
              'stroke-width': Math.max(0.15, baseVB.w * 0.0016),
              'stroke-dasharray': '1.5,1.0'
            }));
            continue;
          }
          for (var ei2 = 0; ei2 < ring.length - 1; ei2++) {
            var x0 = ring[ei2][0] + bz * isoSkewX, y0 = -(ring[ei2][1] + bz * isoLift);
            var x1 = ring[ei2 + 1][0] + bz * isoSkewX, y1 = -(ring[ei2 + 1][1] + bz * isoLift);
            var tx0 = ring[ei2][0] + tz * isoSkewX, ty0 = -(ring[ei2][1] + tz * isoLift);
            var tx1 = ring[ei2 + 1][0] + tz * isoSkewX, ty1 = -(ring[ei2 + 1][1] + tz * isoLift);
            gIso.appendChild(svgEl('path', {
              d: 'M' + x0 + ' ' + y0 + ' L' + x1 + ' ' + y1 + ' L' + tx1 + ' ' + ty1 + ' L' + tx0 + ' ' + ty0 + ' Z',
              fill: sv.facadeHex || '#F1F3F5',
              'fill-opacity': 0.78,
              stroke: '#181A1C',
              'stroke-width': Math.max(0.1, baseVB.w * 0.0012)
            }));
          }
          var topRing = ring.map(function(p) { return [p[0] + tz * isoSkewX, p[1] + tz * isoLift]; });
          gIso.appendChild(svgEl('path', {
            d: polyToPath([topRing]),
            fill: sv.roofHex || '#6B8E78',
            'fill-opacity': 0.9,
            stroke: '#181A1C',
            'stroke-width': Math.max(0.16, baseVB.w * 0.0018)
          }));
        }
      }
    }

    // Comparison slider logic
    var cmpSlider = document.getElementById('compare-slider');
    var cmpPct = document.getElementById('compare-pct');
    var cmpDivider = document.getElementById('compare-divider');
    var illuBadge = document.getElementById('illu-badge');

    function setComparePct(pct) {
      var v = Math.max(0, Math.min(100, Number(pct) || 0));
      currentComparePct = v;
      if (cmpSlider) cmpSlider.value = String(v);
      if (cmpPct) cmpPct.textContent = v + ' %';
      syncCompareClip();
      if (cmpDivider) {
        if (v > 0 && v < 100) {
          cmpDivider.style.display = '';
          cmpDivider.style.left = v + '%';
        } else {
          cmpDivider.style.display = 'none';
        }
      }
      if (illuBadge) {
        illuBadge.style.display = v > 0 ? '' : 'none';
      }
    }
    applyViewBox();
    setComparePct(0);
    window.addEventListener('resize', syncCompareClip);

    if (cmpSlider) {
      cmpSlider.addEventListener('input', function() { setComparePct(cmpSlider.value); });
    }
    var b0 = document.getElementById('btn-cmp-0');
    var b50 = document.getElementById('btn-cmp-50');
    var b100 = document.getElementById('btn-cmp-100');
    if (b0) b0.addEventListener('click', function() { setComparePct(0); });
    if (b50) b50.addEventListener('click', function() { setComparePct(50); });
    if (b100) b100.addEventListener('click', function() { setComparePct(100); });

    var b3d = document.getElementById('btn-3d-iso');
    var show3d = false;
    if (b3d && gIso) {
      b3d.addEventListener('click', function() {
        show3d = !show3d;
        gIso.style.display = show3d ? '' : 'none';
        b3d.classList.toggle('sv-btn-active', show3d);
      });
    }

    // Pan & zoom controls
    function zoomBy(factor) {
      var cx = vb.x + vb.w * 0.5;
      var cy = vb.y + vb.h * 0.5;
      vb.w *= factor;
      vb.h *= factor;
      vb.x = cx - vb.w * 0.5;
      vb.y = cy - vb.h * 0.5;
      applyViewBox();
    }
    var bIn = document.getElementById('btn-zoom-in');
    var bOut = document.getElementById('btn-zoom-out');
    var bRes = document.getElementById('btn-zoom-reset');
    if (bIn) bIn.addEventListener('click', function() { zoomBy(0.75); });
    if (bOut) bOut.addEventListener('click', function() { zoomBy(1.33); });
    if (bRes) bRes.addEventListener('click', function() {
      vb = { x: baseVB.x, y: baseVB.y, w: baseVB.w, h: baseVB.h };
      applyViewBox();
    });

    // "Vad gäller här?" click-to-inspect
    function findMotivesFor(items) {
      if (!DATA.motives || !DATA.motives.length) return [];
      var seen = {};
      var matched = [];
      for (var mi = 0; mi < DATA.motives.length; mi++) {
        var sec = DATA.motives[mi];
        var hit = false;
        for (var li = 0; li < (sec.links || []).length; li++) {
          var lnk = sec.links[li];
          for (var ii = 0; ii < items.length; ii++) {
            var it = items[ii];
            if ((it.katalogUuid && lnk.katalogUuid === it.katalogUuid) ||
                (it.bestammelsekod && lnk.bestammelsekod === it.bestammelsekod) ||
                (it.beteckning && lnk.beteckning === it.beteckning)) {
              hit = true;
              break;
            }
          }
          if (hit) break;
        }
        if (hit && !seen[sec.sectionId]) {
          seen[sec.sectionId] = true;
          matched.push(sec);
        }
      }
      return matched;
    }

    function inspectWorldPoint(wx, wy) {
      var markerG = document.getElementById('layer-click-marker');
      if (markerG) {
        markerG.innerHTML = '';
        markerG.appendChild(svgEl('circle', {
          cx: wx,
          cy: -wy,
          r: Math.max(1.2, baseVB.w * 0.012),
          fill: 'none',
          stroke: '#2E6B55',
          'stroke-width': Math.max(0.35, baseVB.w * 0.004)
        }));
      }

      var hitAnv = DATA.anvItems.filter(function(a) {
        return a.polys.some(function(p) { return ptInPoly(wx, wy, p); });
      });
      var hitEg = DATA.egYtaItems.filter(function(e) {
        return e.polys.some(function(p) { return ptInPoly(wx, wy, p); });
      });
      var tol = Math.max(2.0, baseVB.w * 0.025);
      var hitLin = DATA.egLinjeItems.filter(function(l) {
        return l.lines.some(function(ln) {
          for (var i = 0; i < ln.length - 1; i++) {
            if (ptSegDist(wx, wy, ln[i][0], ln[i][1], ln[i + 1][0], ln[i + 1][1]) <= tol) return true;
          }
          return false;
        });
      });
      var hitPt = DATA.egPunktItems.filter(function(p) {
        return Math.hypot(wx - p.pt[0], wy - p.pt[1]) <= tol;
      });
      var hitAdm = DATA.admItems.filter(function(a) {
        return a.gallerHela || a.polys.some(function(p) { return ptInPoly(wx, wy, p); });
      });

      var allMatched = [].concat(hitAnv, hitEg, hitLin, hitPt, hitAdm);
      var motives = findMotivesFor(allMatched);
      var panel = document.getElementById('inspect-panel');
      if (!panel) return;

      var html = '<div class="mono" style="font-size:12px;margin-bottom:10px">Koordinat: E ' + Math.round(wx) + ' \u00b7 N ' + Math.round(wy) + '</div>';
      if (allMatched.length === 0) {
        html += '<div class="sv-card"><strong>Utanför bestämmelse</strong><p style="margin:4px 0 0 0">Inga planbestämmelser träffade denna punkt.</p></div>';
      } else {
        for (var i = 0; i < hitAnv.length; i++) {
          var a = hitAnv[i];
          var vLabel = (a.vMin != null || a.vMax != null)
            ? ' \u00b7 Nivå ' + (a.vMin != null ? a.vMin : '-\u221e') + '..' + (a.vMax != null ? a.vMax : '+\u221e') + ' m'
            : '';
          html += '<div class="sv-card sv-card-tegel"><span class="sv-pill">' + esc(a.beteckning) + '</span><strong>' + esc(a.anvandningsform || 'Användning') + esc(vLabel) + '</strong><p style="margin:6px 0 0 0">' + esc(a.formulering) + '</p></div>';
        }
        for (var j = 0; j < hitEg.length; j++) {
          var e = hitEg[j];
          html += '<div class="sv-card"><span class="sv-pill">' + esc(e.beteckning || e.symbolTyp || 'Eg') + '</span><strong>' + esc(e.kategori || 'Egenskapsbestämmelse') + '</strong><p style="margin:6px 0 0 0">' + esc(e.formulering) + '</p></div>';
        }
        for (var k = 0; k < hitLin.length; k++) {
          var l = hitLin[k];
          html += '<div class="sv-card"><span class="sv-pill">' + esc(l.beteckning || 'Linje') + '</span><strong>Egenskapslinje</strong><p style="margin:6px 0 0 0">' + esc(l.formulering) + '</p></div>';
        }
        for (var m = 0; m < hitPt.length; m++) {
          var pt = hitPt[m];
          html += '<div class="sv-card"><span class="sv-pill">' + esc(pt.beteckning || 'Punkt') + '</span><strong>Egenskapspunkt</strong><p style="margin:6px 0 0 0">' + esc(pt.formulering) + '</p></div>';
        }
        for (var n = 0; n < hitAdm.length; n++) {
          var adm = hitAdm[n];
          html += '<div class="sv-card sv-card-oliv"><span class="sv-pill">' + esc(adm.beteckning || 'Adm') + '</span><strong>Administrativ bestämmelse</strong><p style="margin:6px 0 0 0">' + esc(adm.formulering) + '</p></div>';
        }
        if (motives.length > 0) {
          html += '<h3 class="sv-sec-head" style="margin-top:14px">Motiv ur planbeskrivningen</h3>';
          for (var mi = 0; mi < motives.length; mi++) {
            var mv = motives[mi];
            html += '<div class="sv-card sv-card-oliv"><strong>' + esc(mv.heading) + '</strong><p style="margin:6px 0 0 0;font-size:13px">' + esc(mv.text.slice(0, 360)) + (mv.text.length > 360 ? '\u2026' : '') + '</p></div>';
          }
        }
      }
      panel.innerHTML = html;
    }

    if (mapSvg) {
      mapSvg.addEventListener('click', function(ev) {
        var rect = mapSvg.getBoundingClientRect();
        if (!rect || rect.width <= 0 || rect.height <= 0) return;
        var sx = (ev.clientX - rect.left) / rect.width;
        var sy = (ev.clientY - rect.top) / rect.height;
        var wx = vb.x + sx * vb.w;
        var wy = -(vb.y + sy * vb.h);
        inspectWorldPoint(wx, wy);
      });
    }`;
