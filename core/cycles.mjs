// core/cycles.mjs
// Ciclos entre grupos (módulos, features). Recebe só as arestas, então serve para qualquer stack.

/** Menor caminho de `from` até `to`, ou null. */
function shortestPath(edges, from, to) {
  const queue = [[from]];
  const seen = new Set();
  for (const trail of queue) {
    for (const next of edges.get(trail.at(-1)) ?? []) {
      if (next === to) return [...trail, to];
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push([...trail, next]);
    }
  }
  return null;
}

/**
 * Cada dependência que participa de um ciclo, com o caminho completo, ex.: `["a", "b", "a"]`.
 * Por dependência, e não por ciclo: assim um ciclo novo aparece mesmo quando se junta a um que já existia.
 */
export function findCycles(edges) {
  const cycles = [];
  for (const [from, targets] of edges) {
    for (const to of targets) {
      const back = shortestPath(edges, to, from);
      if (back) cycles.push([from, ...back]);
    }
  }
  return cycles;
}
