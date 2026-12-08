(() => {
  'use strict';
  const D = window.OCEAN_DATA;
  const A = window.OCEAN_ANALYSIS;
  const $ = selector => document.querySelector(selector);
  if (!D || !A || !window.L || !window.WORLD_LAND) {
    $('#map').innerHTML = '<p style="color:white;padding:3rem">地图文件未能加载，请确认 data/ 与 vendor/ 文件夹完整。</p>';
    return;
  }

  const frames = D.frames;
  const state = {idx: 240, mode: 'monthly', layer: 'raster', period: 3,
    story: 'intro', region: 'mediterranean', selected: null, timer: null};
  const map = L.map('map', {crs: L.CRS.EPSG4326, zoomControl: false,
    attributionControl: false, minZoom: 1, maxZoom: 7,
    maxBounds: [[-90, -220], [90, 220]], maxBoundsViscosity: .85,
    preferCanvas: true}).setView([12, 0], 1);
  L.control.zoom({position: 'topright'}).addTo(map);
  for (const [name, zIndex] of [['heat', 220], ['land', 310], ['outline', 390], ['points', 420]]) {
    map.createPane(name);
    map.getPane(name).style.zIndex = zIndex;
  }
  L.geoJSON(window.WORLD_LAND, {pane: 'land', interactive: false,
    style: {color: '#789896', weight: .55, fillColor: '#e7e7d7', fillOpacity: 1}}).addTo(map);
  const markers = L.layerGroup().addTo(map);
  const outlines = L.layerGroup().addTo(map);
  const pointRenderer = L.canvas({pane: 'points', padding: .2});
  const bounds = [[-90, -180], [90, 180]];
  let overlay;
  let chartValues = A.globalAnnual;

  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const signed = (value, digits = 2) => `${value >= 0 ? '+' : ''}${value.toFixed(digits)}°C`;
  const coords = spot => `${Math.abs(spot.lat).toFixed(1)}°${spot.lat >= 0 ? 'N' : 'S'}，${Math.abs(spot.lon).toFixed(1)}°${spot.lon >= 0 ? 'E' : 'W'}`;
  const read = spot => spot.v[state.idx] === 0 ? null : (spot.v[state.idx] - 127) / 10;
  const periodKeys = ['0-9', '10-19', '20-25', '0-25'];
  const periodYears = [10, 10, 6, 26];
  const periodLabels = ['2000—2009', '2010—2019', '2020—2025', '2000—2025'];
  for (let year = 2000; year <= 2025; year++) {
    const option = document.createElement('option');
    option.value = year;
    option.textContent = `${year} 年`;
    $('#year').appendChild(option);
  }
  $('[data-figure="global"]').textContent = signed(A.change);
  $('[data-figure="warming-share"]').textContent = `${A.warmingShare.toFixed(1)}%`;
  for (const [key, region] of Object.entries(A.regions)) {
    $(`[data-figure="${key}"]`).textContent = signed(region.change);
  }

  function palette(value) {
    if (value == null) return '#778e93';
    if (value < -.8) return '#5e9ab1';
    if (value < .25) return '#c5cabb';
    if (value < 1) return '#e9b577';
    if (value < 2) return '#dd865c';
    return '#b3434c';
  }

  function closest(lat, lng) {
    const lon = ((lng + 180) % 360 + 360) % 360 - 180;
    let best = null;
    let distance = Infinity;
    for (const spot of D.spots) {
      let dx = Math.abs(lon - spot.lon);
      dx = Math.min(dx, 360 - dx);
      const d = (spot.lat - lat) ** 2 + (dx * Math.cos(lat * Math.PI / 180)) ** 2;
      if (d < distance) {best = spot; distance = d;}
    }
    return best;
  }

  function updateMarkers() {
    markers.clearLayers();
    if (state.mode !== 'monthly' || state.layer !== 'points') return;
    for (const spot of D.spots) {
      const value = read(spot);
      if (value == null) continue;
      const circle = L.circleMarker([spot.lat, spot.lon], {pane: 'points', renderer: pointRenderer,
        radius: clamp(2.5 + Math.abs(value) * .95, 2.5, 6), color: '#f8f0da',
        weight: .45, opacity: .5, fillColor: palette(value), fillOpacity: .86});
      circle.on('click', event => {L.DomEvent.stopPropagation(event); selectSpot(spot);});
      markers.addLayer(circle);
    }
  }

  function updateOutline() {
    outlines.clearLayers();
    if (state.story !== 'region') return;
    const region = A.regions[state.region];
    const [south, north] = region.lat;
    const [west, east] = region.lon;
    const parts = west < east ? [[west, east]] : [[west, 180], [-180, east]];
    for (const [left, right] of parts) {
      L.rectangle([[south, left], [north, right]], {pane: 'outline', color: '#f8dfad',
        weight: 2, dashArray: '5 5', fillColor: '#fff5dc', fillOpacity: .04,
        interactive: false}).addTo(outlines);
    }
  }

  function drawChart(values) {
    const canvas = $('#analysis-chart');
    const ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    const left = 38, right = W - 14, top = 19, bottom = H - 24;
    const low = Math.min(-.5, Math.floor(Math.min(...values) * 2) / 2 - .1);
    const high = Math.max(.6, Math.ceil(Math.max(...values) * 2) / 2 + .1);
    const x = index => left + index / 25 * (right - left);
    const y = value => bottom - (value - low) / (high - low) * (bottom - top);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#dd84522b';
    ctx.fillRect(x(16) - 5, top, right - x(16) + 5, bottom - top);
    ctx.fillStyle = '#99b8b22a';
    ctx.fillRect(left, top, x(9) - left + 5, bottom - top);
    ctx.strokeStyle = '#708f8d88';
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(left, y(0)); ctx.lineTo(right, y(0)); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#bed1c8';
    ctx.font = '15px Arial';
    ctx.fillText('0°C', 1, y(0) + 5);
    ctx.strokeStyle = '#f0bd8b';
    ctx.lineWidth = 3;
    ctx.beginPath();
    values.forEach((value, index) => index ? ctx.lineTo(x(index), y(value)) : ctx.moveTo(x(index), y(value)));
    ctx.stroke();
    values.forEach((value, index) => {
      ctx.beginPath(); ctx.arc(x(index), y(value), 3, 0, Math.PI * 2);
      ctx.fillStyle = '#f4c9a0'; ctx.fill();
    });
    const active = clamp(Math.floor(state.idx / 12), 0, 25);
    ctx.beginPath(); ctx.arc(x(active), y(values[active]), 7, 0, Math.PI * 2);
    ctx.fillStyle = '#e87558'; ctx.fill();
    ctx.strokeStyle = '#fff4df'; ctx.lineWidth = 2; ctx.stroke();
    chartValues = values;
  }

  function updateAnalysisPanel() {
    const visible = state.story === 'trend' || state.story === 'region';
    $('#analysis-panel').hidden = !visible || !!state.selected;
    if (!visible) return;
    const regional = state.story === 'region';
    const data = regional ? A.regions[state.region] : A;
    $('#region-tabs').hidden = !regional;
    $('#analysis-kicker').textContent = regional ? 'REGIONAL / ANNUAL' : 'GLOBAL / ANNUAL';
    $('#analysis-title').textContent = regional ? `${data.label} · 年均异常` : '全球海域 · 年均异常';
    $('#analysis-change').textContent = signed(data.change);
    $('#analysis-caption').textContent = regional
      ? '框内有效海域的面积加权平均；前十年与后十年差值。点击曲线选年份。'
      : '按有效海域样本网格面积加权；点击曲线选年份，地图切至该年 7 月。';
    document.querySelectorAll('[data-region]').forEach(button =>
      button.classList.toggle('selected', button.dataset.region === state.region));
    drawChart(data.annual || data.globalAnnual);
  }

  function render() {
    const stamp = frames[state.idx];
    const source = state.mode === 'monthly' ? `data/a-${stamp}.png`
      : state.mode === 'difference' ? 'data/decade-difference.png'
      : `data/recur-${periodKeys[state.period]}.png`;
    if (overlay) overlay.setUrl(source);
    else overlay = L.imageOverlay(source, bounds, {pane: 'heat', opacity: .9, interactive: false}).addTo(map);
    overlay.setOpacity(state.mode === 'monthly' && state.layer === 'points' ? .18 : .9);
    updateMarkers();
    updateOutline();
    $('#current-time').textContent = state.mode === 'monthly'
      ? `${stamp.slice(0, 4)} 年 ${Number(stamp.slice(4))} 月`
      : state.mode === 'difference' ? '2016—25 − 2000—09'
      : `${periodLabels[state.period]} 年`;
    $('#month').value = state.idx;
    $('#year').value = stamp.slice(0, 4);
    $('#monthly-controls').hidden = state.mode !== 'monthly';
    $('#difference-controls').hidden = state.mode !== 'difference';
    $('#repeat-controls').hidden = state.mode !== 'repeat';
    $('#layer-tabs').hidden = state.mode !== 'monthly';
    for (const mode of ['monthly', 'difference', 'repeat'])
      $(`#${mode}-tab`).classList.toggle('selected', state.mode === mode);
    $('#raster-tab').classList.toggle('selected', state.layer === 'raster');
    $('#point-tab').classList.toggle('selected', state.layer === 'points');
    document.querySelectorAll('[data-period]').forEach((button, index) =>
      button.classList.toggle('selected', index === state.period));
    $('#monthly-metric').textContent = `该月有效海域采样格点平均异常 ${signed(D.means[state.idx])}；≥ +1°C 的格点占 ${D.strong[state.idx].toFixed(1)}%（均未按面积加权）`;
    $('#repeat-metric').textContent = `${periodLabels[state.period]}：一年至少 3 个月 ≥ +1°C，记 1 个明显偏暖年；颜色表示其占本段 ${periodYears[state.period]} 年的比例。`;
    $('#map-note').textContent = state.mode === 'monthly'
      ? 'NOAA OISST v2.1 · 相对 1991—2020 同月均值'
      : state.mode === 'difference' ? '相同月份的十年平均异常之差 · 单位 °C'
      : '明显偏暖年份比例 · 每年至少 3 个月 ≥ +1°C';
    updateAnalysisPanel();
    if (state.selected) drawInspector(state.selected);
  }

  function stop() {
    if (state.timer) {clearInterval(state.timer); state.timer = null;}
    $('#play').textContent = '▶';
    $('#play').setAttribute('aria-label', '播放月份');
  }
  function setMonth(index, fromChart = false) {
    state.idx = clamp(Number(index), 0, frames.length - 1);
    state.mode = 'monthly';
    if (!fromChart) state.story = 'manual';
    render();
  }
  function switchMode(mode) {
    stop(); state.mode = mode; state.story = 'manual'; state.selected = null;
    $('#inspector').hidden = true; render();
  }
  $('#monthly-tab').onclick = () => switchMode('monthly');
  $('#difference-tab').onclick = () => switchMode('difference');
  $('#repeat-tab').onclick = () => switchMode('repeat');
  $('#raster-tab').onclick = () => {state.layer = 'raster'; render();};
  $('#point-tab').onclick = () => {state.layer = 'points'; render();};
  $('#month').oninput = event => {stop(); setMonth(event.target.value);};
  $('#year').onchange = event => {stop(); setMonth((Number(event.target.value) - 2000) * 12 + Number(frames[state.idx].slice(4)) - 1);};
  $('#previous').onclick = () => {stop(); setMonth(state.idx - 1);};
  $('#next').onclick = () => {stop(); setMonth(state.idx + 1);};
  $('#play').onclick = () => {
    if (state.timer) {stop(); return;}
    state.mode = 'monthly'; state.story = 'manual';
    state.timer = setInterval(() => setMonth((state.idx + 1) % frames.length), 650);
    $('#play').textContent = 'Ⅱ'; $('#play').setAttribute('aria-label', '暂停播放');
  };
  document.querySelectorAll('[data-period]').forEach((button, index) => button.onclick = () => {
    stop(); state.period = index; state.mode = 'repeat'; state.story = 'manual'; render();
  });
  $('#reset-map').onclick = () => {
    state.story = 'manual'; state.selected = null; $('#inspector').hidden = true;
    $('#place-name').textContent = '全球海域'; render();
    map.flyTo([12, 0], 1, {duration: .7});
  };

  function selectSpot(spot) {
    state.selected = spot;
    $('#inspector').hidden = false;
    $('#inspect-name').textContent = '邻近采样点的逐月异常';
    $('#inspect-coordinate').textContent = `采样点：${coords(spot)} · 约 6° 间隔`;
    $('#place-name').textContent = coords(spot);
    updateAnalysisPanel(); drawInspector(spot);
  }
  map.on('click', event => {const spot = closest(event.latlng.lat, event.latlng.lng); if (spot) selectSpot(spot);});
  $('#close-inspector').onclick = () => {
    state.selected = null; $('#inspector').hidden = true;
    updateAnalysisPanel();
  };
  function drawInspector(spot) {
    const canvas = $('#sparkline'), ctx = canvas.getContext('2d');
    const W = canvas.width, H = canvas.height;
    const x = index => 22 + index / (frames.length - 1) * (W - 30);
    const y = value => clamp(H / 2 - value * 15, 7, H - 10);
    ctx.clearRect(0, 0, W, H);
    ctx.strokeStyle = '#aac8c6aa'; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(22, y(0)); ctx.lineTo(W - 8, y(0)); ctx.stroke();
    ctx.setLineDash([]); ctx.strokeStyle = '#e9b787'; ctx.lineWidth = 1.4;
    ctx.beginPath();
    let open = false;
    spot.v.forEach((packed, index) => {
      if (!packed) {open = false; return;}
      if (open) ctx.lineTo(x(index), y((packed - 127) / 10));
      else ctx.moveTo(x(index), y((packed - 127) / 10));
      open = true;
    });
    ctx.stroke();
    const value = read(spot);
    if (value != null) {
      ctx.fillStyle = '#e76e58'; ctx.beginPath(); ctx.arc(x(state.idx), y(value), 3, 0, Math.PI * 2); ctx.fill();
    }
    ctx.fillStyle = '#bfd1c6'; ctx.font = '11px Arial';
    for (const year of [2000, 2005, 2010, 2015, 2020, 2025])
      ctx.fillText(String(year), x((year - 2000) * 12), H - 2);
    $('#inspect-value').textContent = state.mode === 'monthly'
      ? `所选月：${value == null ? '无有效值' : signed(value, 1)}`
      : '曲线：2000—2025 年逐月异常';
  }

  function selectRegion(key) {
    stop(); state.story = 'region'; state.region = key; state.mode = 'difference';
    state.selected = null; $('#inspector').hidden = true;
    const region = A.regions[key];
    $('#place-name').textContent = region.label;
    map.flyTo(region.center, region.zoom, {duration: .7});
    render();
  }
  document.querySelectorAll('[data-region]').forEach(button =>
    button.onclick = () => selectRegion(button.dataset.region));
  function chartYear(yearIndex) {
    stop(); state.selected = null; $('#inspector').hidden = true;
    setMonth(yearIndex * 12 + 6, true);
  }
  $('#analysis-chart').addEventListener('click', event => {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - rect.left) / rect.width * 620;
    chartYear(clamp(Math.round((x - 38) / (620 - 52) * 25), 0, 25));
  });
  $('#analysis-chart').addEventListener('keydown', event => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    chartYear(clamp(Math.floor(state.idx / 12) + (event.key === 'ArrowRight' ? 1 : -1), 0, 25));
  });

  const views = {
    intro: {center: [10, 0], zoom: 1, idx: 240, mode: 'monthly', place: '全球海域'},
    cycle: {center: [48, -30], zoom: 2, idx: 282, mode: 'monthly', place: '北大西洋'},
    trend: {center: [10, 0], zoom: 1, idx: 306, mode: 'monthly', place: '全球海域'},
    difference: {center: [10, 0], zoom: 1, mode: 'difference', place: '全球海域'},
    region: {center: [38, 15], zoom: 3, mode: 'difference', place: '地中海'},
    repeat: {center: [10, 0], zoom: 1, mode: 'repeat', period: 3, place: '全球海域'},
  };
  function showView(name) {
    const view = views[name];
    if (!view) return;
    stop(); state.story = name; state.mode = view.mode; state.layer = 'raster';
    if (view.idx != null) state.idx = view.idx;
    if (view.period != null) state.period = view.period;
    if (name === 'region') state.region = 'mediterranean';
    state.selected = null; $('#inspector').hidden = true;
    $('#place-name').textContent = view.place;
    render(); map.flyTo(view.center, view.zoom, {duration: .7});
  }
  document.querySelectorAll('[data-action]').forEach(button => button.onclick = () => showView(button.dataset.action));

  const chapters = [...document.querySelectorAll('.chapter')];
  let pendingScroll = false;
  function onScroll() {
    if (pendingScroll) return;
    pendingScroll = true;
    requestAnimationFrame(() => {
      pendingScroll = false;
      const targetY = innerHeight * (innerWidth <= 760 ? .78 : .5);
      const active = chapters.find(chapter => {
        const box = chapter.getBoundingClientRect();
        return box.top <= targetY && box.bottom > targetY;
      });
      if (active && active.dataset.view !== window.lastStoryView) {
        window.lastStoryView = active.dataset.view;
        showView(active.dataset.view);
      }
      const doc = document.documentElement;
      $('#progress').style.width = `${100 * scrollY / Math.max(1, doc.scrollHeight - innerHeight)}%`;
    });
  }
  window.addEventListener('scroll', onScroll, {passive: true});
  window.addEventListener('resize', () => map.invalidateSize());
  render();
  setTimeout(() => {map.invalidateSize(); onScroll();}, 100);
})();
