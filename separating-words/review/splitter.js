"use strict";

(() => {
  const workspace = document.querySelector(".workspace");
  const graph = document.getElementById("map-panel");
  const divider = document.getElementById("column-divider");
  const storageKey = "swp-polylog:humanization:graph-width";
  let drag = null;

  try {
    const saved = Number(localStorage.getItem(storageKey));
    if (saved > 0 && saved < 100) workspace.style.setProperty("--graph-width", saved + "%");
  } catch { /* The divider also works without browser storage. */ }

  function bounds() {
    const min = parseFloat(getComputedStyle(workspace).getPropertyValue("--pane-min"));
    return {min, max: workspace.clientWidth - divider.offsetWidth - min};
  }

  function setWidth(pixels) {
    const {min, max} = bounds();
    const width = Math.max(min, Math.min(max, pixels));
    workspace.style.setProperty("--graph-width", (100 * width / workspace.clientWidth) + "%");
  }

  function saveWidth() {
    const width = workspace.style.getPropertyValue("--graph-width");
    try {
      if (width) localStorage.setItem(storageKey, String(parseFloat(width)));
      else localStorage.removeItem(storageKey);
    } catch { /* Keep the current split for this visit. */ }
  }

  function updateAccessibleValue() {
    if (!divider.offsetWidth) return;
    const {min, max} = bounds();
    const percent = width => String(Math.round(100 * width / workspace.clientWidth));
    divider.setAttribute("aria-valuemin", percent(min));
    divider.setAttribute("aria-valuemax", percent(max));
    divider.setAttribute("aria-valuenow", percent(graph.getBoundingClientRect().width));
    divider.setAttribute("aria-valuetext", divider.getAttribute("aria-valuenow") + "% graph width");
  }
  const observer = new ResizeObserver(updateAccessibleValue);
  observer.observe(workspace);
  observer.observe(graph);

  divider.addEventListener("pointerdown", event => {
    if (drag || !event.isPrimary || event.button !== 0) return;
    divider.setPointerCapture(event.pointerId);
    drag = {id: event.pointerId, offset: event.clientX - divider.getBoundingClientRect().left};
    workspace.classList.add("is-resizing");
  });

  divider.addEventListener("pointermove", event => {
    if (drag?.id !== event.pointerId) return;
    setWidth(event.clientX - workspace.getBoundingClientRect().left - drag.offset);
  });

  function endDrag(event) {
    if (drag?.id !== event.pointerId) return;
    drag = null;
    workspace.classList.remove("is-resizing");
    saveWidth();
  }
  divider.addEventListener("pointerup", endDrag);
  divider.addEventListener("pointercancel", endDrag);
  divider.addEventListener("lostpointercapture", endDrag);

  divider.addEventListener("keydown", event => {
    const width = graph.getBoundingClientRect().width;
    switch (event.key) {
      case "ArrowLeft": setWidth(width - 32); break;
      case "ArrowRight": setWidth(width + 32); break;
      case "Home": setWidth(bounds().min); break;
      case "End": setWidth(bounds().max); break;
      default: return;
    }
    event.preventDefault();
    saveWidth();
  });

  divider.addEventListener("dblclick", () => {
    workspace.style.removeProperty("--graph-width");
    saveWidth();
  });
})();
