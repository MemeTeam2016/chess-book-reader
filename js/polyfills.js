// Small polyfills so the reader also runs on an out-of-date Android WebView
// (pdf.js's legacy build covers the rest). A current Pixel WebView needs none of this.
if (!Promise.withResolvers) {
  Promise.withResolvers = function () {
    let resolve, reject;
    const promise = new this((a, b) => { resolve = a; reject = b; });
    return { promise, resolve, reject };
  };
}
if (typeof AbortSignal !== 'undefined' && !AbortSignal.any) {
  AbortSignal.any = function (signals) {
    const ctrl = new AbortController();
    for (const s of signals) {
      if (s.aborted) { ctrl.abort(s.reason); break; }
      s.addEventListener('abort', () => ctrl.abort(s.reason), { once: true, signal: ctrl.signal });
    }
    return ctrl.signal;
  };
}
