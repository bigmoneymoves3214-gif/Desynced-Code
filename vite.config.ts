import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  server: { host: "127.0.0.1", port: 1420, strictPort: true },
  clearScreen: false,
  build: {
    rollupOptions: {
      input: ["index.html", "dispatch.html", "mini.html"],
      output: {
        manualChunks(id) {
          if (id.includes("/skills/") && id.includes("?raw"))
            return "knowledge";
          if (id.includes("/node_modules/@xterm/")) return "terminal";
          if (
            [
              "react-markdown",
              "remark-",
              "micromark",
              "mdast-",
              "hast-",
              "unist-",
            ].some((name) => id.includes(`/node_modules/${name}`))
          )
            return "markdown";
        },
      },
    },
  },
});
