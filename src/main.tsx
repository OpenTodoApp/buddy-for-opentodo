import { createRoot } from "react-dom/client";
import { App } from "./App";
import { IS_LINUX, IS_MAC } from "./components/platform";
import "./styles.css";
import { followTimeFormat } from "./components/timeFormatSync";
import { diag } from "./components/diag";
import { ignoreHeldEscape } from "./components/heldEscape";

if (!IS_MAC) document.documentElement.classList.add("flat-cards");
if (IS_LINUX) document.documentElement.classList.add("linux");
followTimeFormat();
ignoreHeldEscape(window, diag);

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Could not find the application root element.");
}

createRoot(rootElement).render(<App />);
