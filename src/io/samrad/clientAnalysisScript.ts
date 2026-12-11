/**
 * Client-side inline script (Part 2): Cross-sections renderer, Sun Study shadows,
 * and Soltimmeskarta renderer.
 */

export const SAMRADSVY_CLIENT_ANALYSIS_SCRIPT = `    // 4. Render Cross-Sections
    var secCtrl = document.getElementById('section-controls');
    var secHost = document.getElementById('section-svg-host');
    function renderSection(idx) {
      if (!secHost) return;
      if (!DATA.sections || !DATA.sections.length) {
        secHost.innerHTML = '<div class="sv-card">Inga höjdsektioner definierade i denna export.</div>';
        return;
      }
      var sp = DATA.sections[idx] || DATA.sections[0];
      var w = 880, h = 320, padL = 48, padR = 24, padT = 26, padB = 34;
      var lenM = Math.max(1, sp.lengthM);
      var minZ = Math.floor(sp.minZ - 2);
      var maxZ = Math.ceil(sp.maxZ + 4);
      var spanZ = Math.max(4, maxZ - minZ);
      var sx = function(s) { return padL + (s / lenM) * (w - padL - padR); };
      var sy = function(z) { return h - padB - ((z - minZ) / spanZ) * (h - padT - padB); };

      var out = '<svg viewBox="0 0 ' + w + ' ' + h + '" style="width:100%;height:340px;display:block">';
      out += '<rect x="0" y="0" width="' + w + '" height="' + h + '" fill="#F8F9FA"/>';
      for (var gz = minZ; gz <= maxZ; gz += 5) {
        var yG = sy(gz);
        out += '<line x1="' + padL + '" y1="' + yG + '" x2="' + (w - padR) + '" y2="' + yG + '" stroke="#E2E6EA" stroke-width="1"/>';
        out += '<text x="' + (padL - 6) + '" y="' + yG + '" text-anchor="end" dominant-baseline="central" font-size="11" font-family="IBM Plex Mono, monospace" fill="#525C65">+' + gz + ' m</text>';
      }
      if (sp.groundSamples && sp.groundSamples.length > 1) {
        var gd = 'M ' + sx(sp.groundSamples[0].s) + ' ' + (h - padB);
        for (var gi = 0; gi < sp.groundSamples.length; gi++) {
          gd += ' L ' + sx(sp.groundSamples[gi].s) + ' ' + sy(sp.groundSamples[gi].z);
        }
        gd += ' L ' + sx(sp.groundSamples[sp.groundSamples.length - 1].s) + ' ' + (h - padB) + ' Z';
        out += '<path d="' + gd + '" fill="#EEF0F2" stroke="#525C65" stroke-width="1.5"/>';
      }
      for (var lsi = 0; lsi < sp.legalSpans.length; lsi++) {
        var ls = sp.legalSpans[lsi];
        var x0 = sx(ls.s0), x1 = sx(ls.s1);
        var yBot = sy(ls.baseZ), yTop = sy(ls.topZ);
        var rectTop = Math.min(yBot, yTop);
        var rectH = Math.max(2, Math.abs(yBot - yTop));
        if (ls.kind === 'byggratt' || ls.kind === 'korsmark' || ls.kind === 'under_mark') {
          var dash = ls.kind === 'under_mark' ? 'stroke-dasharray="4 3"' : '';
          out += '<rect x="' + x0 + '" y="' + rectTop + '" width="' + Math.max(2, x1 - x0) + '" height="' + rectH + '" fill="' + esc(ls.facadeHex || '#DCE6DF') + '" fill-opacity="0.72" stroke="#181A1C" stroke-width="1.5" ' + dash + '/>';
          out += '<text x="' + ((x0 + x1) * 0.5) + '" y="' + Math.max(14, rectTop - 6) + '" text-anchor="middle" font-size="11" font-weight="700" font-family="IBM Plex Mono, monospace" fill="#181A1C">' + esc(ls.beteckning) + (ls.hText ? ' (' + esc(ls.hText) + ')' : '') + '</text>';
        }
      }
      for (var bci = 0; bci < sp.buildingCuts.length; bci++) {
        var bc = sp.buildingCuts[bci];
        if (!bc.isExisting) continue;
        var bx0 = sx(bc.s0), bx1 = sx(bc.s1);
        var byBot = sy(bc.baseZ), byTop = sy(bc.topZ);
        out += '<rect x="' + bx0 + '" y="' + Math.min(byBot, byTop) + '" width="' + Math.max(2, bx1 - bx0) + '" height="' + Math.max(2, Math.abs(byBot - byTop)) + '" fill="#E2E6EA" fill-opacity="0.85" stroke="#525C65" stroke-width="1"/>';
      }
      out += '<text x="' + padL + '" y="' + (h - 10) + '" font-size="13" font-weight="700" fill="#181A1C">' + esc(sp.labelA) + '</text>';
      out += '<text x="' + (w - padR) + '" y="' + (h - 10) + '" text-anchor="end" font-size="13" font-weight="700" fill="#181A1C">' + esc(sp.labelB) + ' (' + esc(sp.lengthM) + ' m \u00b7 ' + esc(sp.hojdSystem) + ')</text>';
      out += '</svg>';
      secHost.innerHTML = out;
    }
    if (secCtrl && DATA.sections && DATA.sections.length) {
      for (var si2 = 0; si2 < DATA.sections.length; si2++) {
        (function(idx, lbl) {
          var bSec = document.createElement('button');
          bSec.type = 'button';
          bSec.className = 'sv-btn' + (idx === 0 ? ' sv-btn-active' : '');
          bSec.textContent = lbl;
          bSec.addEventListener('click', function() {
            var all = secCtrl.querySelectorAll('.sv-btn');
            for (var k = 0; k < all.length; k++) all[k].classList.toggle('sv-btn-active', all[k] === bSec);
            renderSection(idx);
          });
          secCtrl.appendChild(bSec);
        })(si2, DATA.sections[si2].label || ('Sektion ' + (si2 + 1)));
      }
    }
    renderSection(0);

    // 5. Render Sun Study Shadows + Soltimmeskarta
    var dateSel = document.getElementById('sun-date-select');
    var hrSlider = document.getElementById('sun-hour-slider');
    var hrReadout = document.getElementById('sun-time-readout');
    var sunInfo = document.getElementById('sun-info-line');
    var sunSvg = document.getElementById('sun-shadow-svg');

    if (dateSel && DATA.sunSnapshots) {
      for (var dsi = 0; dsi < DATA.sunSnapshots.length; dsi++) {
        var opt = document.createElement('option');
        opt.value = String(dsi);
        opt.textContent = DATA.sunSnapshots[dsi].label;
        if (DATA.sunSnapshots[dsi].dateIso.indexOf('-06-21') !== -1) opt.selected = true;
        dateSel.appendChild(opt);
      }
    }

    function renderSunSnapshot() {
      if (!sunSvg || !DATA.sunSnapshots || !DATA.sunSnapshots.length) return;
      var dIdx = dateSel ? Number(dateSel.value || 0) : 0;
      var hIdx = hrSlider ? Number(hrSlider.value || 1) : 1;
      var snap = DATA.sunSnapshots[dIdx] || DATA.sunSnapshots[0];
      var slot = snap.slots[hIdx] || snap.slots[0];
      if (hrReadout) hrReadout.textContent = slot.hourLabel;
      if (sunInfo) {
        sunInfo.textContent = slot.aboveHorizon
          ? ('Kl ' + slot.hourLabel + ' \u00b7 Solhöjd ' + slot.solhojd + '\u00b0 \u00b7 Azimut ' + slot.azimut + '\u00b0')
          : ('Kl ' + slot.hourLabel + ' \u00b7 Sol under horisonten');
      }
      sunSvg.setAttribute('viewBox', baseVB.x + ' ' + baseVB.y + ' ' + baseVB.w + ' ' + baseVB.h);
      sunSvg.innerHTML = '';
      sunSvg.appendChild(svgEl('rect', { x: baseVB.x - 500, y: baseVB.y - 500, width: baseVB.w + 1000, height: baseVB.h + 1000, fill: '#F8F9FA' }));
      for (var i = 0; i < (slot.existingShadow || []).length; i++) {
        sunSvg.appendChild(svgEl('path', { d: polyToPath(slot.existingShadow[i]), fill: '#9ca3af', 'fill-opacity': 0.5, 'fill-rule': 'evenodd' }));
      }
      for (var j = 0; j < (slot.additionalShadow || []).length; j++) {
        sunSvg.appendChild(svgEl('path', { d: polyToPath(slot.additionalShadow[j]), fill: '#7c3aed', 'fill-opacity': 0.5, 'fill-rule': 'evenodd' }));
      }
      for (var vi = 0; vi < DATA.volumes3d.length; vi++) {
        var v = DATA.volumes3d[vi];
        if (v.partType !== 'facade' && v.partType !== 'korsmark_accessory') continue;
        for (var pi = 0; pi < v.polys.length; pi++) {
          sunSvg.appendChild(svgEl('path', {
            d: polyToPath(v.polys[pi]),
            fill: '#DCE6DF',
            stroke: '#181A1C',
            'stroke-width': Math.max(0.18, baseVB.w * 0.002)
          }));
        }
      }
      for (var pl = 0; pl < DATA.planPolys.length; pl++) {
        sunSvg.appendChild(svgEl('path', {
          d: polyToPath(DATA.planPolys[pl]),
          fill: 'none',
          stroke: '#181A1C',
          'stroke-width': Math.max(0.35, baseVB.w * 0.004),
          'stroke-dasharray': '3,1.2'
        }));
      }
    }
    if (dateSel) dateSel.addEventListener('change', renderSunSnapshot);
    if (hrSlider) hrSlider.addEventListener('input', renderSunSnapshot);
    renderSunSnapshot();

    // Soltimmeskarta SVG
    var shSvg = document.getElementById('sun-hours-svg');
    var shReadout = document.getElementById('sun-hours-readout');
    if (shSvg && DATA.sunHours && DATA.sunHours.cols > 0) {
      var sh = DATA.sunHours;
      shSvg.setAttribute('viewBox', baseVB.x + ' ' + baseVB.y + ' ' + baseVB.w + ' ' + baseVB.h);
      var colorForH = function(h) {
        if (h < 2) return '#3b5882';
        if (h < 3.5) return '#658cae';
        if (h < 5) return '#a5aa8c';
        if (h < 6.5) return '#e3b748';
        if (h < 8) return '#f0ca54';
        return '#fbe57a';
      };
      for (var r = 0; r < sh.rows; r++) {
        var wyTop = sh.bbox[1] + (r + 1) * sh.stepM;
        for (var c = 0; c < sh.cols; c++) {
          var hVal = sh.cells[r * sh.cols + c];
          if (hVal < 0) continue;
          var wxLeft = sh.bbox[0] + c * sh.stepM;
          var rect = svgEl('rect', {
            x: wxLeft,
            y: -wyTop,
            width: sh.stepM + 0.05,
            height: sh.stepM + 0.05,
            fill: colorForH(hVal),
            'data-hours': String(hVal)
          });
          shSvg.appendChild(rect);
        }
      }
      for (var vi2 = 0; vi2 < DATA.volumes3d.length; vi2++) {
        var v2 = DATA.volumes3d[vi2];
        if (v2.partType !== 'facade' && v2.partType !== 'korsmark_accessory') continue;
        for (var pi2 = 0; pi2 < v2.polys.length; pi2++) {
          shSvg.appendChild(svgEl('path', {
            d: polyToPath(v2.polys[pi2]),
            fill: '#EEF0F2',
            stroke: '#181A1C',
            'stroke-width': Math.max(0.2, baseVB.w * 0.0022)
          }));
        }
      }
      for (var pl3 = 0; pl3 < DATA.planPolys.length; pl3++) {
        shSvg.appendChild(svgEl('path', {
          d: polyToPath(DATA.planPolys[pl3]),
          fill: 'none',
          stroke: '#181A1C',
          'stroke-width': Math.max(0.35, baseVB.w * 0.004),
          'stroke-dasharray': '3,1.2'
        }));
      }
      shSvg.addEventListener('click', function(ev) {
        var target = ev.target;
        var hrs = target && target.getAttribute ? target.getAttribute('data-hours') : null;
        if (shReadout && hrs !== null) {
          shReadout.textContent = 'Vald punkt: ' + hrs.replace('.', ',') + ' h direkt solljus (' + (Number(hrs) >= 5 ? 'uppfyller Boverkets \u2265 5 h riktvärde' : 'under 5 h riktvärde') + ').';
        }
      });
    } else if (shReadout) {
      shReadout.textContent = 'Ingen friyta inom planområdet att beräkna soltimmeskarta för.';
    }`;
