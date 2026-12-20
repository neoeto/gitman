import { render } from "solid-js/web";
import "./styles/app.css";
import App from "./App";
import { installGlobalInputGuard } from "./lib/inputGuards";

installGlobalInputGuard();
render(() => <App />, document.getElementById("root") as HTMLElement);
