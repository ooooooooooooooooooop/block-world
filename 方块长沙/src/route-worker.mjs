import { buildGraph, findRoute } from './routes.mjs';

let graph = null;

self.onmessage = (event) => {
  const { id, type, payload } = event.data || {};
  try {
    if (type === 'init') {
      graph = buildGraph(payload);
      self.postMessage({ id, type: 'init_done', success: true, nodeCount: graph.nodes.size, edgeCount: graph.edges.length });
    } else if (type === 'findRoute') {
      if (!graph) throw new Error('Graph not initialized in worker');
      const { start, target, options } = payload;
      const result = findRoute(graph, start, target, options);
      self.postMessage({ id, type: 'findRoute_done', success: true, result });
    } else {
      throw new Error(`Unknown message type: ${type}`);
    }
  } catch (error) {
    self.postMessage({ id, type: 'error', success: false, error: error.message });
  }
};
