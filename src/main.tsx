import { createRoot } from "react-dom/client";
import { App } from "./App";
import { IS_LINUX, IS_MAC } from "./components/platform";
import "./styles.css";
import { followTimeFormat } from "./components/timeFormatSync";
import { ignoreHeldEscape } from "./components/heldEscape";
import { hideBrowserMenu } from "./components/browserMenu";
import { forgetFiles } from "./components/noteDrafts";

if (!IS_MAC) document.documentElement.classList.add("flat-cards");
if (IS_LINUX) document.documentElement.classList.add("linux");
followTimeFormat();
ignoreHeldEscape(window);
hideBrowserMenu(window);
// Another account was connected, in this window or the other one.
window.addEventListener("buddy-for-opentodo-account", forgetFiles);

const rootElement = document.getElementById("root");

if (!rootElement) {
  throw new Error("Could not find the application root element.");
}

createRoot(rootElement).render(<App />);
