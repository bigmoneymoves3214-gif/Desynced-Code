import React from "react";
import ReactDOM from "react-dom/client";
import { remote } from "./lib/dispatch";
import { DispatchEntry } from "./components/DispatchEntry";
import { MiniWindow } from "./components/Mini";
import App from "./App";
import "./styles.css";
import "./motion.css";
import "./workspace.css";
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    {document.documentElement.hasAttribute("data-mini") ? (
      <MiniWindow />
    ) : remote ? (
      <DispatchEntry />
    ) : (
      <App />
    )}
  </React.StrictMode>,
);
