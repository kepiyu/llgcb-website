/* Low latency Global Carbon Budget — interactive charts.
 *
 * Dependency-free SVG charts. Data come from the page's <script id="chart-data" type="application/json">,
 * written by build.py. Conventions: sinks positive; GtC per year unless stated.
 *
 * Every chart: unit above the axis, hairline grid, square bars, 2px lines, and a tooltip with all values that follows the
 * pointer or the arrow keys. Titles and legends are in templates/partials/edition_charts.html.
 * Labels are inserted with textContent only.
 */
(function () {
  'use strict';

  var holder = document.getElementById('chart-data');
  if (!holder) return;
  var DATA = JSON.parse(holder.textContent);
  var NS = 'http://www.w3.org/2000/svg';
  var PPM_TO_GTC = 2.124;

  // Colours come from CSS custom properties so the palette lives in one place (site.css).
  var C = {};
  ['fossil', 'ocean', 'land', 'atm', 'imb', 'bu', 'td', 'comb', 'ink', 'ink2', 'muted', 'grid', 'axis', 'surface']
    .forEach(function (k) {
      C[k] = getComputedStyle(document.documentElement).getPropertyValue('--c-' + k).trim() || '#555';
    });

  // ------------------------------------------------------------------ helpers
  function svg(tag, attrs, parent) {
    var e = document.createElementNS(NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (attrs[k] !== undefined && attrs[k] !== null) e.setAttribute(k, typeof attrs[k] === 'string' ? plain(attrs[k]) : attrs[k]);
    });
    if (parent) parent.appendChild(e);
    return e;
  }
  // Unicode sub/superscripts in labels (CO₂, yr⁻¹) are drawn as real <sub>/<sup> (HTML) or shifted
  // <tspan>s (SVG), because Gill Sans has no glyphs for them. Text is still inserted as text nodes.
  var SUB = '₀₁₂₃₄₅₆₇₈₉', SUP = '⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺', SUPOUT = '0123456789−+';
  var RUN = /([₀-₉]+)|([⁰¹²³⁴-⁹⁻⁺]+)/g;
  function conv(s, from, to) { return s.replace(/./g, function (c) { var i = from.indexOf(c); return i < 0 ? c : to.charAt(i); }); }
  var ANY = /[₀-₉⁰¹²³⁴-⁹⁻⁺]/;
  function plain(s) { return ANY.test(s) ? conv(conv(s, SUB, '0123456789'), SUP, '0123456789-+') : s; }
  function rich(e, s, isSvg) {
    s = String(s); e.textContent = '';
    var last = 0, m;
    RUN.lastIndex = 0;
    while ((m = RUN.exec(s))) {
      if (m.index > last) e.appendChild(document.createTextNode(s.slice(last, m.index)));
      var sub = !!m[1], t = sub ? conv(m[1], SUB, '0123456789') : conv(m[2], SUP, SUPOUT), x;
      if (isSvg) {
        x = document.createElementNS(NS, 'tspan');
        x.setAttribute('baseline-shift', sub ? 'sub' : 'super');
        x.setAttribute('font-size', '70%');
      } else {
        x = document.createElement(sub ? 'sub' : 'sup');
      }
      x.textContent = t;
      e.appendChild(x);
      last = RUN.lastIndex;
    }
    if (last < s.length) e.appendChild(document.createTextNode(s.slice(last)));
    return e;
  }
  function html(tag, cls, parent, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) rich(e, text, false);
    if (parent) parent.appendChild(e);
    return e;
  }
  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function fmt(v, d) {
    if (!isNum(v)) return '–';
    var s = Math.abs(v).toFixed(d === undefined ? 2 : d);
    return (v < 0 && Number(s) !== 0 ? '−' : '') + s;
  }
  function pm(v, sd, d) { return isNum(sd) ? fmt(v, d) + ' ± ' + fmt(sd, d) : fmt(v, d); }
  function niceStep(span, target) {
    var raw = span / Math.max(1, target);
    var mag = Math.pow(10, Math.floor(Math.log10(raw)));
    var n = raw / mag;
    return (n < 1.5 ? 1 : n < 3 ? 2 : n < 7 ? 5 : 10) * mag;
  }
  function niceDomain(lo, hi, target) {
    if (lo === hi) { lo -= 1; hi += 1; }
    var st = niceStep(hi - lo, target || 5);
    return { lo: Math.floor(lo / st + 1e-9) * st, hi: Math.ceil(hi / st - 1e-9) * st, step: st };
  }
  function tickValues(dom) {
    var out = [], n = Math.round((dom.hi - dom.lo) / dom.step);
    for (var i = 0; i <= n; i++) out.push(Number((dom.lo + i * dom.step).toFixed(10)));
    return out;
  }
  function tickFmt(v, step) {
    var d = step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : 3;
    return fmt(v, d);
  }
  function linear(d0, d1, r0, r1) {
    return function (v) { return r0 + (v - d0) / (d1 - d0) * (r1 - r0); };
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); }

  // ------------------------------------------------------------------ shared parts
  function Tip(container) {
    this.c = container;
    this.el = html('div', 'viz-tip', container);
    this.el.hidden = true;
  }
  Tip.prototype.show = function (ax, ay, title, rows, note) {
    var el = this.el;
    clear(el);
    html('div', 'viz-tip-title', el, title);
    rows.forEach(function (r) {
      var row = html('div', 'viz-tip-row', el);
      var key = html('span', 'viz-key viz-key-' + (r.key || 'line'), row);
      key.style.setProperty('--c', r.color);
      html('span', 'viz-tip-val', row, r.value);
      html('span', 'viz-tip-lab', row, r.label);
    });
    if (note) html('div', 'viz-tip-note', el, note);
    el.hidden = false;
    var cw = this.c.clientWidth, ch = this.c.clientHeight, tw = el.offsetWidth, th = el.offsetHeight;
    var x = ax + 16;
    if (x + tw > cw - 2) x = ax - 16 - tw;
    if (x < 2) x = Math.max(2, Math.min(cw - tw - 2, ax - tw / 2));
    var y = Math.max(2, Math.min(ch - th - 2, ay - th / 2));
    el.style.transform = 'translate(' + Math.round(x) + 'px,' + Math.round(y) + 'px)';
  };
  Tip.prototype.hide = function () { this.el.hidden = true; };

  function yAxis(g, dom, y, x0, x1) {
    tickValues(dom).forEach(function (v) {
      var yy = Math.round(y(v)) + 0.5;
      svg('line', { x1: x0, x2: x1, y1: yy, y2: yy, stroke: v === 0 ? C.axis : C.grid, 'stroke-width': 1,
        'shape-rendering': 'crispEdges' }, g);
      svg('text', { x: x0 - 8, y: yy, 'text-anchor': 'end', 'dominant-baseline': 'middle', 'class': 'viz-tick' }, g)
        .textContent = tickFmt(v, dom.step);
    });
  }

  function onResize(el, fn) {
    var w = el.clientWidth, t;
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', fn); return; }
    new ResizeObserver(function () {
      if (el.clientWidth === w) return;
      w = el.clientWidth;
      clearTimeout(t);
      t = setTimeout(fn, 60);
    }).observe(el);
  }

  // ------------------------------------------------------------------ one chart
  // spec: height, unit, label (for screen readers), n() items, pad (free space at both ends, in items), band (width of the
  // highlighted item; none = thin line), domain(), draw(p), tip(i) = [title, rows]. p.x(i) and p.y(v) are positions.
  function chart(plot, spec) {
    var tip = new Tip(plot), s;
    function go() {
      if (s) plot.removeChild(s);
      tip.hide();
      var W = plot.clientWidth, H = spec.height, L = 44, R = W - 6, T = 26, B = H - 28, n = spec.n(), d = spec.domain(), cur = n - 1;
      var p = { L: L, R: R, T: T, B: B, x: linear(-spec.pad, n - 1 + spec.pad, L, R), y: linear(d.lo, d.hi, B, T) };
      s = svg('svg', { width: W, height: H, viewBox: '0 0 ' + W + ' ' + H, 'class': 'viz-svg', role: 'img', 'aria-label': spec.label }, null);
      plot.insertBefore(s, plot.firstChild);
      p.back = svg('g', null, s);
      yAxis(svg('g', null, s), d, p.y, L, R);
      rich(svg('text', { x: 0, y: 11, 'class': 'viz-tick' }, s), spec.unit, true);
      p.g = svg('g', null, s);
      p.tick = function (x, t) { svg('text', { x: x, y: B + 18, 'text-anchor': 'middle', 'class': 'viz-tick' }, s).textContent = t; };
      spec.draw(p);
      var step = p.x(1) - p.x(0), w = spec.band ? spec.band * step : 1;
      var mark = svg('rect', { y: T, width: w, height: B - T, fill: C.ink, 'fill-opacity': spec.band ? 0.07 : 0.5, visibility: 'hidden' }, s);
      var hit = svg('rect', { x: L, y: T, width: R - L, height: B - T, fill: 'transparent', tabindex: 0, 'class': 'viz-hit', 'aria-label': spec.label }, s);
      function show(i) {
        cur = Math.max(0, Math.min(n - 1, i));
        mark.setAttribute('x', p.x(cur) - w / 2);
        mark.setAttribute('visibility', 'visible');
        var t = spec.tip(cur);
        tip.show(p.x(cur) + (spec.band ? w / 2 : 0), T + 50, t[0], t[1]);
      }
      function hide() { mark.setAttribute('visibility', 'hidden'); tip.hide(); }
      function at(ev) { var b = s.getBoundingClientRect(); show(Math.round(((ev.clientX - b.left) * W / b.width - p.x(0)) / step)); }
      hit.addEventListener('pointermove', at);
      hit.addEventListener('pointerdown', at);
      hit.addEventListener('pointerleave', hide);
      hit.addEventListener('focus', function () { show(cur); });
      hit.addEventListener('blur', hide);
      hit.addEventListener('keydown', function (ev) {
        var k = { ArrowLeft: -1, ArrowRight: 1 }[ev.key];
        if (k) { show(cur + k); ev.preventDefault(); }
      });
    }
    go();
    onResize(plot, go);
    return go;
  }
  function row(color, key, value, label) { return { color: color, key: key, value: value, label: label }; }
  function yearTicks(p, years) {
    var n = years.length, step = Math.ceil(38 / (p.x(1) - p.x(0)));
    years.forEach(function (yr, i) { if ((n - 1 - i) % step === 0) p.tick(p.x(i), String(yr)); });
  }
  function line(p, y, color, width) {
    var d = '', on = false;
    y.forEach(function (v, i) { if (isNum(v)) { d += (on ? 'L' : 'M') + p.x(i).toFixed(1) + ',' + p.y(v).toFixed(1); on = true; } else on = false; });
    svg('path', { d: d, fill: 'none', stroke: color, 'stroke-width': width || 2, 'stroke-linejoin': 'round' }, p.g);
  }

  // ------------------------------------------------------------------ budget
  function budgetChart(plot) {
    var mode = 'bu', buttons = document.querySelectorAll('[data-mode]');
    function parts(d, i) {        // sources above zero, sinks below
      return [['fossil', d.fossil[i]], ['ocean', -d.ocean_sink[i]], ['land', -d.land_sink[i]], ['atm', -d.atm_growth[i]], ['imb', -d.imbalance[i]]];
    }
    function total(sign) {
      return Math.max.apply(null, ['bu', 'td'].map(function (m) {
        var d = DATA.budget[m];
        return Math.max.apply(null, d.years.map(function (y, i) { return parts(d, i).reduce(function (a, q) { return a + Math.max(0, sign * q[1]); }, 0); }));
      }));
    }
    var top = Math.ceil(Math.max(total(1), total(-1)) / 2) * 2;
    var go = chart(plot, {
      height: 420, unit: 'GtC yr⁻¹', label: 'Global carbon budget by year', pad: 0.55, band: 0.92,
      n: function () { return DATA.budget[mode].years.length; },
      domain: function () { return { lo: -top, hi: top, step: 2 }; },
      draw: function (p) {
        var d = DATA.budget[mode], w = (p.x(1) - p.x(0)) * 0.74;
        d.years.forEach(function (yr, i) {
          var up = 0, down = 0;
          parts(d, i).forEach(function (k) {
            var v = k[1], y0 = v > 0 ? p.y(up + v) : p.y(down);
            svg('rect', { x: p.x(i) - w / 2, y: y0, width: w, height: Math.abs(p.y(v) - p.y(0)), fill: C[k[0]] }, p.g);
            if (v > 0) up += v; else down += v;
          });
        });
        yearTicks(p, d.years);
      },
      tip: function (i) {
        var d = DATA.budget[mode], land = d.land_sink[i];
        return [String(d.years[i]), [
          row(C.fossil, 'rect', fmt(d.fossil[i]), 'Fossil CO₂ emissions'),
          row(C.ocean, 'rect', pm(d.ocean_sink[i], d.ocean_sd[i]), 'Ocean sink'),
          row(C.land, 'rect', pm(land, d.land_sd[i]), 'Net land sink'),
          row(C.atm, 'rect', fmt(d.atm_growth[i]), 'Atmospheric growth'),
          row(C.imb, 'rect', pm(d.imbalance[i], d.imbalance_sd[i]), 'Budget imbalance')]];
      }
    });
    Array.prototype.forEach.call(buttons, function (b) {
      b.addEventListener('click', function () {
        mode = b.getAttribute('data-mode');
        Array.prototype.forEach.call(buttons, function (o) { o.setAttribute('aria-pressed', String(o === b)); });
        go();
      });
    });
  }

  // ------------------------------------------------------------------ ocean and land sinks: bottom-up, top-down and their mean
  function sinkChart(plot, comp) {
    var src = DATA.approach[comp], years = src.bu.years, series = [['bu', 'Bottom-up'], ['td', 'Top-down'], ['comb', 'Mean of both']];
    function get(k, f, yr) { var i = src[k].years.indexOf(yr); return i < 0 ? null : src[k][f][i]; }
    var all = [];
    ['bu', 'td'].forEach(function (k) { src[k].mean.forEach(function (v, i) { all.push(v - src[k].sd[i], v + src[k].sd[i]); }); });
    chart(plot, {
      height: 270, unit: 'GtC yr⁻¹', label: (comp === 'land' ? 'Net land sink' : 'Ocean sink') + ' by year', pad: 0.4,
      n: function () { return years.length; },
      domain: function () { return niceDomain(comp === 'land' ? Math.min(0, Math.min.apply(null, all)) : Math.min.apply(null, all), Math.max.apply(null, all), 5); },
      draw: function (p) {
        ['bu', 'td'].forEach(function (k) {
          var o = src[k], x = function (i) { return p.x(years.indexOf(o.years[i])); };
          var up = o.mean.map(function (v, i) { return x(i) + ',' + p.y(v + o.sd[i]); }), down = o.mean.map(function (v, i) { return x(i) + ',' + p.y(v - o.sd[i]); }).reverse();
          svg('path', { d: 'M' + up.concat(down).join('L') + 'Z', fill: C[k], 'fill-opacity': 0.14 }, p.g);
        });
        series.forEach(function (q) { line(p, years.map(function (yr) { return get(q[0], 'mean', yr); }), C[q[0]]); });
        yearTicks(p, years);
      },
      tip: function (i) {
        return [String(years[i]), series.filter(function (q) { return isNum(get(q[0], 'mean', years[i])); }).map(function (q) {
          return row(C[q[0]], 'line', pm(get(q[0], 'mean', years[i]), get(q[0], 'sd', years[i])), q[1]);
        })];
      }
    });
  }

  // ------------------------------------------------------------------ atmospheric growth rate by year
  function growthChart(plot) {
    var d = DATA.growth;
    chart(plot, {
      height: 270, unit: 'ppm yr⁻¹', label: 'Annual atmospheric CO₂ growth rate', pad: 0.6, band: 0.92,
      n: function () { return d.years.length; },
      domain: function () { return niceDomain(0, Math.max.apply(null, d.mbl.map(function (v, i) { return v + d.mbl_unc[i]; }).concat(d.greso, d.inv)), 4); },
      draw: function (p) {
        var w = (p.x(1) - p.x(0)) * 0.74;
        d.years.forEach(function (yr, i) { svg('rect', { x: p.x(i) - w / 2, y: p.y(d.mbl[i]), width: w, height: p.y(0) - p.y(d.mbl[i]), fill: C.atm }, p.g); });
        svg('line', { x1: p.L, x2: p.R, y1: p.y(d.ref_mean), y2: p.y(d.ref_mean), stroke: C.ink2, 'stroke-width': 1 }, p.g);
        d.years.forEach(function (yr, i) {
          var x = p.x(i), o = w * 0.24, y = p.y(d.greso[i]);
          svg('line', { x1: x, x2: x, y1: p.y(d.mbl[i] - d.mbl_unc[i]), y2: p.y(d.mbl[i] + d.mbl_unc[i]), stroke: C.ink2, 'stroke-width': 1 }, p.g);
          svg('circle', { cx: x - o, cy: p.y(d.inv[i]), r: 4, fill: C.td, stroke: C.surface, 'stroke-width': 1.5 }, p.g);
          svg('path', { d: 'M' + (x + o) + ',' + (y - 5) + 'l5,5l-5,5l-5,-5Z', fill: C.surface, stroke: C.ink, 'stroke-width': 1.6 }, p.g);
        });
        yearTicks(p, d.years);
      },
      tip: function (i) {
        return [String(d.years[i]), [
          row(C.atm, 'rect', pm(d.mbl[i], d.mbl_unc[i]), 'NOAA'),
          row(C.td, 'dot', fmt(d.inv[i]), 'OCO-2 inversions'),
          row(C.ink, 'diamond', fmt(d.greso[i]), 'GRESO')]];
      }
    });
  }

  // ------------------------------------------------------------------ monthly growth rate with the El Nino and La Nina periods
  function monthlyChart(plot) {
    var d = DATA.monthly, n = d.date.length, MONTHS = 'January February March April May June July August September October November December'.split(' ');
    chart(plot, {
      height: 270, unit: 'ppm month⁻¹', label: 'Monthly CO₂ growth rate', pad: 0.8,
      n: function () { return n; },
      domain: function () { var v = d.growth.filter(isNum); return niceDomain(Math.min.apply(null, v), Math.max.apply(null, v), 5); },
      draw: function (p) {
        var phase = d.oni.map(function (v) { return Math.abs(v) < 0.5 ? 0 : v > 0 ? 1 : -1; }), w = p.x(1) - p.x(0), i, j;
        for (i = 0; i < n; i = j) {        // five or more seasons in a row, as NOAA defines them
          for (j = i + 1; j < n && phase[j] === phase[i]; j++);
          if (phase[i] && j - i >= 5) svg('rect', { x: p.x(i) - w / 2, y: p.T, width: w * (j - i), height: p.B - p.T, fill: phase[i] > 0 ? '#fbeae6' : '#e8f0f8' }, p.back);
        }
        line(p, d.growth, C.ink, 1.8);
        var step = Math.ceil(38 / (12 * w));
        for (i = 0; i < n; i += 12) if ((n / 12 - 1 - i / 12) % step === 0) p.tick(p.x(i + 5.5), d.date[i].slice(0, 4));
      },
      tip: function (i) { return [MONTHS[+d.date[i].slice(5, 7) - 1] + ' ' + d.date[i].slice(0, 4), [row(C.ink, 'line', fmt(d.growth[i], 3) + ' ppm month⁻¹', 'GRESO')]]; }
    });
  }

  // ------------------------------------------------------------------ world map of the recovery: Robinson projection, 1 degree cells
  var RX = [1, .9986, .9954, .99, .9822, .973, .96, .9427, .9216, .8962, .8679, .835, .7986, .7597, .7186, .6732, .6213, .5722, .5322];
  var RY = [0, .062, .124, .186, .248, .31, .372, .434, .4958, .5571, .6176, .6769, .7346, .7903, .8435, .8936, .9394, .9761, 1];
  function robinson(t, lat) { var a = Math.abs(lat) / 5, i = Math.min(17, Math.floor(a)); return t[i] + (a - i) * (t[i + 1] - t[i]); }
  function recoveryMap(plot, key) {
    var M = DATA.maps, W = 1000, U = (W / 2 - 1) / (0.8487 * Math.PI), H = 2 * (1.3523 * U + 1);
    function X(lon, lat) { return W / 2 + 0.8487 * U * robinson(RX, lat) * lon * Math.PI / 180; }
    function Y(lat) { return H / 2 - 1.3523 * U * robinson(RY, lat) * (lat < 0 ? -1 : 1); }
    function pt(lon, lat) { return X(lon, lat).toFixed(1) + ',' + Y(lat).toFixed(1); }
    function cls(v) { return v === 0 ? 0 : v <= 50 ? 1 : v <= 100 ? 2 : 3; }
    var value = {}, d = ['', '', '', ''];
    M.cells[key].split(';').forEach(function (run) {
      var q = run.split(':'), first = +q[0], v = q[1].split(',').map(Number), n = v.length, lat = Math.floor(first / 360) - 90, lon = first % 360 - 180, i, j;
      for (i = 0; i < n; i = j) {        // neighbours of one class become one box
        for (j = i; j < n && cls(v[j]) === cls(v[i]); j++) value[first + j] = v[j];
        d[cls(v[i])] += 'M' + pt(lon + i, lat) + 'L' + pt(lon + j, lat) + 'L' + pt(lon + j, lat + 1) + 'L' + pt(lon + i, lat + 1) + 'Z';
      }
    });
    var label = plot.getAttribute('aria-label'), k, edge = [], grid = '';
    var s = svg('svg', { viewBox: '0 0 ' + W + ' ' + H.toFixed(1), 'class': 'viz-svg viz-world', role: 'img', 'aria-label': label }, plot);
    var land = M.land.map(function (r) { return 'M' + r.map(function (p) { return pt(p[0], p[1]); }).join('L') + 'Z'; }).join('');
    for (k = -90; k <= 90; k += 5) edge.push(k);
    function side(lon) { return edge.map(function (la) { return pt(lon, la); }); }
    for (k = -80; k <= 80; k += 20) grid += 'M' + pt(-180, k) + 'L' + pt(180, k);
    for (k = -120; k <= 120; k += 60) grid += 'M' + side(k).join('L');
    svg('path', { d: grid, 'class': 'grid' }, s);
    var ground = svg('path', { d: land, fill: M.colours[4], 'fill-rule': 'evenodd' }, s);
    svg('path', { d: land, 'clip-rule': 'evenodd' }, svg('clipPath', { id: 'land-' + key }, s));      // colours on land only
    var cells = svg('g', { 'clip-path': 'url(#land-' + key + ')' }, s);
    d.forEach(function (q, i) { svg('path', { d: q, fill: M.colours[i], 'shape-rendering': 'crispEdges' }, cells); });
    svg('path', { d: land, 'class': 'coast' }, s);
    svg('path', { d: 'M' + side(-180).concat(side(180).reverse()).join('L') + 'Z', 'class': 'frame' }, s);
    var mark = svg('path', { 'class': 'cell', visibility: 'hidden' }, s), tip = new Tip(plot);
    function hide() { mark.setAttribute('visibility', 'hidden'); tip.hide(); }
    function at(ev) {
      var b = s.getBoundingClientRect(), x = (ev.clientX - b.left) * W / b.width, y = (ev.clientY - b.top) * H / b.height;
      var lo = -90, hi = 90, i, mid, p = s.createSVGPoint();
      p.x = x; p.y = y;
      for (i = 0; i < 20; i++) { mid = (lo + hi) / 2; if (Y(mid) > y) lo = mid; else hi = mid; }
      var lat = Math.floor(lo), lon = Math.floor((x - W / 2) / (0.8487 * U * robinson(RX, lo)) * 180 / Math.PI), v = value[(lat + 90) * 360 + lon + 180];
      if (v === undefined || !ground.isPointInFill(p)) { hide(); return; }
      mark.setAttribute('d', 'M' + pt(lon, lat) + 'L' + pt(lon + 1, lat) + 'L' + pt(lon + 1, lat + 1) + 'L' + pt(lon, lat + 1) + 'Z');
      mark.setAttribute('visibility', 'visible');
      function deg(q, a, b) { return Math.abs(q + .5).toFixed(1) + '°' + (q < 0 ? b : a); }
      tip.show(ev.clientX - b.left, ev.clientY - b.top, deg(lat, 'N', 'S') + ', ' + deg(lon, 'E', 'W'),
        [v ? row(M.colours[cls(v)], 'rect', v > 200 ? 'Above 200%' : v + '%', 'recovery') : row(M.colours[0], 'rect', M.names[0], '')]);
    }
    s.addEventListener('pointermove', at);
    s.addEventListener('pointerdown', at);
    s.addEventListener('pointerleave', hide);
  }

  var builders = { budget: budgetChart, sink: sinkChart, growth: growthChart, monthly: monthlyChart, recovery: recoveryMap };
  Array.prototype.forEach.call(document.querySelectorAll('[data-chart]'), function (plot) {
    var k = plot.getAttribute('data-chart').split('-');
    try { builders[k[0]](plot, k[1]); } catch (err) { if (window.console) console.error('Chart failed:', err); }
  });
})();
