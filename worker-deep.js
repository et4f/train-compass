/* 换 2 / 3 次的计算放在 Worker 里跑，主线程不冻结。
   算法本身完全在 search.js 中，这里只做消息转发。 */
/* global RS */
importScripts('search.js?v=202612190039');

let router = null, xfer = null;

self.onmessage = (e) => {
  const m = e.data || {};
  if (m.type === 'init') {
    try {
      router = self.RS.createRouter(m.data, m.data.stations);
      xfer = m.data.xfer;
      self.postMessage({ type: 'ready' });
    } catch (err) {
      self.postMessage({ type: 'init-error', message: String(err) });
    }
    return;
  }
  if (m.type === 'search') {
    if (!router) {
      self.postMessage({ type: 'error', id: m.id, message: 'router not ready' });
      return;
    }
    try {
      const opt = Object.assign({}, m.opt);
      if (opt.types) opt.types = new Set(opt.types);
      opt.xfer = {...xfer, buf:opt.buf, policy:opt.policy};
      // Infinity 能被结构化克隆完整保留，这里只兜住 null / undefined
      if (opt.arrLimit == null) opt.arrLimit = Infinity;
      const r = router.search(m.a, m.b, opt);
      self.postMessage({ type: 'result', id: m.id, journeys: r.journeys, ladder: r.ladder });
    } catch (err) {
      self.postMessage({ type: 'error', id: m.id, message: String(err) });
    }
  }
};
