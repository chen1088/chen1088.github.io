/* The layout is precomputed so the checked-out explorer works from file://. */
(() => {
  "use strict";

  const namespace = "http://www.w3.org/2000/svg";
  const isContext = item => ["Section", "Subsection", "Overview", "Definition"].includes(item.kind);
  const markTypes = [
    { type: "verified", label: "Verified" },
    { type: "important", label: "Important", icon: "#i-star" },
    { type: "revisit", label: "Revisit", icon: "#i-flag" },
  ];
  const svgElement = (name, attributes = {}) => {
    const element = document.createElementNS(namespace, name);
    for (const [key, value] of Object.entries(attributes)) {
      element.setAttribute(key, value);
    }
    return element;
  };

  function mount(container, {
    items, graph = window.PROOF_DATA.graph, onSelect, initialId = "th:separation", onViewChange, onNodesShown,
    isMarked = () => false, onToggleMark,
    isGroupPicking = () => false, isGroupSelected = () => false, onToggleGroup
  }) {
    const byId = new Map(items.map(item => [item.id, item]));
    const viewport = svgElement("svg", {
      class: "proof-graph-viewport",
      role: "group",
      "aria-label": "Interactive proof dependency graph",
    });
    const layer = svgElement("g");
    const traceLayer = svgElement("g", { class: "proof-graph-trace", "aria-hidden": "true" });
    const defs = svgElement("defs");
    for (const [id, color] of [["proof", "#82978b"], ["selected", "#30654e"]]) {
      const marker = svgElement("marker", {
        id: "proof-graph-tip-" + id, viewBox: "0 0 8 8", refX: 7.8, refY: 4,
        markerWidth: 6, markerHeight: 6, orient: "auto", markerUnits: "userSpaceOnUse",
      });
      marker.append(svgElement("path", { d: "M0,0.8 L8,4 L0,7.2 L2.4,4 Z", fill: color }));
      defs.append(marker);
    }
    viewport.append(defs, layer);
    container.classList.add("proof-graph-surface");
    container.replaceChildren(viewport);

    let mode = "full";
    let selected = byId.has(initialId) ? initialId : items[0].id;
    let layout;
    let hoveredId, focusedId, tracedId;
    let drag;
    let suppressClick = false;
    let camera = { x: 0, y: 0, scale: 1 };
    let fullCamera;
    let frameWidth = 0;
    let frameHeight = 0;

    function viewChanged() {
      layer.setAttribute("transform", `translate(${camera.x} ${camera.y}) scale(${camera.scale})`);
      if (onViewChange) onViewChange({ mode, scale: camera.scale });
    }

    function fit(initial = false) {
      if (!frameWidth || !frameHeight) return;
      const [left, top, right, bottom] = layout.bounds;
      const width = right - left, height = bottom - top;
      const inset = Math.min(24, frameWidth * 0.05, frameHeight * 0.05);
      const maxFitScale = Math.min(2.5, Math.max(1.55, frameWidth / 600));
      const fitScale = Math.min((frameWidth - 2 * inset) / width,
                                (frameHeight - 2 * inset) / height, maxFitScale);
      // Fit the whole board on a large display. On narrower panels where
      // the 16px entry numbers would fall below about 13px, start at reading size.
      const scale = initial && fitScale < 0.8 ? 1 : fitScale;
      camera = {
        x: Math.max(inset, (frameWidth - width * scale) / 2) - left * scale,
        y: Math.max(inset, (frameHeight - height * scale) / 2) - top * scale,
        scale,
      };
      if (initial && fitScale < 0.8) {
        const [x, y] = layout.nodes[selected];
        camera.x = Math.min(inset - left * scale, Math.max(frameWidth - inset - right * scale,
          frameWidth / 2 - x * scale));
        camera.y = Math.min(inset - top * scale, Math.max(frameHeight - inset - bottom * scale,
          frameHeight / 2 - y * scale));
      }
      viewChanged();
    }

    function zoom(factor, x = frameWidth / 2, y = frameHeight / 2) {
      if (!(factor > 0) || !frameWidth || !frameHeight) return;
      const minScale = Math.min(0.25, 0.9 * frameWidth / graph.full.width,
                                0.9 * frameHeight / graph.full.height);
      const scale = Math.max(minScale, Math.min(5, factor * camera.scale));
      const ratio = scale / camera.scale;
      camera.x = x - ratio * (x - camera.x);
      camera.y = y - ratio * (y - camera.y);
      camera.scale = scale;
      viewChanged();
    }

    function keepInView(id) {
      if (!frameWidth || !frameHeight) return;
      const [x, y, w, h] = layout.nodes[id];
      const cx = x * camera.scale + camera.x;
      const cy = y * camera.scale + camera.y;
      const hw = w * camera.scale / 2;
      const hh = h * camera.scale / 2;
      function revealShift(center, half, frame) {
        if (center - half >= 0 && center + half <= frame) return 0;
        const margin = Math.min(12, frame * 0.05);
        if (half * 2 + margin * 2 > frame) return frame / 2 - center;
        if (center - half < 0) return margin - (center - half);
        return frame - margin - (center + half);
      }
      const dx = revealShift(cx, hw, frameWidth);
      const dy = revealShift(cy, hh, frameHeight);
      if (dx || dy) {
        camera.x += dx;
        camera.y += dy;
        viewChanged();
      }
    }

    function syncMark(control) {
      const { markId, markType } = control.dataset;
      const attr = markType === "verified" ? "aria-checked" : "aria-pressed";
      control.setAttribute(attr, Boolean(isMarked(markId, markType)));
    }

    function markButton(item, mark, x, y, active) {
      const label = `${mark.label}, ${item.kind} ${item.number}`;
      const control = svgElement("g", {
        class: "proof-graph-mark", transform: `translate(${x},${y})`,
        role: mark.icon ? "button" : "checkbox", tabindex: active ? 0 : -1,
        "data-mark-id": item.id, "data-mark-type": mark.type,
        "data-selected": active, "aria-label": label,
      });
      const title = svgElement("title");
      title.textContent = label;
      control.append(title, svgElement("rect", {
        class: "mark-hit", x: -11.5, y: -8.5, width: 23, height: 17, rx: 2.5,
      }));
      if (mark.icon) {
        control.append(svgElement("use", {
          href: mark.icon, class: "mark-icon", x: -7, y: -7, width: 14, height: 14,
        }));
      } else {
        control.dataset.verifyId = item.id;
        control.append(
          svgElement("rect", { class: "verify-box", x: -5.5, y: -5.5, width: 11, height: 11, rx: 2 }),
          svgElement("path", { class: "verify-tick", d: "M-3.3,0 L-1,2.4 L3.6,-2.9" })
        );
      }
      syncMark(control);
      return control;
    }

    function refreshTrace() {
      const inspecting = hoveredId || focusedId;
      const id = inspecting || selected;
      layer.classList.toggle("is-tracing", Boolean(inspecting));
      if (tracedId === id) return;
      tracedId = id;
      const endpoints = new Set([id]);
      const casings = document.createDocumentFragment();
      const arrows = document.createDocumentFragment();
      for (const [from, to, d] of layout.paths) {
        if (from !== id && to !== id) continue;
        endpoints.add(from);
        endpoints.add(to);
        casings.append(svgElement("path", { d, class: "trace-casing" }));
        arrows.append(svgElement("path", {
          d, class: "trace-arrow",
          "data-uses-definition": isContext(byId.get(from)),
          "marker-end": "url(#proof-graph-tip-selected)",
        }));
      }
      // Draw every casing below every traced arrow, so a crossing cannot
      // erase a second highlighted arrow or its tip.
      traceLayer.replaceChildren(casings, arrows);
      for (const node of layer.querySelectorAll("[data-node-id]")) {
        node.classList.toggle("trace-endpoint", endpoints.has(node.dataset.nodeId));
      }
    }

    function paint() {
      layout = mode === "full" ? graph.full : graph.focus[selected];
      const fragment = document.createDocumentFragment();
      const solidArrows = document.createDocumentFragment();
      for (const [from, , d] of layout.paths) {
        const usesDefinition = isContext(byId.get(from));
        const arrow = svgElement("path", {
          d, class: "proof-graph-edge",
          "data-uses-definition": usesDefinition,
          "marker-end": "url(#proof-graph-tip-proof)",
          "aria-hidden": "true",
        });
        if (usesDefinition) fragment.append(arrow);
        else solidArrows.append(svgElement("path", { d, class: "proof-graph-casing", "aria-hidden": "true" }), arrow);
      }
      // A solid arrow crosses over earlier lines with a small break in the
      // lower line. Context arrows keep their dotted pattern underneath.
      fragment.append(solidArrows, traceLayer);
      for (const [id, [x, y, width, height]] of Object.entries(layout.nodes)) {
        const item = byId.get(id);
        const active = id === selected;
        const category = id === "th:separation" ? "Main theorem" : item.kind;
        const label = category + " " + item.number + (item.title ? " · " + item.title : "");
        const node = svgElement("g", {
          transform: `translate(${x},${y})`, class: "proof-graph-node",
          role: "button", tabindex: active ? 0 : -1, "data-node-id": id,
          "data-kind": item.kind, "aria-current": active,
          "aria-label": label,
        });
        const title = svgElement("title");
        title.textContent = label;
        const rect = svgElement("rect", {
          class: "proof-graph-box", x: -width / 2, y: -height / 2,
          width, height, rx: isContext(item) ? 7 : 4,
        });
        const groupOutline = svgElement("rect", {
          class: "proof-graph-group-outline", "aria-hidden": "true",
          x: -width / 2 - 3, y: -height / 2 - 3, width: width + 6, height: height + 6,
          rx: isContext(item) ? 10 : 7,
        });
        const caption = svgElement("text", { class: "proof-graph-category", y: onToggleMark ? 9.5 - height / 2 : -4.8 });
        caption.textContent = category;
        const number = svgElement("text", { class: "proof-graph-number", y: onToggleMark ? 2 : 14.4 });
        number.textContent = item.number || ({
          "text:abstract": "Abstract", "text:length-scales": "Lengths",
          "text:how-the-results-fit-together": "Guide",
        }[id] || "Intro");
        node.append(title, groupOutline, rect, caption, number);
        fragment.append(node);
        if (onToggleMark) {
          markTypes.forEach((mark, index) => {
            fragment.append(markButton(item, mark, x + (index - 1) * 24, y + height / 2 - 9.5, active));
          });
        }
      }
      layer.replaceChildren(fragment);
      hoveredId = focusedId = tracedId = null;
      refreshTrace();
      refreshGroupSelection();
      if (onNodesShown) onNodesShown(Object.keys(layout.nodes).length);
    }

    function select(id, reveal = true) {
      if (!byId.has(id) || id === selected) return;
      selected = id;
      paint();
      if (mode === "focus") fit();
      else if (reveal) keepInView(id);
    }

    function setMode(next) {
      if ((next !== "full" && next !== "focus") || next === mode) return;
      if (mode === "full") fullCamera = { ...camera };
      mode = next;
      paint();
      if (mode === "focus") fit();
      else {
        camera = fullCamera;
        viewChanged();
        keepInView(selected);
      }
    }

    function choose(id, focus) {
      if (isGroupPicking()) {
        onToggleGroup(id);
        refreshGroupSelection();
        return;
      }
      select(id, false);
      onSelect(id);
      if (focus) {
        const node = layer.querySelector('[aria-current="true"]');
        node.focus({ preventScroll: true });
      }
    }

    function refreshGroupSelection() {
      const picking = isGroupPicking();
      const instruction = picking
        ? "Choose a node to add it to or remove it from the group comment."
        : "Choose a node to read it.";
      viewport.setAttribute("aria-description", instruction + " Hover or focus a node to highlight its arrows. Arrow keys move between nodes. Tab to the verification, star, and flag controls. Press Space to toggle a mark. Drag to pan. Use plus and minus to zoom and 0 to fit the graph.");
      for (const node of layer.querySelectorAll("[data-node-id]")) {
        const id = node.dataset.nodeId;
        const included = isGroupSelected(id);
        node.setAttribute("data-group-selected", included);
        node.setAttribute("aria-pressed", picking ? included : id === selected);
        if (included && !picking) node.setAttribute("aria-description", "Included in the group comment.");
        else node.removeAttribute("aria-description");
      }
    }

    function refreshMarks() {
      for (const control of layer.querySelectorAll("[data-mark-id]")) syncMark(control);
    }

    function toggleMark(control) {
      onToggleMark(control.dataset.markId, control.dataset.markType);
      syncMark(control);
    }

    function hoverControl(event, target) {
      if (event.pointerType === "touch" || (drag && suppressClick)) return;
      const control = target?.closest?.("[data-node-id], [data-mark-id]");
      hoveredId = control && layer.contains(control) ? control.dataset.nodeId || control.dataset.markId : null;
      refreshTrace();
    }
    viewport.addEventListener("pointerover", event => hoverControl(event, event.target));
    viewport.addEventListener("pointerout", event => hoverControl(event, event.relatedTarget));

    // Only the focused node and its three controls participate in tab navigation.
    viewport.addEventListener("focusin", event => {
      const control = event.target.closest("[data-node-id], [data-mark-id]");
      if (!control) return;
      const id = control.dataset.nodeId || control.dataset.markId;
      focusedId = control.matches(":focus-visible") ? id : null;
      if (focusedId) hoveredId = null;
      refreshTrace();
      if (control.getAttribute("tabindex") === "0") return;
      for (const current of layer.querySelectorAll('[tabindex="0"]')) current.setAttribute("tabindex", -1);
      const escaped = CSS.escape(id);
      for (const paired of layer.querySelectorAll(`[data-node-id="${escaped}"], [data-mark-id="${escaped}"]`)) {
        paired.setAttribute("tabindex", 0);
      }
    });
    viewport.addEventListener("focusout", event => {
      if (layer.contains(event.relatedTarget)) return;
      focusedId = null;
      refreshTrace();
    });

    viewport.addEventListener("click", event => {
      if (suppressClick) return;
      const mark = event.target.closest("[data-mark-id]");
      if (mark) {
        toggleMark(mark);
        return;
      }
      const node = event.target.closest("[data-node-id]");
      if (node) choose(node.dataset.nodeId, false);
    });

    viewport.addEventListener("keydown", event => {
      const control = event.target.closest("[data-node-id], [data-mark-id]");
      if (!control) return;
      const id = control.dataset.nodeId || control.dataset.markId;
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (event.repeat) return;
        if (control.dataset.markType) toggleMark(control);
        else choose(id, true);
        return;
      }
      if (["+", "=", "-", "0"].includes(event.key)) {
        event.preventDefault();
        if (event.key === "0") fit();
        else zoom(event.key === "-" ? 1 / 1.25 : 1.25);
        return;
      }
      const direction = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
      if (!direction) return;
      event.preventDefault();
      const [x, y] = layout.nodes[id];
      const [dx, dy] = direction;
      let best, bestDistance = Infinity;
      for (const [key, [cx, cy]] of Object.entries(layout.nodes)) {
        const along = (cx - x) * dx + (cy - y) * dy;
        const across = Math.abs((cx - x) * dy - (cy - y) * dx);
        if (along <= 0 || across > along * 2) continue;
        const distance = along + 2 * across;
        if (distance < bestDistance) {
          best = key;
          bestDistance = distance;
        }
      }
      if (best) {
        keepInView(best);
        const escaped = CSS.escape(best);
        const next = layer.querySelector(control.dataset.markType
          ? `[data-mark-type="${control.dataset.markType}"][data-mark-id="${escaped}"]`
          : `[data-node-id="${escaped}"]`);
        next.focus({ preventScroll: true });
      }
    });

    viewport.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0) return;
      suppressClick = false;
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY, startX: camera.x, startY: camera.y };
    });
    viewport.addEventListener("pointermove", event => {
      if (!drag || drag.id !== event.pointerId) return;
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      if (!suppressClick && Math.hypot(dx, dy) < 5) return;
      if (!suppressClick) {
        viewport.setPointerCapture(event.pointerId);
        viewport.classList.add("is-dragging");
        hoveredId = null;
        refreshTrace();
      }
      suppressClick = true;
      camera.x = drag.startX + dx;
      camera.y = drag.startY + dy;
      viewChanged();
    });
    function finishDrag(event) {
      if (!drag || drag.id !== event.pointerId) return;
      drag = undefined;
      viewport.classList.remove("is-dragging");
      if (viewport.hasPointerCapture(event.pointerId)) viewport.releasePointerCapture(event.pointerId);
    }
    viewport.addEventListener("pointerup", finishDrag);
    viewport.addEventListener("pointercancel", finishDrag);
    viewport.addEventListener("pointerleave", event => {
      if (!viewport.hasPointerCapture(event.pointerId)) finishDrag(event);
    });
    viewport.addEventListener("wheel", event => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const rect = viewport.getBoundingClientRect();
      zoom(Math.exp(-0.012 * event.deltaY), event.clientX - rect.left, event.clientY - rect.top);
    }, { passive: false });

    function updateFrame() {
      const width = container.clientWidth, height = container.clientHeight;
      if (!width || !height) return;
      const initial = frameWidth === 0;
      frameWidth = width;
      frameHeight = height;
      if (mode === "focus") fit();
      else if (initial) fit(true);
    }
    paint();
    updateFrame();
    const resize = new ResizeObserver(updateFrame);
    resize.observe(container);
    return { select, zoom, fit, setMode, refreshMarks, refreshGroupSelection, getMode: () => mode, destroy: () => resize.disconnect() };
  }

  window.ProofGraph = { mount };
})();
