// Starts the service.

import { loadConfig } from "./config";
import { logError, logInfo, startErrorReporting } from "./log";
import { createApp } from "./server";

const config = loadConfig();
startErrorReporting(config.sentryDsn);

const { app, airtable } = createApp(config);

app.listen(config.port, () => {
  logInfo("service started", { port: config.port, ready: config.missing.length === 0, missing: config.missing });
});

// On start, add any fields the service needs that the table does not have yet.
if (config.airtableToken) {
  airtable
    .ensureFields()
    .then((created) => logInfo("airtable fields checked", { created }))
    .catch((error) => logError("could not check or create Airtable fields (the service will still run)", error));
}

// A stray error in background work must not take the whole service down.
process.on("unhandledRejection", (error) => logError("unhandled rejection", error));
