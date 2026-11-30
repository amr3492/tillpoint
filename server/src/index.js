/** Start Tillpoint. Production requires persistent storage and explicit signing/setup secrets. */
const path = require('path');
const fs = require('fs');
const express = require('express');
const { openDb } = require('./db');
const { createApp } = require('./app');
(async () => {
  if (process.env.NODE_ENV === 'production' && (!process.env.JWT_SECRET || !process.env.SETUP_TOKEN || !process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN)) {
    throw new Error('Production requires JWT_SECRET, SETUP_TOKEN, TURSO_DATABASE_URL and TURSO_AUTH_TOKEN');
  }
  const db = await openDb();
  const app = createApp(db);
  const dist = path.join(__dirname, '..', '..', 'client', 'dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get('*', (req, res) => res.sendFile(path.join(dist, 'index.html')));
  }
  app.listen(process.env.PORT || 4000, () => console.log('Tillpoint ready'));
})().catch(error => { console.error(error.message); process.exit(1); });
