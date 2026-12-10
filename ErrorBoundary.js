// React render errors do not reach window.onerror, so this boundary reports them with the component stack.
// Plain createElement on purpose: a dependency is not run through the app's JSX transform.
// The fallback is dependency free, because it renders while the app itself is broken.
import { Component, createElement as h } from "react";
import { __captureRender, canReportBug, openBugReport } from "./index.js";
class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error) {
    return { error };
  }
  componentDidCatch(error, info) {
    __captureRender((error == null ? void 0 : error.message) || "React render error", (error == null ? void 0 : error.stack) || null, {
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
      ), canReportBug() && /* @__PURE__ */ h(
        "button",
        {
          onClick: () => {
            var _a;
            return openBugReport(`This screen stopped working.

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
export {
  ErrorBoundary as default
};
