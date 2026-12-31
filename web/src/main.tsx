import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";
import { secondPress } from "./lib/second-press.ts";
import { makeQueryClient } from "./queryClient.ts";
import "./index.css";

const root = document.getElementById("root");
if (!root) throw new Error("No #root element");

const queryClient = makeQueryClient();

window.addEventListener("click", secondPress(), true);

createRoot(root).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
