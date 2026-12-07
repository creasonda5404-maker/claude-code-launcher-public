// TV Cursor Zoom - zoom the TradingView chart toward the mouse cursor.
// Scroll on the chart = zoom time + price at the cursor.
// Scroll on the price scale = price only. Scroll on the time scale = time only.
// Zooming OUT on the chart = time zooms out at the cursor and price goes back to auto-fit,
// so the candles fill the screen top to bottom (no squashing).
// Hold Shift while scrolling = TradingView's normal scrolling (no zoom).
// v1.2: also works when the price scale is a separate box next to the chart (TradingView Desktop app).
(() => {
  if (window.__tvCursorZoom) return;
  window.__tvCursorZoom = true;
  const SPEED = 0.0016; // bigger = faster zoom

  const model = () => {
    try { return window.TradingViewApi._activeChartWidgetWV.value()._chartWidget.model().model(); }
    catch (e) { return null; }
  };

  function zoomTime(m, x, f) {
    const ts = m.timeScale();
    const before = ts.coordinateToFloatIndex(x);
    ts.setBarSpacing(ts.barSpacing() * f);
    const after = ts.coordinateToFloatIndex(x);
    ts.setRightOffset(ts.rightOffset() + (before - after));
  }

  function zoomPrice(m, y, f, priceOnly) {
    const ms = m.mainSeries();
    const ps = ms.priceScale();
    if (f < 1 && !priceOnly) {                    // zooming out on the chart: let TradingView fit the candles
      if (!ps.isAutoScale()) ps.setMode({ autoScale: true });
      return;
    }
    const mode = ps.mode ? ps.mode() : {};
    if (mode.log || mode.percentage || mode.indexedTo100) return; // regular scale only
    const r = ps.priceRange();
    if (!r) return;
    const fv = ms.firstValue ? ms.firstValue() : null;
    const mn = r.minValue(), mx = r.maxValue();
    const yMax = ps.priceToCoordinate(mx, fv), yMin = ps.priceToCoordinate(mn, fv);
    if (!isFinite(yMax) || !isFinite(yMin) || yMin === yMax) return;
    const v = mx + (y - yMax) * (mn - mx) / (yMin - yMax); // price under the cursor
    if (ps.isAutoScale()) ps.setMode({ autoScale: false });
    ps.setPriceRange(new r.constructor(v - (v - mn) / f, v + (mx - v) / f));
  }

  window.addEventListener('wheel', (e) => {
    if (e.shiftKey || e.ctrlKey || e.metaKey) return;           // leave TradingView's own gestures alone
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;         // sideways trackpad swipe = normal pan
    const t = e.target;
    if (!t || !t.closest) return;
    let paneRow = t.closest('.chart-markup-table.pane');
    // The price scale can be its own box next to the chart (desktop app): link it to the chart in the same row.
    const priceAxis = !paneRow && t.closest('.price-axis-container');
    if (priceAxis) paneRow = priceAxis.parentElement && priceAxis.parentElement.querySelector('.chart-markup-table.pane');
    const timeAxis = t.closest('.chart-markup-table.time-axis');
    if (!paneRow && !timeAxis) return;
    const m = model();
    if (!m) return;
    const gui = (paneRow || document).querySelector('.chart-gui-wrapper');
    if (!gui) return;
    const rect = gui.getBoundingClientRect();
    const x = e.clientX - rect.left, y = e.clientY - rect.top;
    const overPlot = paneRow && !priceAxis && x >= 0 && x <= rect.width;
    const overPriceAxis = paneRow && (!!priceAxis || !overPlot);
    const panes = [...document.querySelectorAll('.chart-markup-table.pane')];
    const isMainPane = paneRow && m.panes && m.mainSeriesPane &&
      panes.indexOf(paneRow) === m.panes().indexOf(m.mainSeriesPane());

    const delta = e.deltaMode === 1 ? e.deltaY * 30 : e.deltaY;
    const f = Math.exp(-Math.max(-150, Math.min(150, delta)) * SPEED); // >1 = zoom in

    e.preventDefault();
    e.stopImmediatePropagation();
    try {
      if (overPlot || timeAxis) zoomTime(m, Math.max(0, Math.min(rect.width, x)), f);
      if ((overPlot || overPriceAxis) && isMainPane) zoomPrice(m, y, f, overPriceAxis);
      m.lightUpdate();
    } catch (err) { console.warn('[TV Cursor Zoom]', err); }
  }, { capture: true, passive: false });
})();
