import { buildGraph, findMultiCandidateRoute, findRoute, serializeGraphCSR } from './routes.mjs';

let graph = null;
const cancelledIds = new Set();
const activeLoadAborts = new Map();

function markCancelled(targetId) {
  if (targetId == null) return;
  if (cancelledIds.size >= 256) {
    const oldest = cancelledIds.values().next().value;
    cancelledIds.delete(oldest);
  }
  cancelledIds.add(targetId);
  const controller = activeLoadAborts.get(targetId);
  if (controller) {
    activeLoadAborts.delete(targetId);
    try { controller.abort(); } catch {}
  }
}

function post(msg, transferList) {
  if (transferList && transferList.length) self.postMessage(msg, transferList);
  else self.postMessage(msg);
}

async function handleLoadUrl(id, payload) {
  const url = payload?.url;
  const keepInWorker = Boolean(payload?.keepInWorker);
  if (!url || typeof url !== 'string') throw new Error('Invalid graph URL');
  if (cancelledIds.delete(id)) {
    post({ id, type: 'cancelled', success: false, cancelled: true });
    return;
  }
  const controller = typeof AbortController === 'function' ? new AbortController() : null;
  if (controller) activeLoadAborts.set(id, controller);
  try {
    const response = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (!response.ok) throw new Error(`Failed to load graph (${response.status})`);
    const data = await response.json();
    if (cancelledIds.delete(id)) {
      post({ id, type: 'cancelled', success: false, cancelled: true });
      return;
    }
    const built = buildGraph(data);
    if (cancelledIds.delete(id)) {
      post({ id, type: 'cancelled', success: false, cancelled: true });
      return;
    }
    if (keepInWorker) graph = built;
    const { csr, transferList } = serializeGraphCSR(built, { transfer: !keepInWorker });
    post({
      id,
      type: 'loadUrl_done',
      success: true,
      nodeCount: built.nodeCount,
      edgeCount: built.edgeCount,
      csr,
    }, transferList);
  } catch (error) {
    if (error?.name === 'AbortError' || cancelledIds.delete(id)) {
      post({ id, type: 'cancelled', success: false, cancelled: true });
      return;
    }
    post({ id, type: 'error', success: false, error: error?.message || String(error) });
  } finally {
    activeLoadAborts.delete(id);
  }
}

function handleMessage(event) {
  const { id, type, payload } = event?.data || {};
  try {
    if (type === 'cancel') {
      const targetId = payload?.targetId ?? id;
      markCancelled(targetId);
      post({ id, type: 'cancel_done', success: true, targetId });
      return;
    }
    if (type === 'dispose') {
      for (const controller of activeLoadAborts.values()) {
        try { controller.abort(); } catch {}
      }
      activeLoadAborts.clear();
      cancelledIds.clear();
      graph = null;
      post({ id, type: 'dispose_done', success: true });
      return;
    }
    if (type === 'loadUrl') {
      void handleLoadUrl(id, payload);
      return;
    }
    if (cancelledIds.delete(id)) {
      post({ id, type: 'cancelled', success: false, cancelled: true });
      return;
    }
    if (type === 'init') {
      const hasEnvelope = payload && typeof payload === 'object' && Object.prototype.hasOwnProperty.call(payload, 'data');
      const raw = hasEnvelope ? payload.data : payload;
      const transferCsr = Boolean(hasEnvelope && payload.transferCsr);
      graph = buildGraph(raw);
      if (transferCsr) {
        const { csr, transferList } = serializeGraphCSR(graph, { transfer: false });
        post({ id, type: 'init_done', success: true, nodeCount: graph.nodeCount, edgeCount: graph.edgeCount, csr }, transferList);
      } else {
        post({ id, type: 'init_done', success: true, nodeCount: graph.nodeCount, edgeCount: graph.edgeCount });
      }
    } else if (type === 'findRoute') {
      if (!graph) throw new Error('Graph not initialized in worker');
      const { start, target, options } = payload || {};
      const result = findRoute(graph, start, target, options);
      post({ id, type: 'findRoute_done', success: true, result });
    } else if (type === 'findMultiCandidateRoute') {
      if (!graph) throw new Error('Graph not initialized in worker');
      const { start, candidates, options } = payload || {};
      const result = findMultiCandidateRoute(graph, start, candidates, options);
      post({ id, type: 'findMultiCandidateRoute_done', success: true, result });
    } else {
      throw new Error(`Unknown message type: ${type}`);
    }
  } catch (error) {
    post({ id, type: 'error', success: false, error: error?.message || String(error) });
  }
}

if (typeof self !== 'undefined') {
  self.onmessage = handleMessage;
}
