// Start the already-built reader on loopback. Vite opens the browser after binding.
import { preview } from "vite";

const server = await preview({
  preview: {
    host: "127.0.0.1",
    port: 5190,
    strictPort: false,
    open: "/timeline",
  },
});
server.printUrls();
server.bindCLIShortcuts({ print: true });
