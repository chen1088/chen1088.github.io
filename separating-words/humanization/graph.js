/* The layout is precomputed so the checked-out explorer works from file://. */
(() => {
  "use strict";

  const namespace = "http://www.w3.org/2000/svg";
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
    items, graph, onSelect, onRead, initialId = "th:separation", onViewChange, onNodesShown,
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
    for (const [id, color] of [["proof", "#82978b"], ["selected", "#30654e"], ["definition", "#224e78"]]) {
      const marker = svgElement("marker", {
        id: "proof-graph-tip-" + id, viewBox: "0 0 8 8", refX: 7.8, refY: 4,
        markerWidth: id === "definition" ? 8 : 6, markerHeight: id === "definition" ? 8 : 6,
        orient: "auto", markerUnits: "userSpaceOnUse",
      });
      marker.append(svgElement("path", { d: "M0,0.8 L8,4 L0,7.2 L2.4,4 Z", fill: color }));
      defs.append(marker);
    }
    const useEdges = svgElement("g", { id: "definition-edges", "aria-hidden": "true" });
    const extraLayer = svgElement("g", { id: "definition-users", role: "group", "aria-label": "Other results using this term" });
    const arrowsByUser = new Map();
    let extraIds = [];
    viewport.append(defs, layer);
    container.classList.add("proof-graph-surface");
    container.replaceChildren(viewport);

    let mode = "focus";
    let selected = initialId;
    const cards = new Map();
    let tabStop, linkedTerm;
    let terms = [];
    let manualView = false;
    let endpoints = new Set();
    let layout;
    let hoveredId, focusedId, tracedId, tracedUse;
    let drag;
    let suppressClick = false;
    let camera = { x: 0, y: 0, scale: 1 };
    let fullCamera;
    let frameWidth = 0;
    let frameHeight = 0;

    // Definitions share the proof layer's coordinate system, zoom, pan,
    // keyboard navigation and selection handling. Only this small group
    // changes when the user expands or collapses the same result.
    const termLayer = svgElement("g", { id: "definition-nodes", role: "group", "aria-label": "Definitions and notation" });
    const actions = svgElement("g", { id: "definition-sources" });
    const measure = document.createElement("canvas").getContext("2d");
    measure.font = "10.5px Arial";
    const labels = new Map();

    function termLabel(item) {
      if (labels.has(item.id)) return labels.get(item.id);
      const fits = line => measure.measureText(line).width <= 88;
      const words = item.title.split(/\s+/);
      const lines = [words.shift()];
      for (const word of words) {
        if (lines.length === 1 && !fits(lines[0] + " " + word)) lines.push(word);
        else lines[lines.length - 1] += " " + word;
      }
      for (let i = 0; i < lines.length; i++) {
        let line = lines[i];
        if (fits(line)) continue;
        while (line && !fits(line + "…")) line = line.slice(0, -1);
        lines[i] = line + "…";
      }
      labels.set(item.id, lines);
      return lines;
    }

    function drawTerms() {
      const positions = TermLayout.place(layout, selected, terms.length, mode === "full");
      const nodes = document.createDocumentFragment();
      terms.forEach((item, i) => {
        const box = positions[i];
        const [x, y, w, h] = box;
        const label = item.kind + " " + item.number + " · " + item.title;
        const node = svgElement("g", {
          class: "proof-graph-node definition-node", transform: `translate(${x},${y})`,
          role: "button", tabindex: -1, "data-node-id": item.id, "data-kind": item.kind,
          "aria-current": false, "aria-label": label
        });
        const title = svgElement("title");
        title.textContent = label;
        const rect = svgElement("rect", {
          class: "proof-graph-box", x: -w / 2, y: -h / 2, width: w, height: h, rx: 8
        });
        const lines = termLabel(item);
        const number = svgElement("text", { class: "definition-number", y: 13 - h / 2 });
        number.textContent = item.number;
        node.append(title, rect, number);
        lines.forEach((line, i) => {
          const name = svgElement("text", { class: "definition-name", y: h / 2 - (lines.length > 1 ? 32 - i * 11 : 26) });
          name.textContent = line;
          node.append(name);
        });
        appendCard(nodes, item, box, node, false);
      });
      termLayer.replaceChildren(nodes);
    }

    function drawTermLinks() {
      useEdges.replaceChildren();
      arrowsByUser.clear();
      extraLayer.replaceChildren();
      actions.remove();
      layer.classList.toggle("showing-uses", Boolean(linkedTerm));
      // The neighborhood may omit results outside the selected lemma's
      // proof dependencies. Add just those cards, without moving the proof.
      extraIds = linkedTerm ? linkedTerm.users.filter(key => !cards.has(key)) : [];
      onNodesShown?.(Object.keys(layout.nodes).length + extraIds.length, linkedTerm);
      if (!linkedTerm) return;
      const { id, pdf, source, users } = linkedTerm;
      const { node, box } = cards.get(id);
      setActive(id, true);
      const occupied = Array.from(cards.values(), card => card.box);
      const additions = TermLayout.users(layout, box, extraIds.length, occupied);
      extraIds.forEach((key, i) => addResult(extraLayer, key, additions[i]));
      const targets = users.map(key => cards.get(key).box);
      const paths = TermLayout.routes(box, targets, occupied.concat(additions), mode === "full");
      users.forEach((key, i) => {
        const path = svgElement("path", {
          class: "definition-edge", "data-from": id, "data-to": key,
          d: paths.get(targets[i]), "marker-end": "url(#proof-graph-tip-definition)"
        });
        const target = cards.get(key).node;
        target.classList.add("uses-term");
        arrowsByUser.set(key, { path, target });
        useEdges.append(path);
      });
      actions.setAttribute("transform", node.getAttribute("transform"));
      actions.replaceChildren();
      for (const [key, caption, href, x] of [
        ["definition-page", "PDF", pdf, -31],
        ["linked-definition", "Read", "#" + id, 0],
        ["definition-line", "TeX", source, 31]
      ]) {
        const anchor = svgElement("a", { id: key, href, "aria-label": caption + " · " + byId.get(id).title });
        if (key !== "linked-definition") {
          anchor.setAttribute("target", "_blank");
          anchor.setAttribute("rel", "noopener noreferrer");
        }
        // Leave the number and the three review controls clickable.
        const hit = svgElement("rect", { x: x - 14, y: -9, width: 28, height: 18, fill: "transparent" });
        const text = svgElement("text", { x, y: 4, "pointer-events": "none" });
        text.textContent = caption;
        anchor.append(hit, text);
        actions.append(anchor);
      }
      termLayer.append(actions);
    }

    function bounds(local, ids = terms.map(item => item.id).concat(extraIds)) {
      const [x, y, w, h] = layout.nodes[selected];
      let [left, top, right, bottom] = local ? [x - w/2, y - h/2, x + w/2, y + h/2] : layout.bounds;
      for (const id of ids) {
        const [cx, cy, width, height] = cards.get(id).box;
        left = Math.min(left, cx - width/2);
        top = Math.min(top, cy - height/2);
        right = Math.max(right, cx + width/2);
        bottom = Math.max(bottom, cy + height/2);
      }
      return [left, top, right, bottom];
    }

    function viewChanged() {
      layer.setAttribute("transform", `translate(${camera.x} ${camera.y}) scale(${camera.scale})`);
      termLayer.classList.toggle("compact", camera.scale < 0.68);
      if (onViewChange) onViewChange({ mode, scale: camera.scale });
    }

    function fitUses() {
      if (linkedTerm) fit(false, [linkedTerm.id, ...linkedTerm.users]);
    }

    function fit(initial = false, ids) {
      manualView = !initial;
      if (!frameWidth || !frameHeight) return;
      const local = initial && mode === "full" && terms.length > 0;
      let [left, top, right, bottom] = bounds(local || Boolean(ids), ids);
      if (ids) {
        // A link may run outside the rectangle enclosing the chosen cards.
        const line = useEdges.getBBox();
        left = Math.min(left, line.x);
        top = Math.min(top, line.y);
        right = Math.max(right, line.x + line.width);
        bottom = Math.max(bottom, line.y + line.height);
      }
      const width = right - left, height = bottom - top;
      const inset = Math.min(24, frameWidth * 0.05, frameHeight * 0.05);
      const maxFitScale = local ? 1 : Math.min(2.5, Math.max(1.55, frameWidth / 600));
      const fitScale = Math.min((frameWidth - 2 * inset) / width,
                                (frameHeight - 2 * inset) / height, maxFitScale);
      // Very dense neighborhoods and short panels start centered at reading
      // size. The explicit Fit command always shows the whole diagram.
      const minScale = mode === "full" ? 1 : 0.74;
      const scale = initial && !local && !linkedTerm && fitScale < (terms.length ? 0.54 : 0.68) ? minScale : fitScale;
      camera = {
        x: Math.max(inset, (frameWidth - width * scale) / 2) - left * scale,
        y: Math.max(inset, (frameHeight - height * scale) / 2) - top * scale,
        scale,
      };
      if (scale !== fitScale) {
        const [x, y] = layout.nodes[selected];
        camera.x = Math.min(inset - left * scale, Math.max(frameWidth - inset - right * scale,
          frameWidth / 2 - x * scale));
        camera.y = Math.min(inset - top * scale, Math.max(frameHeight - inset - bottom * scale,
          frameHeight / 2 - y * scale));
        if (terms.length) return showSelection();
      }
      viewChanged();
    }

    function zoom(factor, x, y) {
      if (!(factor > 0) || !frameWidth || !frameHeight) return;
      manualView = true;
      const minScale = Math.min(0.25, 0.9 * frameWidth / graph.full.width,
                                0.9 * frameHeight / graph.full.height);
      const scale = Math.max(minScale, Math.min(5, factor * camera.scale));
      // Zoom controls follow the active link. Wheel zoom stays at the pointer.
      if (linkedTerm && x === undefined) {
        const [l, t, r, b] = bounds(true, [linkedTerm.id]);
        camera.x = (frameWidth - (l + r) * scale) / 2;
        camera.y = (frameHeight - (t + b) * scale) / 2;
      } else {
        x ??= frameWidth / 2;
        y ??= frameHeight / 2;
        const ratio = scale / camera.scale;
        camera.x = x - ratio * (x - camera.x);
        camera.y = y - ratio * (y - camera.y);
      }
      camera.scale = scale;
      viewChanged();
    }

    function keepInView(id) {
      if (!frameWidth || !frameHeight) return;
      const [x, y, w, h] = cards.get(id).box;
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

    // Both the diagram and the reader's Used by list can trace a single use.
    function traceUse(id) {
      const next = arrowsByUser.get(id);
      if (tracedUse === next) return;
      tracedUse?.path.classList.remove("highlight");
      tracedUse?.target.classList.remove("traced-use");
      tracedUse = next;
      useEdges.classList.toggle("tracing-use", Boolean(next));
      if (next) {
        next.path.classList.add("highlight");
        next.target.classList.add("traced-use");
        useEdges.append(next.path);
      }
    }

    function refreshTrace() {
      const inspecting = hoveredId || focusedId;
      traceUse(inspecting);
      const proof = inspecting && Object.hasOwn(layout.nodes, inspecting);
      const id = proof ? inspecting : selected;
      layer.classList.toggle("is-tracing", Boolean(proof || (mode === "full" && terms.length)));
      if (tracedId === id) return;
      tracedId = id;
      for (const previous of endpoints) cards.get(previous).node.classList.remove("trace-endpoint");
      endpoints = new Set([id]);
      const casings = document.createDocumentFragment();
      const arrows = document.createDocumentFragment();
      for (const [from, to, d] of cards.get(id).paths) {
        endpoints.add(from);
        endpoints.add(to);
        casings.append(svgElement("path", { d, class: "trace-casing" }));
        arrows.append(svgElement("path", {
          d, class: "trace-arrow",
          "marker-end": "url(#proof-graph-tip-selected)",
        }));
      }
      // Draw every casing below every traced arrow, so a crossing cannot
      // erase a second highlighted arrow or its tip.
      traceLayer.replaceChildren(casings, arrows);
      for (const endpoint of endpoints) cards.get(endpoint).node.classList.add("trace-endpoint");
    }

    function addResult(container, id, box) {
      const [x, y, width, height] = box;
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
        width, height, rx: 4,
      });
      const groupOutline = svgElement("rect", {
        class: "proof-graph-group-outline", "aria-hidden": "true",
        x: -width / 2 - 3, y: -height / 2 - 3, width: width + 6, height: height + 6,
        rx: 7,
      });
      const caption = svgElement("text", { class: "proof-graph-category", y: onToggleMark ? 9.5 - height / 2 : -4.8 });
      caption.textContent = category;
      const number = svgElement("text", { class: "proof-graph-number", y: onToggleMark ? 2 : 14.4 });
      number.textContent = item.number;
      node.append(title, groupOutline, rect, caption, number);
      appendCard(container, item, box, node, active);
    }

    function appendCard(container, item, box, node, active) {
      const card = cards.get(item.id) || { box, marks: [], paths: [] };
      card.node = node;
      cards.set(item.id, card);
      syncGroup(item.id, node);
      container.append(node);
      if (!onToggleMark) return;
      const [x, y, , height] = box;
      markTypes.forEach((mark, index) => {
        const control = markButton(item, mark, x + (index - 1) * 24, y + height / 2 - 9.5, active);
        card.marks.push(control);
        container.append(control);
      });
    }

    function setActive(id, active) {
      const { node, marks } = cards.get(id);
      node.setAttribute("aria-current", active);
      syncGroup(id, node);
      for (const control of marks) control.dataset.selected = active;
    }

    function paint() {
      layout = mode === "full" ? graph.full : graph.focus[selected];
      const fragment = document.createDocumentFragment();
      cards.clear();
      endpoints.clear();
      tabStop = selected;
      for (const [id, box] of Object.entries(layout.nodes)) cards.set(id, { box, marks: [], paths: [] });
      for (const path of layout.paths) {
        const [from, to, d] = path;
        cards.get(from).paths.push(path);
        cards.get(to).paths.push(path);
        // Leave a small break in the lower line at each crossing.
        fragment.append(
          svgElement("path", { d, class: "proof-graph-casing", "aria-hidden": "true" }),
          svgElement("path", { d, class: "proof-graph-edge", "marker-end": "url(#proof-graph-tip-proof)", "aria-hidden": "true" })
        );
      }
      fragment.append(traceLayer, useEdges);
      for (const [id, box] of Object.entries(layout.nodes)) addResult(fragment, id, box);
      hoveredId = focusedId = tracedId = null;
      layer.replaceChildren(fragment, extraLayer, termLayer);
      drawTerms();
      drawTermLinks();
      refreshTrace();
      refreshGroupSelection();
    }

    function moveTabStop(id) {
      if (id === tabStop) return;
      for (const key of [tabStop, id]) {
        const { node, marks } = cards.get(key);
        for (const control of [node, ...marks]) control.setAttribute("tabindex", key === id ? 0 : -1);
      }
      tabStop = id;
    }

    function select(id, nextTerms, link) {
      const previous = selected;
      const replaceTerms = previous !== id || terms.length !== nextTerms.length;
      if (!replaceTerms && link?.id === linkedTerm?.id) return;
      const prior = linkedTerm;
      linkedTerm = link;
      if (prior) {
        setActive(prior.id, false);
        for (const key of prior.users) cards.get(key).node.classList.remove("uses-term");
      }
      if (replaceTerms || extraIds.includes(tabStop)) moveTabStop(mode === "full" ? id : selected);
      const removed = replaceTerms ? extraIds.concat(terms.map(item => item.id)) : extraIds;
      for (const key of removed) {
        cards.delete(key);
        if (hoveredId === key) hoveredId = null;
        if (focusedId === key) focusedId = null;
      }
      selected = id;
      terms = nextTerms;
      if (previous !== id && mode === "focus") {
        paint();
        fit(true);
        return;
      }
      // The full layout is fixed. Keep its paths, cards and controls mounted.
      if (previous !== id) {
        setActive(previous, false);
        setActive(id, true);
      }
      if (replaceTerms) drawTerms();
      drawTermLinks();
      refreshTrace();
      if (mode === "focus" && (linkedTerm || !manualView)) fit(true);
      else if (linkedTerm || replaceTerms) showSelection(Boolean(linkedTerm));
    }

    function showSelection(linkOnly = false) {
      if (!frameWidth || !frameHeight) return;
      if (!terms.length) return keepInView(selected);
      const [l, t, r, b] = bounds(true, linkOnly ? [linkedTerm.id] : terms.map(item => item.id));
      // A click on a tiny number should make its links usable. Keep the
      // current camera when the term and its result are already readable.
      const desired = linkOnly ? (camera.scale < 0.68 ? 1 : camera.scale) : (manualView ? camera.scale : 1);
      const scale = Math.min(desired, (frameWidth - 20) / (r - l), (frameHeight - 20) / (b - t));
      const [x, y] = layout.nodes[selected];
      camera.x += x * (camera.scale - scale);
      camera.y += y * (camera.scale - scale);
      camera.scale = scale;
      camera.x = Math.max(10 - l * scale, Math.min(camera.x, frameWidth - 10 - r * scale));
      camera.y = Math.max(10 - t * scale, Math.min(camera.y, frameHeight - 10 - b * scale));
      viewChanged();
    }

    function setMode(next) {
      if ((next !== "full" && next !== "focus") || next === mode) return;
      if (mode === "full") fullCamera = { camera: { ...camera }, manualView };
      mode = next;
      paint();
      if (mode === "focus" || !fullCamera) fit(true);
      else {
        ({ camera, manualView } = fullCamera);
        viewChanged();
        showSelection();
      }
    }

    function choose(id, focus) {
      if (isGroupPicking()) {
        onToggleGroup(id);
        return;
      }
      onSelect(id);
      if (focus) cards.get(id).node.focus({ preventScroll: true });
    }

    function syncGroup(id, node) {
      const included = isGroupSelected(id);
      node.setAttribute("data-group-selected", included);
      node.setAttribute("aria-pressed", isGroupPicking() ? included : id === selected || id === linkedTerm?.id);
    }

    function refreshGroupSelection() {
      const picking = isGroupPicking();
      termLayer.classList.toggle("is-picking", picking);
      const instruction = picking
        ? "Choose a node to add it to or remove it from the group comment."
        : "Choose a result to show its definitions. Choose a definition to see every result using it.";
      viewport.setAttribute("aria-description", instruction + " Hover or focus a node to highlight its arrows. Arrow keys move between nodes. Tab to the verification, star, and flag controls. Press Space to toggle a mark. Drag to pan. Use plus and minus to zoom and 0 to fit the graph.");
      for (const [id, { node }] of cards) syncGroup(id, node);
    }

    function refreshMarks(id) {
      if (id) cards.get(id)?.marks.forEach(syncMark);
      else for (const card of cards.values()) card.marks.forEach(syncMark);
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
      moveTabStop(id);
    });
    viewport.addEventListener("focusout", event => {
      if (layer.contains(event.relatedTarget)) return;
      focusedId = null;
      refreshTrace();
    });

    viewport.addEventListener("click", event => {
      if (suppressClick) {
        event.preventDefault();
        return;
      }
      const link = event.target.closest("a");
      if (link) {
        if (link.id === "linked-definition" && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          event.preventDefault();
          onRead(linkedTerm.id);
        }
        return;
      }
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
      const [x, y] = cards.get(id).box;
      const [dx, dy] = direction;
      let best, bestDistance = Infinity;
      for (const [key, { box: [cx, cy] }] of cards) {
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
        const { node, marks } = cards.get(best);
        const next = marks.find(mark => mark.dataset.markType === control.dataset.markType) || node;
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
      manualView = true;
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
      if (frameWidth === width && frameHeight === height) return;
      const initial = frameWidth === 0;
      frameWidth = width;
      frameHeight = height;
      // Percentage SVG dimensions make the browser measure every text
      // label whenever the reader panel changes. Size only on real resizes.
      viewport.setAttribute("width", width);
      viewport.setAttribute("height", height);
      if (initial || (mode === "focus" && !manualView)) fit(true);
      else showSelection();
    }
    paint();
    updateFrame();
    const resize = new ResizeObserver(updateFrame);
    resize.observe(container);
    return { select, zoom, fit, fitUses, traceUse, setMode, updateFrame, refreshMarks, refreshGroupSelection, getMode: () => mode, destroy: () => resize.disconnect() };
  }

  window.ProofGraph = { mount };
})();
