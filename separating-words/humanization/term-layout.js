/* Local geometry in the proof diagram's own units. Boxes use [cx, cy, width, height]. */
(() => {
  "use strict";

  const width = 96;
  const cache = new WeakMap();

  function intersects([ax, ay], [bx, by], [x, y, w, h], margin) {
    // Clip the segment to the two slabs of an axis-aligned box.
    const dx = bx - ax, dy = by - ay;
    const rx = w / 2 + margin, ry = h / 2 + margin;
    if (!dx && Math.abs(ax - x) > rx || !dy && Math.abs(ay - y) > ry) return false;
    const u = dx ? (x - ax) / dx : 0, v = dy ? (y - ay) / dy : 0;
    const du = dx ? rx / Math.abs(dx) : Infinity, dv = dy ? ry / Math.abs(dy) : Infinity;
    return Math.max(0, u - du, v - dv) <= Math.min(1, u + du, v + dv);
  }

  // A Graphviz path contains chained cubic curves and a final line to the
  // arrowhead. Check the curve itself instead of its off-curve handles.
  function segmentsOf(d) {
    const pts = Array.from(d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g), m => [+m[1], +m[2]]);
    const segments = [];
    let last = pts[0];
    for (let i = 0; i + 3 < pts.length; i += 3) {
      const a = pts[i], b = pts[i+1], c = pts[i+2], end = pts[i+3];
      const n = Math.max(2, Math.ceil(Math.hypot(end[0] - a[0], end[1] - a[1]) / 28));
      for (let j = 1; j <= n; j++) {
        const t = j / n, u = 1 - t;
        const p = [0, 1].map(k => u**3 * a[k] + 3*u*u*t * b[k] + 3*u*t*t * c[k] + t**3 * end[k]);
        segments.push([last, p]);
        last = p;
      }
    }
    segments.push([last, pts.at(-1)]);
    return segments;
  }

  // Use empty slots around the source. Reserve the paths of the local
  // proof so a newly displayed card can never cover a direct proof arrow.
  function slots(board, owner, source, count, occupied, w, h, full) {
    const segments = [];
    for (const [from, to, d] of board.paths) {
      if (full && from !== owner && to !== owner) continue;
      segments.push(...segmentsOf(d));
    }
    const [cx, cy] = source;
    const spacing = full ? board.rowStep / 2 : h + 12;

    function pack(shift) {
      const choices = [];
      for (let radius = 1; ; radius++) {
        for (let row = -radius; row <= radius; row++) {
          for (let col = -radius; col <= radius; col++) {
            if (Math.max(Math.abs(row), Math.abs(col)) !== radius) continue;
            if (full && !col && Math.abs(row) === 1) continue;
            const x = cx + col * 110 + shift;
            const y = cy + row * spacing + (full ? 0 : Math.sign(row) * 12);
            if (occupied.some(([a, b, aw, ah]) =>
              Math.abs(a - x) < (aw + w) / 2 + 5 && Math.abs(b - y) < (ah + h) / 2 + 5)) continue;
            const box = [x, y, w, h];
            if (segments.some(([a, b]) => intersects(a, b, box, 3))) continue;
            choices.push({ box, score: col * col * 1.5 + row * row * 0.65 });
          }
        }
        if (choices.length < count) continue;
        choices.sort((a, b) => a.score - b.score);
        if (choices[count - 1].score <= (radius + 1) ** 2 * 0.65) break;
      }
      return choices.slice(0, count).map(s => s.box);
    }

    let result = pack(0);
    if (!full && owner) {
      // Try the adjacent gaps when the proof fans out on just one side.
      function span(list) {
        let [l, t, r, b] = board.bounds;
        for (const [x, y] of list) {
          l = Math.min(l, x - w / 2);
          r = Math.max(r, x + w / 2);
          t = Math.min(t, y - h / 2);
          b = Math.max(b, y + h / 2);
        }
        return Math.max(r - l, b - t) + 0.25 * (r - l + b - t);
      }
      for (const shift of [22, -22]) {
        const alternative = pack(shift);
        if (span(alternative) < span(result)) result = alternative;
      }
    }
    return result.sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  }

  function place(board, owner, count, full) {
    if (!count) return [];
    if (!cache.has(board)) cache.set(board, new Map());
    const saved = cache.get(board);
    if (saved.get(owner)?.length !== count) {
      // A second card can occupy the next half-row in a sparse part of the DAG.
      const height = full ? Math.min(62, board.rowStep / 2 - 7) : 62;
      saved.set(owner, slots(board, owner, board.nodes[owner], count, Object.values(board.nodes), width, height, full));
    }
    return saved.get(owner);
  }

  function users(board, source, count, occupied) {
    return count ? slots(board, null, source, count, occupied, 90, 50, false) : [];
  }

  // Move the ends of a center-to-center segment to the card boundaries.
  function port([x, y, w, h], [a, b]) {
    const t = 0.5 / Math.max(Math.abs(a - x) / w, Math.abs(b - y) / h);
    return [x + (a - x) * t, y + (b - y) * t];
  }

  // Route a whole fan of links with one search. The grid uses only card
  // centers and clear lanes along their four sides, independently of zoom.
  // Adjacent half-rows of the full graph leave a seven-unit gap. A
  // larger margin would merge whole rows into a single obstacle.
  function routes(source, targets, boxes, full, margin = full ? 3.5 : 5) {
    const paths = new Map();
    const blocked = [];
    const path = points => "M" + points.map(p =>
      p.map(v => Math.round(v * 100) / 100).join(",")).join(" L");
    for (const target of targets) {
      if (boxes.some(box => box !== source && box !== target && intersects(source, target, box, margin))) {
        blocked.push(target);
      } else {
        paths.set(target, path([port(source, target), port(target, source)]));
      }
    }
    if (!blocked.length) return paths;

    function axis(i) {
      const stops = new Set();
      const coordinates = boxes.map(box => {
        const c = box[i], delta = box[i + 2] / 2 + margin;
        stops.add(c - delta).add(c).add(c + delta);
        return [c - delta, c, c + delta];
      });
      const values = [...stops].sort((a, b) => a - b);
      const indices = new Map(values.map((v, j) => [v, j]));
      return { values, cells: coordinates.map(row => row.map(v => indices.get(v))) };
    }
    const xs = axis(0), ys = axis(1);
    const stride = xs.values.length, size = stride * ys.values.length;
    const prev = new Int32Array(size).fill(-1);
    const ports = new Map();
    boxes.forEach((box, i) => {
      const [l, x, r] = xs.cells[i], [t, y, b] = ys.cells[i];
      for (let j = t + 1; j < b; j++) prev.fill(-2, j * stride + l + 1, j * stride + r);
      ports.set(box, [y * stride + l, y * stride + r, t * stride + x, b * stride + x]);
    });
    const queue = new Int32Array(size);
    let head = 0, tail = 0;
    function visit(index, parent) {
      if (prev[index] !== -1) return;
      prev[index] = parent;
      queue[tail++] = index;
    }
    for (const start of ports.get(source)) visit(start, start);
    while (head < tail) {
      const i = queue[head++];
      if (i % stride) visit(i - 1, i);
      if (i % stride < stride - 1) visit(i + 1, i);
      if (i >= stride) visit(i - stride, i);
      if (i + stride < size) visit(i + stride, i);
    }

    const xy = i => [xs.values[i % stride], ys.values[Math.floor(i / stride)]];
    for (const target of blocked) {
      let best, shortest = Infinity;
      for (const last of ports.get(target)) {
        if (prev[last] < 0) continue;
        const points = [port(target, xy(last))];
        let i = last, cost = 0;
        while (true) {
          const point = xy(i);
          const [x, y] = points.at(-1);
          cost += Math.abs(point[0] - x) + Math.abs(point[1] - y);
          const a = points.at(-2);
          if (a && (a[0] === point[0] || a[1] === point[1])) points.pop();
          points.push(point);
          if (prev[i] === i) break;
          i = prev[i];
        }
        points.push(port(source, points.at(-1)));
        cost += 8 * points.length;
        if (cost < shortest) { best = points; shortest = cost; }
      }
      // A narrow gap in a crowded layout may only admit a thinner lane.
      if (!best && margin > 2) return routes(source, targets, boxes, full, 2);
      if (!best) throw new Error("No open route to a result using this definition");
      paths.set(target, path(best.reverse()));
    }
    return paths;
  }

  window.TermLayout = { place, users, routes };
})();
