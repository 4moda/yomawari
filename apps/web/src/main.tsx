import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { AppPage } from "./presentation/app.page";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("#root element is missing from index.html");
}

createRoot(root).render(
  <StrictMode>
    <AppPage />
  </StrictMode>,
);
