// Telemetry loader. This tiny file is the only SDK code that lives inside each app.
// The real SDK is one hosted script, so improving it is a single deploy of the Telemetry
// app and every app picks it up on its next page load (see telemetry/CLAUDE.MD).
//
// Calls made before the script arrives are queued and replayed in order. If it never
// arrives (offline, blocked, bad deploy) everything quietly does nothing and the app is
// unaffected. Only ErrorBoundary is real code here, because it renders while the app is broken.
import { Component, createElement as h } from "react";

const SDK_URL = "https://telemetry.venneir.com/sdk/latest.js";

let real = null;
let loading = null;
const queue = [];

function load() {
  loading = loading || import(/* @vite-ignore */ /* webpackIgnore: true */ SDK_URL)
    .then(m => { real = m; queue.splice(0).forEach(([n, a]) => { try { m[n](...a); } catch (e) { /* one bad call must not drop the rest */ } }); })
    .catch(() => { queue.length = 0; });
  return loading;
}

// Run now if the SDK is here, otherwise queue. `fallback` is what a caller that needs an answer gets meanwhile.
const run = (name, fallback) => (...args) => {
  if (real) return real[name](...args);
  if (loading) queue.push([name, args]);
  return fallback;
};
const sdk = {
  __captureRender: run("__captureRender", null),
  canReportBug: () => (real ? real.canReportBug() : false),
  openBugReport: run("openBugReport"),
};

export const initTelemetry = options => { load(); queue.push(["initTelemetry", [options]]); return null; };
export const setTelemetryUser = run("setTelemetryUser");
export const setReportMarkHidden = run("setReportMarkHidden");
export const setTelemetryContext = run("setTelemetryContext");
export const captureError = run("captureError", null);
export const captureMessage = run("captureMessage", null);
export const trail = run("trail");
export const flushTelemetry = run("flushTelemetry");
export const openBugReport = sdk.openBugReport;
export const canReportBug = sdk.canReportBug;
export const shutdownTelemetry = run("shutdownTelemetry");
export const addCrumb = run("addCrumb");
export const snapshotCrumbs = () => (real ? real.snapshotCrumbs() : []);
export const reportBug = description =>
  (loading || Promise.resolve()).then(() => (real ? real.reportBug(description) : Promise.reject(new Error("Telemetry is unavailable"))));

class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    sdk.__captureRender((error == null ? void 0 : error.message) || "React render error", (error == null ? void 0 : error.stack) || null, {
      component_stack: String((info == null ? void 0 : info.componentStack) || "").slice(0, 4e3),
      boundary: this.props.name || "root"
    });
    console.error("[ErrorBoundary]", error);
  }
  render() {
    if (!this.state.error) return this.props.children;
    if (this.props.fallback) {
      return typeof this.props.fallback === "function" ? this.props.fallback(this.state.error, () => this.setState({ error: null })) : this.props.fallback;
    }
    return /* @__PURE__ */ h(
      "div",
      {
        role: "alert",
        style: {
          minHeight: "100vh",
          display: "grid",
          placeItems: "center",
          padding: 24,
          fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, Helvetica, Arial, sans-serif',
          background: "Canvas",
          color: "CanvasText"
        }
      },
      /* @__PURE__ */ h("div", { style: { maxWidth: 420, textAlign: "center" } }, /* @__PURE__ */ h("h1", { style: { margin: 0, fontSize: 20, fontWeight: 600 } }, "Something went wrong"), /* @__PURE__ */ h("p", { style: { margin: "12px 0 24px", fontSize: 15, opacity: 0.7, lineHeight: 1.5 } }, "This screen failed to load. The problem has been reported automatically. Reloading usually clears it."), /* @__PURE__ */ h(
        "button",
        {
          onClick: () => window.location.reload(),
          style: {
            height: 38,
            padding: "0 20px",
            fontSize: 15,
            fontWeight: 500,
            cursor: "pointer",
            borderRadius: 6,
            border: "1px solid CanvasText",
            background: "Canvas",
            color: "CanvasText"
          }
        },
        "Reload"
      ), sdk.canReportBug() && /* @__PURE__ */ h(
        "button",
        {
          onClick: () => {
            var _a;
            return sdk.openBugReport(`This screen stopped working.

Error: ${((_a = this.state.error) == null ? void 0 : _a.message) || "unknown"}

What I was doing: `);
          },
          style: {
            height: 38,
            padding: "0 20px",
            marginLeft: 8,
            fontSize: 15,
            fontWeight: 500,
            cursor: "pointer",
            borderRadius: 6,
            border: "1px solid transparent",
            background: "transparent",
            color: "CanvasText",
            opacity: 0.7
          }
        },
        "Report this problem"
      ))
    );
  }
}
export { ErrorBoundary };
