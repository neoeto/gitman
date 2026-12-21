import { render } from "solid-js/web";
import "./styles/app.css";
import App from "./App";
import { installGlobalContextMenuGuard, installGlobalInputGuard } from "./lib/inputGuards";

installGlobalInputGuard();
installGlobalContextMenuGuard();
render(() => <App />, document.getElementById("root") as HTMLElement);
