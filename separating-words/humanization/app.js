"use strict";

function mountReader(paper) {
  const byId = (id) => document.getElementById(id);
  const { items, edges, aliases, proofGraph } = window.PROOF_DATA;
  const resultIds = new Set(Object.keys(proofGraph.full.nodes));
  let lastResult = "th:separation";
  const entries = new Map(items.map(item => [item.id, item]));
  const definitions = items.filter(item => ["Definition", "Notation"].includes(item.kind));
  const orderedIds = items.map(item => item.id);
  const entryIndex = new Map(items.map((item, i) => [item.id, i]));
  const incoming = new Map(items.map(item => [item.id, []]));
  const outgoing = new Map(items.map(item => [item.id, []]));
  for (const edge of edges) {
    incoming.get(edge.to).push(edge);
    outgoing.get(edge.from).push(edge);
  }
  // Keep terms in manuscript order. Reuse the same list in the reader and graph.
  const relatedTerms = new Map();
  for (const item of items) {
    incoming.get(item.id).sort((a, b) => entryIndex.get(a.from) - entryIndex.get(b.from));
    outgoing.get(item.id).sort((a, b) => entryIndex.get(a.to) - entryIndex.get(b.to));
  }
  for (const term of definitions) {
    for (const { to } of outgoing.get(term.id)) {
      if (!relatedTerms.has(to)) relatedTerms.set(to, []);
      relatedTerms.get(to).push(term);
    }
  }
  const toggleTerms = byId("toggle-terms");
  let termsOpen = false;
  const returnLink = byId("return-to-result");
  const paperPrefix = paper.prefix;
  const marks = { verified: new Set(), important: new Set(), revisit: new Set() };
  const markTypes = Object.keys(marks);
  // Recheck claims after the review TeX changes. Keep flags and notes on their labels.
  function markKey(type, id) {
    const revision = type === "verified" ? window.PROOF_DATA.sha256 + ":" : "";
    return paperPrefix + type + ":" + revision + id;
  }
  const readerCheckbox = byId("entry-verified");
  const importantButton = byId("entry-important");
  const revisitButton = byId("entry-revisit");
  const dialogs = [];
  let current;
  let activeTerm;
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

  function refreshMarks(changedType, id) {
    refreshReaderMarks();
    for (const type of ["important", "revisit"]) {
      if (!changedType || changedType === type) refreshMarkList(type);
    }
    byId("verification-count").textContent = `${marks.verified.size} of ${items.length} verified`;
    graph?.refreshMarks(id);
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
    refreshMarks(type, id);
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
    return item.sectionNumber;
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
    return entries.has(fragment) ? fragment : (Object.hasOwn(aliases, fragment) ? aliases[fragment] : "th:separation");
  }

  const blob = paper.repository + "/blob/" + paper.branch + "/";
  const sourceURL = line => blob + paper.source + "#L" + line;
  const pdfURL = page => "review.pdf#page=" + page;
  function sourceLine(id, line) {
    const link = byId(id);
    link.hidden = !Number.isInteger(line);
    if (link.hidden) {
      link.removeAttribute("href");
      return;
    }
    link.href = sourceURL(line);
    link.textContent = "TeX line " + line;
    link.title = "Open " + paper.source + " on GitHub at line " + line;
  }

  function pdfPage(id, page) {
    const link = byId(id);
    link.hidden = !page;
    if (page) {
      link.href = pdfURL(page);
      link.textContent = "PDF p. " + page;
    }
  }

  // Use the paper's own section cards for the table of contents.
  byId("open-contents").addEventListener("click", () => {
    const dialog = document.createElement("dialog");
    dialog.className = "definition-dialog contents-dialog";
    dialog.setAttribute("aria-labelledby", "contents-title");
    dialog.innerHTML = '<div class="dialog-body"><div class="dialog-row"><h2 id="contents-title">Contents</h2><button type="button" class="dialog-close" aria-label="Close contents" autofocus><svg aria-hidden="true"><use href="#i-close"/></svg></button></div><nav class="section-contents"></nav></div>';
    const list = dialog.querySelector("nav");
    function addLink(key, caption) {
      const link = document.createElement("a");
      link.href = "#" + key;
      link.textContent = caption;
      link.addEventListener("click", event => {
        event.preventDefault();
        dialog.close();
        select(aliases[key] || key, { focus: true, equation: aliases[key] ? key : null });
      });
      list.append(link);
    }
    addLink("text:abstract", "Abstract");
    addLink("reading-guide", "Proof tree");
    for (const item of items) {
      if (item.kind === "Section") addLink(item.id, item.number + " · " + item.title);
    }
    dialog.querySelector(".dialog-close").addEventListener("click", () => dialog.close());
    dialog.addEventListener("close", () => dialog.remove(), { once: true });
    dialog.addEventListener("click", event => {
      if (event.target === dialog) dialog.close();
    });
    document.body.append(dialog);
    dialog.showModal();
  });

  function sectionLinks(item) {
    const links = byId("contents");
    links.replaceChildren();
    links.hidden = !item.children?.length;
    if (links.hidden) return;
    const heading = document.createElement("h3");
    heading.textContent = "In this section";
    links.append(heading);
    for (const id of item.children) {
      const child = entries.get(id);
      const proof = child.proofSection === item.id;
      const a = document.createElement("a");
      a.href = "#" + (proof ? "ps:" : "") + id;
      a.textContent = (proof ? "Proof of " : "") + entryLabel(child) + " · " + child.title;
      links.append(a);
    }
  }

  // A long edge can end outside the current viewport. Also list the direct
  // neighbors in the reader, where their full titles are available.
  function connections(id) {
    const box = byId("connections");
    graph.traceUse();
    const body = box.querySelector(".prose");
    body.replaceChildren();
    const terms = byId("definition-links");
    const related = relatedTerms.get(id) || [];
    terms.hidden = !related.length;
    terms.open = false;
    terms.querySelector("summary").textContent = "Definitions and notation (" + related.length + ")";
    terms.querySelector(".prose").replaceChildren(...related.map(item => {
      const link = document.createElement("button");
      link.type = "button";
      link.dataset.ref = item.id;
      link.dataset.symbol = "";
      link.textContent = item.number + " · " + titleOf(item);
      return link;
    }));
    const counts = [];
    const lists = [["Proof citations", "proof"], ["Setup", "setup"], ["Used by", null]];
    for (const [label, kind] of lists) {
      const ids = kind ? incoming.get(id).filter(edge => edge.kind === kind).map(edge => edge.from)
        : outgoing.get(id).map(edge => edge.to);
      if (!ids.length) continue;
      counts.push(label + " (" + ids.length + ")");
      if (!glossary.has(id)) {
        const heading = document.createElement("strong");
        heading.textContent = label;
        body.append(heading);
      }
      const list = document.createElement("ul");
      for (const key of ids) {
        const item = entries.get(key);
        const row = document.createElement("li");
        const link = document.createElement("a");
        link.href = "#" + item.id;
        link.dataset.ref = item.id;
        link.textContent = entryLabel(item) + " · " + titleOf(item);
        row.append(link);
        list.append(row);
      }
      body.append(list);
    }
    box.hidden = !counts.length;
    box.open = glossary.has(id) && !box.hidden;
    box.querySelector("summary").textContent = counts.join(" · ");
  }

  for (const event of ["pointerover", "pointerout", "focusin", "focusout"]) {
    byId("connections").addEventListener(event, e => {
      if (!glossary.has(current)) return;
      const link = event.endsWith("out") ? null : e.target.closest("a[data-ref]");
      graph.traceUse(link?.dataset.ref);
    });
  }

  function showTerms(expand) {
    const result = entries.get(lastResult);
    const terms = relatedTerms.get(lastResult) || [];
    termsOpen = Boolean(expand && terms.length);
    toggleTerms.disabled = !terms.length;
    toggleTerms.setAttribute("aria-expanded", termsOpen);
    toggleTerms.textContent = "Definitions (" + terms.length + ")";
    toggleTerms.title = (termsOpen ? "Hide" : "Show") + " definitions and notation for " + entryLabel(result);
    // Only direct references carry the inspected term to a new result.
    const termId = resultIds.has(current) ? activeTerm?.id : current;
    activeTerm = termsOpen ? terms.find(term => term.id === termId) : null;
    graph.select(lastResult, termsOpen ? terms : [], activeTerm && {
      id: activeTerm.id, pdf: pdfURL(activeTerm.page), source: sourceURL(activeTerm.line),
      users: outgoing.get(activeTerm.id).map(edge => edge.to).filter(id => resultIds.has(id))
    });
  }

  toggleTerms.addEventListener("click", () => showTerms(!termsOpen));

  function returnToResult(event) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const term = activeTerm?.id || current;
    select(lastResult, { focus: true });
    const ref = byId("entry").querySelector(
      `:is(#statement, #proof) [data-ref="${CSS.escape(term)}"]`);
    if (ref) {
      ref.scrollIntoView({ block: "center" });
      ref.classList.add("equation-flash");
      setTimeout(() => ref.classList.remove("equation-flash"), 1800);
    }
  }
  returnLink.addEventListener("click", returnToResult);

  function mobilePanel(panel) {
    const showMap = panel === "graph";
    document.body.classList.toggle("show-map", showMap);
    if (showMap) graph.updateFrame();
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
    const root = blob + paper.lean;
    for (const { name, source, line } of item.lean) {
      const row = document.createElement("li");
      const link = document.createElement("a");
      link.href = root + source + "#L" + line;
      link.target = "_blank";
      link.rel = "noopener";
      link.textContent = name;
      link.title = "GitHub · " + source + " · line " + line;
      const location = document.createElement("span");
      location.textContent = source.split("/").at(-1) + " · line " + line;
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
    target.scrollIntoView({ block: label.startsWith("eq:") ? "center" : "start" });
    target.classList.add("equation-flash");
    setTimeout(() => target.classList.remove("equation-flash"), 1800);
  }

  function select(id, { updateURL = true, focus = false, equation = null, proof = false,
                        fromGraph = false, expand = true } = {}) {
    const item = entries.get(id);
    if (!item) return;
    const isResult = resultIds.has(id);
    if (fromGraph && current === id) {
      if (isResult) showTerms(!termsOpen);
      else mobilePanel("reader");
      return;
    }
    while (dialogs.length) dismiss(dialogs.at(-1), false);
    hideResults();
    current = id;
    comments.select(item);
    refreshReaderMarks();
    const fragment = equation || (proof ? "ps:" + id : id);
    if (updateURL && readFragment() !== fragment) location.hash = encodeURIComponent(fragment);
    document.title = entryLabel(item) + " · " + titleOf(item) + " | " + paper.title;
    const sectionNumber = item.subsection?.number ?? sectionOf(item);
    byId("section-label").textContent = [sectionNumber && "§ " + sectionNumber, item.subsection?.title ?? item.section]
      .filter(Boolean).join("  ·  ");
    const section = byId("section-label");
    if (item.statementSection) section.href = "#" + item.statementSection;
    else section.removeAttribute("href");
    sourceLine("entry-line", item.line);
    sourceLine("proof-line", item.proofLine);
    pdfPage("entry-page", item.page);
    pdfPage("proof-page", item.proofPage);
    sectionLinks(item);
    byId("external-scope").hidden = !item.scope;
    byId("external-scope").textContent = item.scope ? "Appendix A input · " + item.scope : "";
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
    const index = entryIndex.get(id);
    for (const [buttonId, direction] of [["previous", -1], ["next", 1]]) {
      const nextItem = items[index + direction];
      const button = byId(buttonId);
      button.disabled = !nextItem;
      button.title = nextItem ? entryLabel(nextItem) + " · " + titleOf(nextItem) : "";
    }
    if (isResult) lastResult = id;
    const linked = !isResult && expand && relatedTerms.get(lastResult)?.some(term => term.id === id);
    returnLink.hidden = !linked;
    if (linked) {
      returnLink.href = "#" + lastResult;
      returnLink.textContent = "← Back to " + entryLabel(entries.get(lastResult));
    }
    showTerms(expand && (isResult || linked));
    // On phones let a graph tap reveal the next choice without switching
    // panels. The active node has a separate link to the reader.
    if (!fromGraph || !termsOpen) mobilePanel("reader");
    byId("reader-panel").scrollTop = 0;
    if (focus) byId("entry-title").focus({ preventScroll: true });
    jumpToEquation(equation);
    if (proof && item.proof) {
      byId("proof-heading").scrollIntoView({ block: "start" });
      if (focus) byId("proof-heading").focus({ preventScroll: true });
    }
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
    if (link.hasAttribute("data-proof")) {
      select(item.id, { focus: true, proof: true });
    } else if (link.dataset.equation) {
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
  const definitionText = new Map();
  const glossary = new Set(definitions.map(item => item.id));
  function searchText(item) {
    if (!definitionText.has(item.id)) {
      // Search rendered text and TeX annotations without building hundreds
      // of MathML trees at startup. Decode entities after removing tags.
      const plain = item.statement.replace(/<[^>]+>/g, "");
      const decoder = document.createElement("textarea");
      decoder.innerHTML = plain;
      definitionText.set(item.id, decoder.value.toLowerCase());
    }
    return definitionText.get(item.id);
  }
  definitionToggle.hidden = !definitions.length;
  definitionToggle.textContent = "Glossary (" + definitions.length + ")";
  definitionToggle.title = ["Definition", "Notation"].map((kind, index) =>
    definitions.filter(x => x.kind === kind).length + (index ? " notation entries" : " numbered definitions")).join(" and ");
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
    const titleTerms = terms.filter(term => !["starred", "flagged", "checked", "unchecked"].includes(term));
    const query = titleTerms.join(" ");
    const exact = [];
    const partial = [];
    const mentions = [];
    for (const item of definitionsOnly ? definitions : items) {
      if (starred && !marks.important.has(item.id)) continue;
      if (flagged && !marks.revisit.has(item.id)) continue;
      if (terms.includes("checked") && !marks.verified.has(item.id)) continue;
      if (terms.includes("unchecked") && marks.verified.has(item.id)) continue;
      const title = titleOf(item).toLowerCase();
      const label = entryLabel(item).toLowerCase();
      if (query && (query === String(item.number).toLowerCase() || query === item.id.toLowerCase() || query === title || query === label)) {
        exact.push(item);
      } else {
        const haystack = [label, title, item.id, item.section, item.subsection?.title,
          ...(item.lean || []).map(link => link.name)].join(" ").toLowerCase();
        if (titleTerms.every(term => haystack.includes(term))) partial.push(item);
        else if (glossary.has(item.id) && titleTerms.every(term =>
          haystack.includes(term) || searchText(item).includes(term))) mentions.push(item);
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
    input.placeholder = "Filter the glossary…";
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
  if (resultIds.has(preferredEntry())) lastResult = preferredEntry();
  graph = window.ProofGraph.mount(byId("proof-view"), {
    items, graph: proofGraph, initialId: lastResult, onSelect: id => select(id, { fromGraph: true }),
    onRead: id => select(id, { focus: true }),
    isGroupPicking: groups.isPicking, isGroupSelected: groups.has, onToggleGroup: groups.toggle,
    onNodesShown: (count, term) => {
      const total = resultIds.size;
      const fitUses = byId("fit-uses");
      fitUses.hidden = !term;
      byId("proof-key").hidden = Boolean(term);
      if (term) {
        const n = term.users.length;
        fitUses.textContent = `Fit ${entries.get(term.id).number} · ${n} ${n === 1 ? "use" : "uses"}`;
      }
      byId("node-count").textContent = count === total ? `All ${total} results` : `${count} of ${total} results`;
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
  byId("fit-uses").addEventListener("click", () => graph.fitUses());
  byId("previous").addEventListener("click", () => select(items[entryIndex.get(current) - 1].id));
  byId("next").addEventListener("click", () => select(items[entryIndex.get(current) + 1].id));
  byId("mobile-graph").addEventListener("click", () => mobilePanel("graph"));
  byId("mobile-reader").addEventListener("click", () => mobilePanel("reader"));
  function readLocation() {
    const label = readFragment();
    const proof = label.startsWith("ps:");
    const equation = !proof && Object.hasOwn(aliases, label) ? label : null;
    select(preferredEntry(), { updateURL: false, equation, proof, expand: current != null });
  }
  window.addEventListener("hashchange", () => {
    if (preferredEntry() !== current || Object.hasOwn(aliases, readFragment())) readLocation();
  });
  readLocation();
}

(() => {
  if (!window.PROOF_DATA?.items?.length) {
    const error = document.getElementById("load-error");
    error.textContent = "Could not load the proof. Reload this page to try again.";
    error.hidden = false;
    return;
  }
  mountReader({
    title: document.getElementById("paper-title").textContent,
    source: "current/humanization/" + window.PROOF_DATA.source,
    repository: "https://github.com/chen1088/separating-words-polylog-lower-bound",
    branch: "main",
    lean: "current/lean/",
    prefix: "swp-polylog:ver3-review:"
  });
})();
