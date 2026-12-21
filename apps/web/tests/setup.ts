import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";
import { clearAllViewCaches } from "../src/lib/view-cache";

afterEach(() => {
  cleanup();
  clearAllViewCaches();
});
