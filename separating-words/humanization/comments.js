"use strict";

function mountComments(paper, items, { onComments = () => {} } = {}) {
  const prefix = paper.prefix + "comment:";
  const list = document.getElementById("comment-list");
  const removedEntries = document.getElementById("removed-comments");
  const removedList = document.getElementById("removed-comment-list");
  const form = document.getElementById("comment-form");
  const field = document.getElementById("comment-text");
  const submit = document.getElementById("comment-submit");
  const jump = document.getElementById("comments-jump");
  const download = document.getElementById("comment-export");
  const status = document.getElementById("comment-status");
  const drafts = new Map();
  const temporary = new Map();
  const order = new Map(items.map((item, i) => [item.id, i]));
  let saved = new Map();
  let entry;

  function showStorageWarning() {
    document.getElementById("comment-warning").hidden = false;
    document.getElementById("group-comment-warning").hidden = false;
  }

  function decodeNote(record) {
    if (!record || typeof record.text !== "string" || typeof record.date !== "string" ||
        !Number.isFinite(Date.parse(record.date))) return null;
    const targets = record.targets;
    if (!Array.isArray(targets) || !targets.length || !targets.every(target =>
      target && ["entryId", "label", "title"].every(k => typeof target[k] === "string")
    )) return null;
    // Look up current numbers and lines, retaining the last known label if a node was removed.
    const current = targets.map(target => {
      const item = items[order.get(target.entryId)];
      return item ? targetFor(item) : target;
    });
    const sourceHash = /^[a-f0-9]{64}$/.test(record.sourceHash || "") ? record.sourceHash : null;
    return { text: record.text, date: record.date, targets: current, sourceHash };
  }

  function readComments() {
    try {
      const storage = window.localStorage;
      const records = new Map();
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (!key?.startsWith(prefix)) continue;
        const value = storage.getItem(key);
        try {
          const note = decodeNote(JSON.parse(value));
          if (note) records.set(key, note);
        } catch { /* An unreadable record should not hide other comments. */ }
      }
      saved = records;
    } catch {
      showStorageWarning();
    }
    return [...saved, ...temporary].map(([key, note]) => ({ ...note, key }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  function sourceRef(target) {
    const command = target.label.startsWith("Notation ") ? "\\localterm" : "\\label";
    const label = target.entryId.startsWith("text:") ? "Reader ID `" + target.entryId :
      "`" + command + "{" + target.entryId + "}";
    const location = [];
    if (Number.isInteger(target.line)) location.push("line " + target.line);
    if (Number.isInteger(target.proofLine)) location.push("proof line " + target.proofLine);
    if (Number.isInteger(target.page)) location.push("PDF p. " + target.page);
    if (target.proofPage && target.proofPage !== target.page) location.push("proof p. " + target.proofPage);
    if (!order.has(target.entryId)) return label + "` (removed)";
    return label + "`" + (location.length ? " · " + location.join(", ") : "");
  }

  function issueLink(note) {
    const link = document.createElement("a");
    const url = new URL(paper.repository + "/issues/new");
    const file = paper.source;
    const { targets, text } = note;
    const topic = targets.length === 1 ? targets[0].label : targets.length + " proof entries";
    url.searchParams.set("title", "Proof review · " + file + " · " + topic);
    const source = paper.title + "\n\nReview copy `" + file + "`\n\n";
    const labels = targets.map(sourceRef).join(", ");
    let header = source + targets.map(target => [target.label, target.title].filter(Boolean).join(" · ")
      + " · " + sourceRef(target)).join("\n") + "\n\n";
    let caption = "Open GitHub issue draft";
    url.searchParams.set("body", header + text);
    if (url.href.length > 7500) {
      // First discard only the titles. Keep every target label and as much of the draft as fits intact.
      header = source + labels + "\n\n";
      url.searchParams.set("body", header + text);
      if (url.href.length > 7500) {
        url.searchParams.set("body", header);
        caption = "Open GitHub issue draft and paste this comment";
      }
      if (url.href.length > 7500) {
        url.searchParams.set("body", source + "See the attached manuscript comments export for the selected entries.");
        caption = "Open GitHub issue draft and attach the comments export";
      }
    }
    link.href = url.href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.className = "comment-link";
    link.textContent = caption;
    return link;
  }

  function removeComment(key) {
    if (temporary.delete(key)) return true;
    try {
      window.localStorage.removeItem(key);
      saved.delete(key);
      return true;
    } catch {
      return false;
    }
  }

  function clearComments() {
    const notes = readComments();
    if (!notes.length) return "";
    const count = notes.length;
    const noun = count === 1 ? "comment" : "comments";
    if (!window.confirm("Clear all " + count + " saved " + noun + " for “" + paper.title + "” from this browser?")) return "";
    // Only remove records included in the confirmed count. Another tab can save a new one.
    let cleared = 0;
    for (const note of notes) {
      if (removeComment(note.key)) cleared++;
    }
    render();
    if (cleared < count) return "Cleared " + cleared + " of " + count + " " + noun + ". Please try again to clear the remaining comments.";
    return "Cleared " + count + " " + noun + ".";
  }

  function deleteButton(note) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "comment-link comment-delete";
    button.textContent = "Delete";
    const group = note.targets.length > 1;
    const subject = group ? "group comment on " + note.targets.length + " nodes" : "comment on " + note.targets[0].label;
    button.setAttribute("aria-label", "Delete " + subject);
    button.addEventListener("click", () => {
      const preview = note.text.length > 150 ? note.text.slice(0, 150) + "…" : note.text;
      if (!window.confirm("Delete this " + subject + "?\n\n" + preview)) return;
      const container = button.closest("ol");
      const inOverview = container.id === "group-notes";
      const message = inOverview ? document.getElementById("group-status") : status;
      const index = Array.from(container.querySelectorAll(".comment-delete")).indexOf(button);
      if (!removeComment(note.key)) {
        message.textContent = "Could not delete this comment from browser storage. Please try again.";
        return;
      }
      render();
      message.textContent = group ? "Group comment deleted." : "Comment deleted.";
      const buttons = container.querySelectorAll(".comment-delete");
      const fallback = inOverview ? document.getElementById("group-notes-toggle") : field;
      (buttons[Math.min(index, buttons.length - 1)] || fallback).focus({ preventScroll: true });
    });
    return button;
  }

  function renderSingleNotes(container, notes) {
    container.replaceChildren();
    for (const note of notes) {
      const row = document.createElement("li");
      if (container === removedList) {
        const label = document.createElement("strong");
        const target = note.targets[0];
        label.textContent = [target.label, target.title, target.entryId].filter(Boolean).join(" · ");
        row.append(label);
      }
      const text = document.createElement("p");
      text.textContent = note.text;
      const time = document.createElement("time");
      time.dateTime = note.date;
      time.textContent = new Date(note.date).toLocaleString();
      row.append(text, time, issueLink(note), deleteButton(note));
      container.append(row);
    }
  }

  function render() {
    if (!entry) return;
    const all = readComments();
    const singles = all.filter(note => note.targets.length === 1);
    const notes = singles.filter(note => note.targets[0].entryId === entry.id);
    const removed = singles.filter(note => !order.has(note.targets[0].entryId));
    onComments(all);
    jump.textContent = notes.length ? "Comments (" + notes.length + ")" : "Comments";
    download.disabled = !all.length;
    renderSingleNotes(list, notes);
    renderSingleNotes(removedList, removed);
    removedEntries.hidden = !removed.length;
    if (!removed.length) removedEntries.open = false;
  }

  function select(item) {
    if (entry && entry.id !== item.id) {
      if (field.value) drafts.set(entry.id, field.value);
      else drafts.delete(entry.id);
    }
    if (entry?.id !== item.id) {
      field.value = drafts.get(item.id) || "";
      status.textContent = "";
    }
    entry = item;
    document.getElementById("comment-label").textContent = "Add a comment on " + targetFor(item).label;
    submit.disabled = !field.value.trim();
    render();
  }

  field.addEventListener("input", () => { submit.disabled = !field.value.trim(); });
  jump.addEventListener("click", () => {
    field.focus({ preventScroll: true });
    document.getElementById("entry-comments").scrollIntoView({ block: "start" });
  });
  function targetFor(item) {
    return { entryId: item.id, label: [item.kind, item.number].filter(Boolean).join(" "),
      title: item.title || "", line: item.line, proofLine: item.proofLine,
      page: item.page, proofPage: item.proofPage };
  }

  function save(targetItems, text) {
    const targets = targetItems.map(targetFor);
    const note = { targets, text, date: new Date().toISOString(), sourceHash: window.PROOF_DATA.sha256 };
    // Each submission gets its own key, including simultaneous comments from different tabs.
    const key = prefix + Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
    try {
      window.localStorage.setItem(key, JSON.stringify(note));
      saved.set(key, note);
      return "Comment saved in this browser.";
    } catch {
      temporary.set(key, note);
      showStorageWarning();
      return "Comment kept on this page. Export it to keep a copy.";
    }
  }

  function saveGroup(ids, text) {
    const selection = new Set(ids);
    const targets = items.filter(item => selection.has(item.id));
    if (!text.trim() || targets.length < 2 || targets.length !== selection.size) return "";
    const message = save(targets, text);
    render();
    return message;
  }

  form.addEventListener("submit", event => {
    event.preventDefault();
    const text = field.value;
    if (!entry || !text.trim()) return;
    status.textContent = save([entry], text);
    drafts.delete(entry.id);
    field.value = "";
    submit.disabled = true;
    render();
    field.focus();
  });

  function exportComments() {
    const notes = readComments();
    if (!notes.length) return;
    // Stable labels survive renumbering; retain comments on entries since removed from the paper.
    const byEntry = new Map();
    const groupNotes = [];
    for (const note of notes) {
      if (note.targets.length > 1) {
        groupNotes.push(note);
      } else {
        const id = note.targets[0].entryId;
        if (!byEntry.has(id)) byEntry.set(id, []);
        byEntry.get(id).push(note);
      }
    }
    const sections = ["# Proof review comments", paper.title, "Review copy `" + paper.source + "`"];
    sections.push("Current TeX SHA-256 `" + window.PROOF_DATA.sha256 + "`");
    const version = note => note.sourceHash
      ? "TeX SHA-256 when saved `" + note.sourceHash + "`"
      : "No source hash was recorded when this comment was saved.";
    const ids = Array.from(byEntry.keys()).sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
    for (const id of ids) {
      const group = byEntry.get(id);
      const first = group[0].targets[0];
      sections.push("## " + [first.label, first.title].filter(Boolean).join(" · "), sourceRef(first));
      for (const note of group) {
        sections.push("### " + note.date, version(note));
        sections.push(note.text);
      }
    }
    if (groupNotes.length) sections.push("## Comments on multiple entries");
    for (const note of groupNotes) {
      const references = note.targets.map(target => "- " + [target.label, target.title].filter(Boolean).join(" · ")
        + " · " + sourceRef(target));
      sections.push("### " + note.date, version(note), references.join("\n"));
      sections.push(note.text);
    }
    const url = URL.createObjectURL(new Blob([sections.join("\n\n") + "\n"], { type: "text/markdown;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = paper.source.split("/").pop().replace(/\.tex$/, "") + "-ver3-comments.md";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  download.addEventListener("click", exportComments);

  window.addEventListener("storage", event => {
    if (event.key === null || event.key.startsWith(prefix)) render();
  });
  window.addEventListener("pageshow", render);
  return { select, saveGroup, clearComments, exportComments, issueLink, deleteButton };
}
