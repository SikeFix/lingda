import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "dist",
    sourcemap: false,
    chunkSizeWarningLimit: 2000,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return;
          if (
            id.includes("react-markdown") ||
            id.includes("remark-") ||
            id.includes("unified") ||
            id.includes("mdast") ||
            id.includes("micromark") ||
            id.includes("hast")
          ) {
            return "md";
          }
          if (id.includes("@ant-design/pro-")) return "pro";
          if (id.includes("/react/") || id.includes("/react-dom/") || id.includes("/react-router") || id.includes("/scheduler/")) {
            return "react";
          }
          if (
            id.includes("/antd/") ||
            id.includes("@ant-design/icons") ||
            id.includes("@ant-design/cssinjs") ||
            id.includes("/rc-") ||
            id.includes("@rc-component") ||
            id.includes("/dayjs/")
          ) {
            return "antd";
          }
        },
      },
    },
  },
  server: { proxy: { "/api": "http://127.0.0.1:19501" } },
});
