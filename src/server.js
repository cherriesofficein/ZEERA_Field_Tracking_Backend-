'use strict';

const http = require('node:http');
const { once } = require('node:events');
const { loadConfig } = require('./config/env');
const { connectDatabase, disconnectDatabase } = require('./config/database');
const { createApp } = require('./app');

let server;
let stopping = false;

async function shutdown() {
  if (stopping) return;
  stopping = true;
  const deadline = setTimeout(() => process.exit(1), 10_000);
  deadline.unref();

  try {
    if (server?.listening) {
      await new Promise(resolve => server.close(resolve));
    }
    await disconnectDatabase();
  } catch {
    console.error(JSON.stringify({ event: 'shutdown_failed' }));
    process.exitCode = 1;
  }
}

async function start() {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(JSON.stringify({ event: 'configuration_error', message: error.message }));
    process.exitCode = 1;
    return;
  }

  const app = createApp(config);
  console.log('Connecting to MongoDB...');
  await connectDatabase(config.MONGODB_URI);
  server = http.createServer({
    requestTimeout: 30_000,
    headersTimeout: 10_000,
    keepAliveTimeout: 5000,
  }, app);

  server.listen(config.PORT, config.HOST);
  await once(server, 'listening');
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
  console.log(`Server started on port ${server.address().port}`);
  console.log('MongoDB database is connected');
}

start().catch(error => {
  const event = error.code === 'EADDRINUSE' ? 'port_in_use' : 'startup_failed';
  console.error(JSON.stringify({ event, type: error.name, code: error.code }));
  process.exitCode = 1;
  return shutdown();
});


