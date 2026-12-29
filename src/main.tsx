import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "@ui-sdk/core/web.css";
import "./styles.css";
import { render } from "@solidjs/web";
import { App } from "./App";

const root = document.getElementById("root");
if (!root) {
  throw new Error("Missing #root element");
}

render(() => <App />, root);
