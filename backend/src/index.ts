import { buildApp } from "./app.js";

const { app, ctx } = await buildApp({ logger: true });
try {
  await app.listen({ port: ctx.cfg.port, host: ctx.cfg.host });
  app.log.info("Meetup backend listening on http://localhost:" + ctx.cfg.port + " (db: " + ctx.cfg.dbPath + ")");
} catch (e) {
  app.log.error(e);
  process.exit(1);
}
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => app.close().then(() => process.exit(0)));
