import http from "http";
import mongoose from "mongoose";
import { bootstrap } from "./app.js";

async function startServer() {
    try {
        const app = await bootstrap();
        const server = http.createServer(app);
        // Align keep-alive with Nginx (60s) and protect against Slowloris attacks
        server.keepAliveTimeout = 65_000;
        server.headersTimeout = 66_000;
        server.requestTimeout = 30_000;
        const port = Number(process.env.PORT) || 3000;

        server.listen(port, "0.0.0.0", () => {
            console.log(`Server is running on port ${port} (${process.env.NODE_ENV || "development"})`);
        });

        const shutdown = (signal: string) => {
            console.log(`Received ${signal}. Shutting down gracefully...`);
            server.close(async () => {
                try {
                    await mongoose.connection.close();
                } catch {
                    // ignore close errors
                }
                process.exit(0);
            });
            setTimeout(() => process.exit(1), 10000).unref();
        };

        process.on("SIGTERM", () => shutdown("SIGTERM"));
        process.on("SIGINT", () => shutdown("SIGINT"));
    } catch (error) {
        console.error("Error starting the server:", error);
        process.exit(1);
    }
}

startServer();