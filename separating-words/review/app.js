"use strict";

function mountReader(paper) {
  const byId = (id) => document.getElementById(id);
  const { items, edges } = window.PROOF_DATA;
  const entries = new Map(items.map(item => [item.id, item]));
  const definitions = items.filter(item => item.kind === "Definition");
  const orderedIds = items.map(item => item.id);
  const paperPrefix = paper.prefix;
  const marks = { verified: new Set(), important: new Set(), revisit: new Set() };
  const markTypes = Object.keys(marks);
  // Keep older checks in storage, but do not show them on rewritten arguments.
  // Flags, stars, comments and checks on unchanged entries still follow the label.
  const revised = new Set(["text:abstract", "th:bounds", "text:outline-of-the-proof",
    "text:how-the-results-fit-together", "lem:closed-entry", "text:length-scales",
    "th:regularizer", "cor:transfer", "text:formal-statements"]);
  function markKey(type, id) {
    const version = type === "verified" && revised.has(id) ? "pair-20261216:" : "";
    return paperPrefix + type + ":" + version + id;
  }
  const readerCheckbox = byId("entry-verified");
  const importantButton = byId("entry-important");
  const revisitButton = byId("entry-revisit");
  const dialogs = [];
  let current;
  let graph;
  const groups = mountGroupComments(items, {
    onSelectionChange: () => graph?.refreshGroupSelection(),
    openEntry: id => select(id, { focus: true }),
    save: (ids, text) => comments.saveGroup(ids, text),
    clearComments: () => comments.clearComments(),
    exportComments: () => comments.exportComments(),
    issueLink: note => comments.issueLink(note),
    deleteButton: note => comments.deleteButton(note)
  });
  const comments = mountComments(paper, items, { onComments: groups.showNotes });
  let sessionOnly = false;

  function showStorageWarning() {
    sessionOnly = true;
    document.querySelectorAll(".verification-warning").forEach(note => { note.hidden = false; });
  }

  function refreshReaderMarks() {
    readerCheckbox.checked = marks.verified.has(current);
    importantButton.setAttribute("aria-pressed", marks.important.has(current));
    revisitButton.setAttribute("aria-pressed", marks.revisit.has(current));
  }

  function refreshMarkList(type) {
    const list = byId(type + "-list");
    const toggle = byId(type + "-list-toggle");
    const count = marks[type].size;
    toggle.textContent = byId(type + "-list-heading").textContent + " (" + count + ")";
    byId(type + "-list-empty").hidden = count > 0;

    const focusedId = list.contains(document.activeElement) ? document.activeElement.dataset.entryId : null;
    let focusTarget = toggle;
    const rows = document.createDocumentFragment();
    for (const item of items) {
      if (!marks[type].has(item.id)) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.entryId = item.id;
      button.textContent = [entryLabel(item), item.title].filter(Boolean).join(" · ");
      button.addEventListener("click", () => select(item.id, { focus: true }));
      if (item.id === focusedId) focusTarget = button;
      const row = document.createElement("li");
      row.append(button);
      rows.append(row);
    }
    list.replaceChildren(rows);
    if (focusedId) focusTarget.focus({ preventScroll: true });
  }

  function refreshMarks(changedType) {
    refreshReaderMarks();
    for (const type of ["important", "revisit"]) {
      if (!changedType || changedType === type) refreshMarkList(type);
    }
    byId("verification-count").textContent = `${marks.verified.size} of ${items.length} verified`;
    graph?.refreshMarks();
    if (!results.hidden) displayResults();
  }

  function readMarks() {
    try {
      const storage = window.localStorage;
      for (const type of markTypes) {
        marks[type] = new Set(orderedIds.filter(id => storage.getItem(markKey(type, id)) === "1"));
      }
    } catch {
      showStorageWarning();
    }
    refreshMarks();
  }

  function setMark(id, type, enabled) {
    if (enabled) marks[type].add(id);
    else marks[type].delete(id);
    if (!sessionOnly) {
      try {
        const key = markKey(type, id);
        if (enabled) window.localStorage.setItem(key, "1");
        else window.localStorage.removeItem(key);
      } catch {
        showStorageWarning();
      }
    }
    refreshMarks(type);
  }

  function toggleMark(id, type) {
    setMark(id, type, !marks[type].has(id));
  }

  function entryLabel(item) {
    return [item.kind, item.number].filter(Boolean).join(" ");
  }

  function titleOf(item) {
    return item.title || entryLabel(item);
  }

  function sectionOf(item) {
    return String(item.number || "").replace(/^D/, "").split(".")[0];
  }

  function readFragment() {
    try {
      return decodeURIComponent(location.hash.slice(1));
    } catch {
      return "";
    }
  }

  function preferredEntry() {
    const fragment = readFragment();
    return entries.has(fragment) ? fragment : (entries.has("th:separation") ? "th:separation" : items[0].id);
  }

  function sourceLine(id, line) {
    const link = byId(id);
    link.hidden = !Number.isInteger(line);
    if (link.hidden) {
      link.removeAttribute("href");
      return;
    }
    link.href = paper.repository + "/blob/main/" + paper.source + "#L" + line;
    link.textContent = "TeX line " + line;
    link.title = "Open " + paper.source + " on GitHub at line " + line;
  }

  // A long edge can end outside the current viewport. Also list the direct
  // neighbors in the reader, where their full titles are available.
  function connections(id) {
    const box = byId("connections");
    const body = box.querySelector(".prose");
    body.replaceChildren();
    const terms = byId("definition-links");
    const prerequisites = new Set(edges.filter(edge => edge.to === id).map(edge => edge.from));
    const related = definitions.filter(item => prerequisites.has(item.id));
    terms.hidden = !related.length;
    terms.open = false;
    terms.querySelector("summary").textContent = "Definitions used (" + related.length + ")";
    terms.querySelector(".prose").replaceChildren(...related.map(item => {
      const link = document.createElement("button");
      link.type = "button";
      link.dataset.ref = item.id;
      link.dataset.symbol = "";
      link.textContent = item.number + " · " + titleOf(item);
      return link;
    }));
    const counts = [];
    for (const [label, here, other] of [["Prerequisites", "to", "from"], ["Used by", "from", "to"]]) {
      const ids = new Set(edges.filter(edge => edge[here] === id).map(edge => edge[other]));
      if (!ids.size) continue;
      counts.push(label + " (" + ids.size + ")");
      const heading = document.createElement("strong");
      heading.textContent = label;
      const list = document.createElement("ul");
      for (const item of items) {
        if (!ids.has(item.id)) continue;
        const row = document.createElement("li");
        const link = document.createElement("a");
        link.href = "#" + item.id;
        link.dataset.ref = item.id;
        link.textContent = entryLabel(item) + " · " + titleOf(item);
        row.append(link);
        list.append(row);
      }
      body.append(heading, list);
    }
    box.hidden = !counts.length;
    box.querySelector("summary").textContent = counts.join(" · ");
  }

  function mobilePanel(panel) {
    const showMap = panel === "graph";
    document.body.classList.toggle("show-map", showMap);
    byId("mobile-graph").setAttribute("aria-pressed", String(showMap));
    byId("mobile-reader").setAttribute("aria-pressed", String(!showMap));
  }

  function leanLinks(item) {
    const panel = byId("lean-declarations");
    panel.hidden = !item.lean?.length;
    panel.open = false;
    const list = panel.querySelector("ul");
    list.replaceChildren();
    if (panel.hidden) return;
    const root = paper.repository + "/blob/main/humanization/ver1/lean/";
    for (const { name, source, line } of item.lean) {
      const row = document.createElement("li");
      const link = document.createElement("a");
      link.href = root + source + "#L" + line;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = name;
      const location = document.createElement("span");
      location.textContent = source.slice(4) + " · " + line;
      row.append(link, location);
      list.append(row);
    }
  }

  function jumpToEquation(label) {
    if (!label) return;
    const target = Array.from(byId("entry").querySelectorAll("[data-equation-target]"))
      .find(node => node.dataset.equationTarget === label);
    if (!target) return;
    const details = target.closest("details");
    if (details) details.open = true;
    target.scrollIntoView({ block: "center" });
    target.classList.add("equation-flash");
    setTimeout(() => target.classList.remove("equation-flash"), 1800);
  }

  function select(id, { updateURL = true, focus = false, equation = null } = {}) {
    const item = entries.get(id);
    if (!item) return;
    while (dialogs.length) dismiss(dialogs.at(-1), false);
    hideResults();
    current = id;
    comments.select(item);
    refreshReaderMarks();
    if (updateURL && readFragment() !== id) location.hash = encodeURIComponent(id);
    document.title = entryLabel(item) + " · " + titleOf(item) + " | " + paper.title;
    const sectionNumber = item.subsection?.number ?? sectionOf(item);
    byId("section-label").textContent = [sectionNumber && "§ " + sectionNumber, item.subsection?.title ?? item.section]
      .filter(Boolean).join("  ·  ");
    sourceLine("entry-line", item.line);
    sourceLine("proof-line", item.proofLine);
    sourceLine("second-proof-line", item.proofLines?.[1]);
    connections(id);
    leanLinks(item);
    byId("entry-number").textContent = entryLabel(item);
    byId("entry-number").dataset.kind = item.kind;
    byId("entry-title").textContent = titleOf(item);
    byId("statement").innerHTML = item.statement;
    byId("context").hidden = !item.context;
    byId("context").open = false;
    byId("context").querySelector(".prose").innerHTML = item.context || "";
    byId("proof").innerHTML = item.proof || "";
    byId("proof-section").hidden = !item.proof;
    const index = orderedIds.indexOf(id);
    for (const [buttonId, direction] of [["previous", -1], ["next", 1]]) {
      const nextItem = items[index + direction];
      const button = byId(buttonId);
      button.disabled = !nextItem;
      button.title = nextItem ? entryLabel(nextItem) + " · " + titleOf(nextItem) : "";
    }
    graph?.select(id);
    mobilePanel("reader");
    byId("reader-panel").scrollTop = 0;
    if (focus) byId("entry-title").focus({ preventScroll: true });
    jumpToEquation(equation);
  }

  function dismiss(dialog, restoreFocus = true) {
    const index = dialogs.indexOf(dialog);
    if (index < 0) return;
    dialogs.splice(index, 1);
    const trigger = dialog.returnFocus;
    dialog.close();
    dialog.remove();
    if (restoreFocus && trigger?.isConnected) trigger.focus?.({ preventScroll: true });
  }

  function showOverlay(item, trigger) {
    const dialog = document.createElement("dialog");
    const depth = dialogs.length;
    const titleId = "overlay-title-" + depth;
    dialog.className = "definition-dialog" + (depth ? " stacked" : "");
    dialog.dataset.item = item.id;
    dialog.returnFocus = trigger;
    dialog.style.setProperty("--offset", Math.min(depth, 2) * (window.innerWidth > 760 ? 13 : 4) + "px");
    dialog.setAttribute("aria-labelledby", titleId);
    dialog.innerHTML = '<div class="dialog-body"><div class="dialog-row"><span class="entry-number"></span><button type="button" class="dialog-close" aria-label="Close overlay" autofocus><svg aria-hidden="true"><use href="#i-close"/></svg></button></div><h2></h2><div class="prose"></div></div>';
    dialog.querySelector(".entry-number").textContent = entryLabel(item);
    dialog.querySelector(".entry-number").dataset.kind = item.kind;
    const heading = dialog.querySelector("h2");
    heading.id = titleId;
    heading.textContent = titleOf(item);
    dialog.querySelector(".prose").innerHTML = item.statement;
    {
      const footer = document.createElement("div");
      footer.className = "dialog-footer";
      const read = document.createElement("button");
      read.type = "button";
      read.textContent = "Open in reader";
      read.addEventListener("click", () => select(item.id, { focus: true }));
      footer.append(read);
      if (depth) {
        const back = document.createElement("button");
        back.type = "button";
        const parent = entries.get(dialogs.at(-1).dataset.item);
        back.textContent = "Back to " + (parent.number ? entryLabel(parent) : parent.title);
        back.addEventListener("click", () => dismiss(dialog));
        footer.append(back);
      }
      dialog.append(footer);
    }
    dialog.querySelector(".dialog-close").addEventListener("click", () => dismiss(dialog));
    dialog.addEventListener("cancel", event => {
      event.preventDefault();
      dismiss(dialog);
    });
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const rect = dialog.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right ||
          event.clientY < rect.top || event.clientY > rect.bottom) dismiss(dialog);
    });
    document.body.append(dialog);
    dialogs.push(dialog);
    dialog.showModal();
  }

  function activateReference(event) {
    const link = event.target.closest?.("[data-ref]");
    if (!link || !link.closest(".prose")) return;
    const item = entries.get(link.getAttribute("data-ref"));
    if (!item) return;
    event.preventDefault();
    if (link.dataset.equation) {
      select(item.id, { focus: true, equation: link.dataset.equation });
    } else if (link.hasAttribute("data-symbol") || link.closest("dialog")) {
      showOverlay(item, link);
    } else {
      select(item.id, { focus: true });
    }
  }
  document.addEventListener("click", activateReference);
  document.addEventListener("keydown", event => {
    // MathML elements with a button role need explicit keyboard activation.
    if (event.target.namespaceURI === "http://www.w3.org/1998/Math/MathML" &&
        (event.key === "Enter" || event.key === " ")) activateReference(event);
  });

  const input = byId("entry-search");
  const results = byId("search-results");
  const definitionToggle = byId("definitions-toggle");
  const searchPlaceholder = input.placeholder;
  const searchLabel = input.getAttribute("aria-label");
  // Include the actual term and its TeX notation even when the definition
  // title only names a wider topic. Exact numbers and labels take priority.
  const definitionText = new Map(definitions.map(item => {
    const template = document.createElement("template");
    template.innerHTML = item.statement;
    return [item.id, template.content.textContent.toLowerCase()];
  }));
  definitionToggle.hidden = !definitions.length;
  definitionToggle.textContent = "Definitions (" + definitions.length + ")";
  let definitionsOnly = false;
  let options = [];
  let activeIndex = -1;

  function hideResults() {
    definitionsOnly = false;
    definitionToggle.setAttribute("aria-expanded", "false");
    input.placeholder = searchPlaceholder;
    input.setAttribute("aria-label", searchLabel);
    results.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    activeIndex = -1;
  }

  function setActive(index) {
    activeIndex = index;
    const nodes = Array.from(results.querySelectorAll("[role=option]"));
    nodes.forEach((node, i) => node.setAttribute("aria-selected", String(i === index)));
    if (nodes[index]) {
      input.setAttribute("aria-activedescendant", nodes[index].id);
      nodes[index].scrollIntoView({ block: "nearest" });
    }
  }

  function openResult(item) {
    input.value = "";
    hideResults();
    if (groups.isPicking()) groups.toggle(item.id);
    else select(item.id, { focus: true });
  }

  function displayResults() {
    const terms = input.value.toLowerCase().trim().split(/\s+/).filter(Boolean);
    const starred = terms.includes("starred");
    const flagged = terms.includes("flagged");
    const titleTerms = terms.filter(term => term !== "starred" && term !== "flagged");
    const query = titleTerms.join(" ");
    const exact = [];
    const partial = [];
    const mentions = [];
    for (const item of definitionsOnly ? definitions : items) {
      if (starred && !marks.important.has(item.id)) continue;
      if (flagged && !marks.revisit.has(item.id)) continue;
      const title = titleOf(item).toLowerCase();
      const label = entryLabel(item).toLowerCase();
      if (query && (query === String(item.number).toLowerCase() || query === item.id.toLowerCase() || query === title || query === label)) {
        exact.push(item);
      } else {
        const haystack = [label, title, item.id, item.section, item.subsection?.title].join(" ").toLowerCase();
        if (titleTerms.every(term => haystack.includes(term))) partial.push(item);
        else if (definitionText.has(item.id) && titleTerms.every(term =>
          haystack.includes(term) || definitionText.get(item.id).includes(term))) mentions.push(item);
      }
    }
    // A result and a subsection can share the same number, e.g. 1.1.
    const isHeading = item => ["Section", "Subsection", "Overview"].includes(item.kind);
    exact.sort((a, b) => isHeading(a) - isHeading(b));
    options = exact.concat(partial, mentions);
    results.replaceChildren();
    options.forEach((item, i) => {
      if (definitionsOnly && !query && (!i || item.section !== options[i - 1].section)) {
        const heading = document.createElement("div");
        heading.className = "search-section";
        heading.setAttribute("role", "presentation");
        heading.textContent = "§ " + sectionOf(item) + " · " + item.section;
        results.append(heading);
      }
      const node = document.createElement("div");
      node.id = "result-" + i;
      node.className = "search-option";
      node.dataset.kind = item.kind;
      node.setAttribute("role", "option");
      node.setAttribute("aria-selected", "false");
      const label = document.createElement("small");
      label.textContent = definitionsOnly ? item.number : entryLabel(item);
      node.append(label, document.createTextNode(titleOf(item)));
      node.addEventListener("mousedown", event => event.preventDefault());
      node.addEventListener("click", () => openResult(item));
      results.append(node);
    });
    if (!options.length) {
      const message = document.createElement("div");
      message.className = "search-empty";
      message.textContent = definitionsOnly ? "No matching definitions." : "No matching entries.";
      results.append(message);
    }
    activeIndex = -1;
    input.removeAttribute("aria-activedescendant");
    results.hidden = false;
    results.scrollTop = 0;
    input.setAttribute("aria-expanded", "true");
  }

  definitionToggle.addEventListener("mousedown", event => event.preventDefault());
  definitionToggle.addEventListener("click", () => {
    if (definitionsOnly) {
      hideResults();
      return;
    }
    definitionsOnly = true;
    definitionToggle.setAttribute("aria-expanded", "true");
    input.placeholder = "Filter definitions…";
    input.setAttribute("aria-label", "Filter definitions by number, title, term or notation");
    input.value = "";
    if (document.activeElement === input) displayResults();
    else input.focus();
  });
  input.addEventListener("input", displayResults);
  input.addEventListener("focus", displayResults);
  input.addEventListener("click", () => { if (results.hidden) displayResults(); });
  input.addEventListener("blur", hideResults);
  input.addEventListener("keydown", event => {
    if (event.key === "Escape") { hideResults(); return; }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (results.hidden) displayResults();
      if (options.length) setActive(Math.max(0, Math.min(options.length - 1,
        activeIndex < 0 ? (event.key === "ArrowDown" ? 0 : options.length - 1) :
        activeIndex + (event.key === "ArrowDown" ? 1 : -1))));
    } else if (event.key === "Enter" && !results.hidden && options.length) {
      event.preventDefault();
      openResult(options[Math.max(0, activeIndex)]);
    } else if (event.key === "Tab") hideResults();
  });

  readMarks();
  graph = window.ProofGraph.mount(byId("graph-view"), {
    items, edges, initialId: preferredEntry(), onSelect: id => select(id),
    isGroupPicking: groups.isPicking, isGroupSelected: groups.has, onToggleGroup: groups.toggle,
    onNodesShown: count => {
      byId("node-count").textContent = count === items.length ? `All ${count} nodes` : `${count} of ${items.length} nodes`;
    },
    isMarked: (id, type) => marks[type].has(id), onToggleMark: toggleMark
  });
  readerCheckbox.addEventListener("change", () => setMark(current, "verified", readerCheckbox.checked));
  importantButton.addEventListener("click", () => toggleMark(current, "important"));
  revisitButton.addEventListener("click", () => toggleMark(current, "revisit"));
  window.addEventListener("storage", event => {
    if (!sessionOnly && (event.key === null ||
        markTypes.some(type => event.key.startsWith(paperPrefix + type + ":")))) readMarks();
  });
  function setMode(mode) {
    graph.setMode(mode);
    byId("mode-focus").setAttribute("aria-pressed", String(mode === "focus"));
    byId("mode-full").setAttribute("aria-pressed", String(mode === "full"));
  }
  setMode(graph.getMode());
  byId("mode-focus").addEventListener("click", () => setMode("focus"));
  byId("mode-full").addEventListener("click", () => setMode("full"));
  byId("zoom-out").addEventListener("click", () => graph.zoom(1 / 1.25));
  byId("zoom-in").addEventListener("click", () => graph.zoom(1.25));
  byId("zoom-fit").addEventListener("click", () => graph.fit());
  byId("previous").addEventListener("click", () => select(items[orderedIds.indexOf(current) - 1].id));
  byId("next").addEventListener("click", () => select(items[orderedIds.indexOf(current) + 1].id));
  byId("mobile-graph").addEventListener("click", () => mobilePanel("graph"));
  byId("mobile-reader").addEventListener("click", () => mobilePanel("reader"));
  window.addEventListener("hashchange", () => {
    if (preferredEntry() !== current) select(preferredEntry(), { updateURL: false });
  });
  select(preferredEntry(), { updateURL: false });
}

(() => {
  if (!window.PROOF_DATA?.items?.length) {
    const error = document.getElementById("load-error");
    error.textContent = "Could not load the review copy. Check that data.js is next to index.html or rebuild it with generate.py.";
    error.hidden = false;
    return;
  }
  function versionSwitch() {
    const link = document.getElementById("version-switch");
    if (location.pathname.includes("/separating-words/review/")) link.href = "ver2/index.html";
  }
  versionSwitch();
  mountReader({
    title: document.getElementById("paper-title").textContent,
    version: "ver1",
    source: "humanization/ver1/" + document.getElementById("tex-link").getAttribute("href"),
    repository: "https://github.com/chen1088/separating-words-polylog-lower-bound",
    prefix: "swp-polylog:humanization:"
  });
})();
