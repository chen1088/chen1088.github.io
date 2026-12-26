"use strict";

function mountGroupComments(items, { onSelectionChange, openEntry, save, clearComments, exportComments, issueLink, deleteButton }) {
  const byId = id => document.getElementById(id);
  const entries = new Map(items.map(item => [item.id, item]));
  const selected = new Set();
  const form = byId("group-form");
  const field = byId("group-text");
  const targets = byId("group-targets");
  const compose = byId("group-compose-toggle");
  const saved = byId("group-saved");
  const browse = byId("group-notes-toggle");
  const list = byId("group-notes");
  const clear = byId("clear-comments");
  const download = byId("group-export");
  const submit = byId("group-submit");
  const status = byId("group-status");
  const panelToggles = document.querySelectorAll(".group-tools button[aria-controls]");

  function refreshForm() {
    const count = selected.size;
    byId("group-count").textContent = count + (count === 1 ? " node selected" : " nodes selected");
    submit.disabled = count < 2 || !field.value.trim();
    compose.textContent = !form.hidden ? "Close selection" :
      count || field.value ? "Resume group comment" : "Comment on nodes";
  }

  function showPanel(openPanel) {
    for (const button of panelToggles) {
      const panel = byId(button.getAttribute("aria-controls"));
      panel.hidden = panel !== openPanel;
      button.setAttribute("aria-expanded", String(!panel.hidden));
    }
    status.textContent = "";
    refreshForm();
    onSelectionChange();
  }

  function toggle(id) {
    if (form.hidden || !entries.has(id)) return;
    if (selected.has(id)) selected.delete(id);
    else selected.add(id);
    const fragment = document.createDocumentFragment();
    for (const key of selected) {
      const item = entries.get(key);
      const row = document.createElement("li");
      const remove = document.createElement("button");
      const name = [item.kind, item.number].filter(Boolean).join(" ");
      remove.type = "button";
      remove.textContent = name + " ×";
      remove.title = [name, item.title].filter(Boolean).join(" · ");
      remove.setAttribute("aria-label", "Remove " + remove.title);
      remove.addEventListener("click", () => {
        toggle(key);
        (targets.querySelector("button") || field).focus({ preventScroll: true });
      });
      row.append(remove);
      fragment.append(row);
    }
    targets.replaceChildren(fragment);
    refreshForm();
    onSelectionChange();
  }

  function showNotes(notes) {
    browse.textContent = "All comments (" + notes.length + ")";
    byId("all-comments-empty").hidden = Boolean(notes.length);
    clear.disabled = download.disabled = !notes.length;
    const fragment = document.createDocumentFragment();
    for (const note of [...notes].reverse()) {
      const row = document.createElement("li");
      const references = document.createElement("ul");
      references.className = "group-targets";
      for (const target of note.targets) {
        const item = entries.get(target.entryId);
        const li = document.createElement("li");
        const ref = document.createElement(item ? "button" : "span");
        ref.textContent = item ? [item.kind, item.number].filter(Boolean).join(" ") : target.label + " (removed)";
        ref.title = [ref.textContent, item?.title || target.title, target.entryId].filter(Boolean).join(" · ");
        if (item) {
          ref.type = "button";
          ref.setAttribute("aria-label", "Read " + ref.title);
          ref.addEventListener("click", () => openEntry(item.id));
        }
        li.append(ref);
        references.append(li);
      }
      const text = document.createElement("p");
      text.className = "group-note-text";
      text.textContent = note.text;
      const time = document.createElement("time");
      time.dateTime = note.date;
      time.textContent = new Date(note.date).toLocaleString();
      row.append(references);
      row.append(text, time, issueLink(note), deleteButton(note));
      fragment.append(row);
    }
    list.replaceChildren(fragment);
  }

  for (const button of panelToggles) {
    const panel = byId(button.getAttribute("aria-controls"));
    button.addEventListener("click", () => showPanel(panel.hidden ? panel : null));
  }
  field.addEventListener("input", refreshForm);
  form.addEventListener("submit", event => {
    event.preventDefault();
    const result = save(selected, field.value);
    if (!result) return;
    selected.clear();
    targets.replaceChildren();
    field.value = "";
    showPanel(saved);
    status.textContent = result;
    saved.scrollTop = 0;
    browse.focus({ preventScroll: true });
  });
  download.addEventListener("click", exportComments);
  clear.addEventListener("click", () => {
    const result = clearComments();
    if (!result) return;
    status.textContent = result;
    if (clear.disabled) browse.focus({ preventScroll: true });
  });

  return { isPicking: () => !form.hidden, has: id => !form.hidden && selected.has(id), toggle, showNotes };
}
